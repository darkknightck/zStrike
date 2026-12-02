// Cầu nối tới sảnh: iframe ẩn http://<máy chủ>:<cổng sảnh>/bridge.html (xem lobby/bridge.html).
// - Kho lưu chung cho mọi phòng (gói game ~330 MB chỉ tải một lần dù đổi phòng). Có extension
//   (connectExtension) thì dùng kho của extension: đổi IP máy chủ vẫn không phải tải lại.
// - Gọi API sảnh: quyền chủ phòng / admin, lệnh điều khiển phòng, cài đặt người chơi.
// Không có sảnh (server chạy kiểu cũ) hoặc trình duyệt chặn iframe thì trả về null, client dùng
// kho riêng của trang như trước.

/** Kho chung (sảnh hoặc extension). */
export type Store = {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown, transfer?: Transferable[]): Promise<void>;
  del(key: string): Promise<void>;
  /** Nhờ kho tải gói (tải tiếp nếu đã tải dở), trả thông tin bản đã lưu. */
  pack(name: string, onProgress: (loaded: number, total: number, cached: boolean) => void): Promise<PackMeta>;
};
export type Bridge = Store & {
  api<T>(path: string, body: unknown): Promise<{ ok: boolean; status: number; value: T }>;
};

export type PackMeta = { version: string; size: number; chunks: number };
type Reply = { id: number; ok: boolean; status?: number; value?: unknown; progress?: [number, number, boolean] };

let pending: Promise<Bridge | null> | null = null;

type Call = (msg: object, transfer?: Transferable[], onProgress?: (p: [number, number, boolean]) => void, wait?: number) => Promise<Reply>;

// Nhúng iframe ẩn src, chờ tin {ready}; trả hàm gửi lệnh hoặc null nếu hết giờ.
function openFrame(src: string, timeoutMs: number): Promise<Call | null> {
  return new Promise((resolve) => {
    const origin = src.split('/').slice(0, 3).join('/'); // URL.origin của chrome-extension:// có thể là 'null'
    const frame = document.createElement('iframe');
    frame.hidden = true;
    frame.setAttribute('aria-hidden', 'true');
    frame.src = src;
    let seq = 0;
    const waiting = new Map<number, (r: Reply) => void>();
    const progress = new Map<number, (p: [number, number, boolean]) => void>();
    // wait 0: không giới hạn thời gian (tải gói mất vài phút)
    const call: Call = (msg, transfer = [], onProgress, wait = 60_000) =>
      new Promise<Reply>((ok, fail) => {
        const id = ++seq;
        waiting.set(id, ok);
        if (onProgress) progress.set(id, onProgress);
        frame.contentWindow!.postMessage({ id, ...msg }, origin, transfer);
        if (wait)
          window.setTimeout(() => {
            if (waiting.delete(id)) fail(new Error('bridge: hết thời gian chờ'));
          }, wait);
      });
    const timer = window.setTimeout(() => {
      frame.remove();
      resolve(null);
    }, timeoutMs);
    window.addEventListener('message', (e) => {
      if (e.origin !== origin || e.source !== frame.contentWindow) return;
      const d = e.data as Reply & { ready?: boolean };
      if (d?.ready) {
        clearTimeout(timer);
        resolve(call);
        return;
      }
      if (d?.progress) {
        progress.get(d.id)?.(d.progress);
        return;
      }
      const cb = waiting.get(d?.id);
      if (cb) {
        waiting.delete(d.id);
        progress.delete(d.id);
        cb(d);
      }
    });
    document.body.appendChild(frame);
  });
}

const must = (r: Reply) => {
  if (!r.ok) throw new Error(`bridge: ${String(r.value)}`);
  return r;
};

function store(call: Call, prefix: string): Store {
  return {
    get: async <T>(key: string) => must(await call({ op: 'get', key })).value as T | undefined,
    set: async (key, value, transfer = []) => void must(await call({ op: 'set', key, value }, transfer)),
    del: async (key) => void must(await call({ op: 'del', key })),
    pack: async (name, onProgress) =>
      must(await call({ op: 'pack', key: name, prefix }, [], (p) => onProgress(...p), 0)).value as PackMeta,
  };
}

export function connectBridge(lobbyPort: number | undefined, timeoutMs = 4000): Promise<Bridge | null> {
  if (pending) return pending;
  pending = (async () => {
    if (!lobbyPort) return null;
    const origin = `${location.protocol}//${location.hostname}:${lobbyPort}`;
    const call = await openFrame(`${origin}/bridge.html`, timeoutMs);
    if (!call) return null;
    return {
      ...store(call, '/packs/'),
      api: async <T>(path: string, body: unknown) => {
        const r = await call({ op: 'api', path, body });
        return { ok: r.ok, status: r.status ?? 0, value: r.value as T };
      },
    };
  })();
  return pending;
}

// Extension "zStrike - giữ gói game" (thư mục extension/): kho gói game ở origin của extension, đổi IP vẫn
// dùng lại. ID cố định nhờ khoá "key" trong manifest. Không cài (hoặc không phải Chrome) thì iframe
// không tải được, hết giờ trả null.
export const EXTENSION_ID = 'nlhchlnebkhpdaibankbhnldfamkenpb';
export async function connectExtension(lobbyPort: number | undefined, timeoutMs = 1500): Promise<Store | null> {
  if (!lobbyPort) return null;
  const call = await openFrame(`chrome-extension://${EXTENSION_ID}/bridge.html`, timeoutMs);
  // Extension tải gói từ sảnh (cùng máy chủ với trang phòng)
  return call && store(call, `${location.protocol}//${location.hostname}:${lobbyPort}/packs/`);
}

/** Cầu nối đã kết nối (hoặc null). Gọi sau connectBridge. */
export const bridgeReady = () => pending ?? Promise.resolve(null);
