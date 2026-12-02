// Xem và xoá gói game đã lưu trong kho của extension.
const open = () =>
  new Promise((ok, fail) => {
    const r = indexedDB.open('zs-shared', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });
const mb = (n) => `${Math.round(n / 1048576)} MB`;

async function show() {
  const d = await open();
  const metas = await new Promise((ok) => {
    const out = [];
    const t = d.transaction('kv').objectStore('kv').openCursor();
    t.onsuccess = () => {
      const c = t.result;
      if (!c) return ok(out);
      if (/:(meta|part)$/.test(c.key)) out.push([c.key, c.value]);
      c.continue();
    };
  });
  const list = document.getElementById('list');
  if (!metas.length) {
    list.textContent = 'Chưa có gói nào. Mở sảnh zStrike để tải.';
    return;
  }
  const ul = document.createElement('ul');
  for (const [k, v] of metas) {
    const li = document.createElement('li');
    const [name, kind] = k.split(':');
    li.textContent = kind === 'meta' ? `${name}: ${mb(v.size)}` : `${name}: đang tải dở ${mb(v.done * 32 * 1048576)} / ${mb(v.size)}`;
    ul.append(li);
  }
  const { usage } = await navigator.storage.estimate();
  list.replaceChildren(ul, `Tổng dung lượng: ${mb(usage ?? 0)}`);
  document.getElementById('clear').hidden = false;
}

document.getElementById('clear').onclick = async () => {
  if (!confirm('Xoá hết gói game đã lưu? Lần chơi sau sẽ phải tải lại.')) return;
  const d = await open();
  await new Promise((ok) => {
    const t = d.transaction('kv', 'readwrite');
    t.objectStore('kv').clear();
    t.oncomplete = ok;
  });
  location.reload();
};
show();
