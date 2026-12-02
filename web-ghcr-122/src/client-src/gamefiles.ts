import { loadAsync } from 'jszip';
import { createStore, del, get, set } from 'idb-keyval';

// Gói game rút gọn (bỏ nội dung Half-Life CS không dùng) + cs_mansion.
export const GAME_PACK = 'gamefiles-lite.zip';
// Gói HD tải riêng: model súng, bầu trời, detail textures.
export const HD_PACK = 'hd-pack.zip';
// Model tuỳ chỉnh (luôn tải, cả khi tắt HD): server có cùng file, lệch file thì server crash.
export const CUSTOM_PACK = 'custom-pack.zip';

// IndexedDB giới hạn ~127 MB mỗi giá trị, nên lưu thành từng khúc 32 MB.
const CHUNK = 32 * 1024 * 1024;
const store = createStore('cs16-cache', 'packs');

type Meta = { version: string; size: number; chunks: number };
export type Progress = (loaded: number, total: number, fromCache: boolean) => void;

// Kho khoá-giá trị: kho riêng của trang (IndexedDB theo origin = theo cổng phòng) hoặc kho chung
// qua sảnh (bridge.ts, mọi phòng dùng chung).
type KV = {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: ArrayBuffer | Meta, transfer?: Transferable[]): Promise<void>;
  del(key: string): Promise<void>;
  pack?(name: string, onProgress: (loaded: number, total: number, cached: boolean) => void): Promise<Meta>;
};
const local: KV = {
  get: (k) => get(k, store),
  set: (k, v) => set(k, v, store),
  del: (k) => del(k, store),
};
let shared: KV | null = null;
/** Dùng kho chung của sảnh cho gói game (gọi trước loadPack). */
export function useSharedCache(kv: KV | null) {
  shared = kv;
}

async function readCache(kv: KV, url: string, version: string): Promise<ArrayBuffer | null> {
  try {
    const meta = await kv.get<Meta>(`${url}:meta`);
    if (!meta || meta.version !== version) return null;
    const out = new Uint8Array(meta.size);
    for (let i = 0; i < meta.chunks; i++) {
      const part = await kv.get<ArrayBuffer>(`${url}:${i}`);
      if (!part) return null;
      out.set(new Uint8Array(part), i * CHUNK);
    }
    return out.buffer;
  } catch {
    return null;
  }
}

async function writeCache(kv: KV, url: string, version: string, data: Uint8Array) {
  try {
    const old = await kv.get<Meta>(`${url}:meta`);
    await kv.del(`${url}:meta`); // xoá meta trước: lỡ dừng giữa chừng thì cache coi như không có
    if (old) for (let i = 0; i < old.chunks; i++) await kv.del(`${url}:${i}`);
    const chunks = Math.ceil(data.byteLength / CHUNK);
    for (let i = 0; i < chunks; i++) {
      const part = data.slice(i * CHUNK, (i + 1) * CHUNK).buffer;
      await kv.set(`${url}:${i}`, part, [part]);
    }
    await kv.set(`${url}:meta`, { version, size: data.byteLength, chunks } satisfies Meta);
    return true;
  } catch (e) {
    console.warn(`cache skipped for ${url}:`, e);
    return false;
  }
}

async function dropCache(kv: KV, url: string) {
  try {
    const old = await kv.get<Meta>(`${url}:meta`);
    if (!old) return;
    await kv.del(`${url}:meta`);
    for (let i = 0; i < old.chunks; i++) await kv.del(`${url}:${i}`);
  } catch {
    /* bỏ qua */
  }
}

async function download(url: string, onProgress: Progress): Promise<Uint8Array> {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok || !response.body) throw new Error(`${url}: HTTP ${response.status}`);
  const total = Number(response.headers.get('content-length')) || 0;
  const out = new Uint8Array(total);
  const reader = response.body.getReader();
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    out.set(value, loaded);
    loaded += value.byteLength;
    onProgress(loaded, total, false);
  }
  return loaded === total ? out : out.slice(0, loaded);
}

// Tải 1 gói. Có extension / sảnh thì nhờ kho đó (extension/packs.js). Không được thì như cũ, ưu tiên bản đã lưu nếu
// phiên bản (kích thước + ngày sửa) còn khớp với server phòng. Thứ tự: kho chung của sảnh -> kho riêng của trang (bản lưu từ trước khi có kho chung, chuyển sang
// kho chung rồi xoá) -> tải từ server.
export async function loadPack(url: string, onProgress: Progress) {
  // Có sảnh: gói lấy từ sảnh vào kho chung (thường đã tải sẵn lúc ở sảnh, tải dở thì tải tiếp).
  if (shared?.pack) {
    try {
      const meta = await shared.pack(url, onProgress);
      const data = await readCache(shared, url, meta.version);
      if (data) {
        void dropCache(local, url);
        return loadAsync(data);
      }
    } catch (e) {
      console.warn(`lobby pack ${url} failed, using room server:`, e);
    }
  }
  const head = await fetch(url, { method: 'HEAD', cache: 'no-store' });
  if (!head.ok) throw new Error(`${url}: HTTP ${head.status}`);
  const size = Number(head.headers.get('content-length')) || 0;
  const version = `${size}-${head.headers.get('last-modified') ?? ''}`;

  const fromShared = shared ? await readCache(shared, url, version) : null;
  if (fromShared) {
    onProgress(size, size, true);
    void dropCache(local, url);
    return loadAsync(fromShared);
  }
  const fromLocal = await readCache(local, url, version);
  if (fromLocal) {
    onProgress(size, size, true);
    if (shared) {
      const kv = shared;
      void writeCache(kv, url, version, new Uint8Array(fromLocal)).then((ok) => ok && dropCache(local, url));
    }
    return loadAsync(fromLocal);
  }
  const data = await download(url, onProgress);
  // Không chờ ghi cache để vào game ngay.
  void writeCache(shared ?? local, url, version, data);
  return loadAsync(data.buffer as ArrayBuffer);
}

export function hdEnabled(): boolean {
  const q = new URLSearchParams(location.search).get('hd');
  if (q === '0') return false;
  if (q === '1') return true;
  try {
    return localStorage.getItem('cs16-hd') !== '0';
  } catch {
    return true;
  }
}

export function setHdEnabled(on: boolean) {
  try {
    localStorage.setItem('cs16-hd', on ? '1' : '0');
  } catch {
    /* bỏ qua */
  }
}
