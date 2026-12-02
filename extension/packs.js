// Tải gói game vào kho chung (IndexedDB 'zs-shared' của origin đang chạy file này), dùng ở 3 nơi:
// - trang sảnh: mở sảnh là tải sẵn, vào trận khỏi chờ (kho của origin sảnh);
// - lobby/bridge.html (iframe trong trang phòng): tải nốt phần còn thiếu nếu chưa tải xong ở sảnh;
// - extension/bridge.html: kho của extension, không phụ thuộc IP máy chủ.
// Sảnh phát file này ở /packs.js (bản gốc nằm ở extension/ để extension dùng chung).
// Khoá trong kho: '<gói>:<i>' từng khúc 32 MB, '<gói>:part' {version, size, done} khi đang tải dở,
// '<gói>:meta' {version, size, chunks} khi xong (client đọc đúng định dạng này, xem gamefiles.ts).
// Bị ngắt giữa chừng (vào trận, đóng tab) thì lần sau tải tiếp từ khúc đã lưu (HTTP Range).
(() => {
  const CHUNK = 32 * 1024 * 1024;
  let dbp = null;
  const db = () =>
    (dbp ??= new Promise((ok, fail) => {
      const r = indexedDB.open('zs-shared', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => ok(r.result);
      r.onerror = () => fail(r.error);
    }));
  const tx = async (mode, fn) => {
    const d = await db();
    return new Promise((ok, fail) => {
      const t = d.transaction('kv', mode);
      const req = fn(t.objectStore('kv'));
      t.oncomplete = () => ok(req.result);
      t.onerror = t.onabort = () => fail(t.error);
    });
  };
  const kv = {
    get: (k) => tx('readonly', (s) => s.get(k)),
    set: (k, v) => tx('readwrite', (s) => s.put(v, k)),
    del: (k) => tx('readwrite', (s) => s.delete(k)),
  };

  // Phiên bản = kích thước + ngày sửa file trên sảnh
  // prefix: nơi phát gói, mặc định '/packs/' của sảnh; extension truyền 'http://IP:27100/packs/'
  async function info(name, prefix = '/packs/') {
    const r = await fetch(prefix + name, { method: 'HEAD', cache: 'no-store' });
    if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
    const size = Number(r.headers.get('content-length')) || 0;
    return { size, version: `${size}-${r.headers.get('last-modified') ?? ''}` };
  }

  // Bản zip đầy đủ (scripts/build-extension.py) có sẵn gói game trong extension, kèm packs/versions.json
  // {gói: phiên bản}. Phiên bản khớp với máy chủ thì chép từ đó, khỏi tải qua mạng. Không có / lệch: null.
  async function bundled(name, version) {
    const url = globalThis.chrome?.runtime?.getURL?.('packs/');
    if (!url) return null;
    try {
      const versions = await (await fetch(url + 'versions.json')).json();
      if (versions[name] !== version) return null;
      const res = await fetch(url + name);
      return res.ok && res.body ? res : null;
    } catch {
      return null;
    }
  }

  // Xoá các khúc thừa của bản cũ (bản mới ghi đè các khúc còn lại)
  async function trim(name, from, oldSize) {
    for (let i = from; i < Math.ceil(oldSize / CHUNK); i++) await kv.del(`${name}:${i}`);
  }

  async function run(name, prefix, emit) {
    const { size, version } = await info(name, prefix);
    const meta = await kv.get(`${name}:meta`);
    if (meta && meta.version === version) {
      emit(size, size, true);
      return meta;
    }
    const chunks = Math.ceil(size / CHUNK);
    if (meta) {
      await kv.del(`${name}:meta`);
      await trim(name, chunks, meta.size);
    }
    let part = await kv.get(`${name}:part`);
    if (!part || part.version !== version) {
      if (part) await trim(name, chunks, part.size);
      part = { version, size, done: 0 };
      await kv.set(`${name}:part`, part);
    }

    let loaded = part.done * CHUNK;
    emit(loaded, size, false);
    if (loaded < size) {
      const local = await bundled(name, version);
      if (local) loaded = part.done = 0; // chép từ đầu, không cần tải tiếp
      const res =
        local ??
        (await fetch(prefix + name, {
          cache: 'no-store',
          headers: loaded ? { Range: `bytes=${loaded}-` } : {},
        }));
      if (!res.ok || !res.body) throw new Error(`${name}: HTTP ${res.status}`);
      if (loaded && res.status !== 206) loaded = part.done = 0; // server không tải tiếp được: tải lại từ đầu
      let idx = part.done;
      let buf = new Uint8Array(Math.min(CHUNK, size - loaded));
      let fill = 0;
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        let off = 0;
        while (off < value.length && loaded < size) {
          const n = Math.min(buf.length - fill, value.length - off);
          buf.set(value.subarray(off, off + n), fill);
          fill += n;
          off += n;
          loaded += n;
          if (fill === buf.length) {
            await kv.set(`${name}:${idx}`, buf.buffer);
            part.done = ++idx;
            await kv.set(`${name}:part`, part);
            fill = 0;
            if (loaded < size) buf = new Uint8Array(Math.min(CHUNK, size - loaded));
          }
        }
        emit(loaded, size, false);
        if (loaded >= size) break;
      }
      if (loaded < size) throw new Error(`${name}: tải chưa đủ`);
    }
    const done = { version, size, chunks };
    await kv.set(`${name}:meta`, done);
    await kv.del(`${name}:part`);
    emit(size, size, false);
    return done;
  }

  // Mỗi gói chỉ tải 1 lượt dù nhiều nơi cùng gọi; onProgress(loaded, total, fromCache)
  const jobs = new Map();
  function ensure(name, onProgress, prefix = '/packs/') {
    let job = jobs.get(name);
    if (!job) {
      const listeners = new Set();
      job = { listeners };
      job.promise = run(name, prefix, (...a) => listeners.forEach((f) => f(...a))).finally(() => jobs.delete(name));
      jobs.set(name, job);
    }
    if (onProgress) job.listeners.add(onProgress);
    return job.promise;
  }

  window.zsPacks = { ensure, info };
})();
