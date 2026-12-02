// Kho gói game của extension, nhúng ẩn trong trang sảnh / trang phòng (iframe chrome-extension://<id>/bridge.html).
// Kho nằm ở origin của extension nên đổi IP, đổi máy chủ, đổi phòng vẫn dùng lại bản đã tải.
// Cùng giao thức với lobby/bridge.html (trừ 'api'):
// {id, op: 'get'|'set'|'del'|'pack', key?, value?, prefix?} -> {id, ok, value?}; 'pack' gửi thêm {id, progress}.
(() => {
  // Chỉ phục vụ trang zStrike trong mạng nội bộ (localhost, IP LAN, tên .local)
  const lan = (h) =>
    h === 'localhost' ||
    h.endsWith('.local') ||
    /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h);
  const from = location.ancestorOrigins?.[0] || document.referrer;
  if (!from) return;
  const parent = new URL(from);
  if (parent.protocol !== 'http:' || !lan(parent.hostname)) return;
  const parentOrigin = parent.origin;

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

  addEventListener('message', async (e) => {
    if (e.origin !== parentOrigin || !e.data || typeof e.data.id !== 'number') return;
    const { id, op, key, value, prefix } = e.data;
    const reply = (msg, transfer = []) => e.source.postMessage({ id, ...msg }, parentOrigin, transfer);
    try {
      if (op === 'get') {
        const v = await tx('readonly', (s) => s.get(key));
        reply({ ok: true, value: v }, v instanceof ArrayBuffer ? [v] : []);
      } else if (op === 'set') {
        await tx('readwrite', (s) => s.put(value, key));
        reply({ ok: true });
      } else if (op === 'del') {
        await tx('readwrite', (s) => s.delete(key));
        reply({ ok: true });
      } else if (op === 'pack') {
        // Chỉ tải từ đúng máy chủ của trang đang nhúng
        const src = new URL(prefix, parentOrigin);
        if (src.hostname !== parent.hostname || src.protocol !== 'http:') throw new Error('nguồn gói không hợp lệ');
        let last = 0;
        const meta = await zsPacks.ensure(
          key,
          (loaded, total, cached) => {
            const now = Date.now();
            if (now - last < 150 && loaded < total) return;
            last = now;
            e.source.postMessage({ id, progress: [loaded, total, cached] }, parentOrigin);
          },
          src.href,
        );
        reply({ ok: true, value: meta });
      } else {
        reply({ ok: false, value: 'op không hợp lệ' });
      }
    } catch (err) {
      reply({ ok: false, value: String(err) });
    }
  });
  window.parent.postMessage({ ready: true, ext: chrome.runtime.getManifest().version }, parentOrigin);
})();
