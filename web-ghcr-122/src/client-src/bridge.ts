// Cầu nối tới sảnh: iframe ẩn http://<máy chủ>:<cổng sảnh>/bridge.html (xem lobby/bridge.html).
// - Kho lưu chung cho mọi phòng (gói game ~330 MB chỉ tải một lần dù đổi phòng).
// - Gọi API sảnh: quyền chủ phòng / admin, lệnh điều khiển phòng, cài đặt người chơi.
// Không có sảnh (server chạy kiểu cũ) hoặc trình duyệt chặn iframe thì trả về null, client dùng
// kho riêng của trang như trước.

export type Bridge = {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown, transfer?: Transferable[]): Promise<void>;
  del(key: string): Promise<void>;
  api<T>(path: string, body: unknown): Promise<{ ok: boolean; status: number; value: T }>;
};

type Reply = { id: number; ok: boolean; status?: number; value?: unknown };

let pending: Promise<Bridge | null> | null = null;

export function connectBridge(lobbyPort: number | undefined, timeoutMs = 4000): Promise<Bridge | null> {
  if (pending) return pending;
  pending = new Promise((resolve) => {
    if (!lobbyPort) return resolve(null);
    const origin = `${location.protocol}//${location.hostname}:${lobbyPort}`;
    const frame = document.createElement('iframe');
    frame.hidden = true;
    frame.setAttribute('aria-hidden', 'true');
    frame.src = `${origin}/bridge.html`;
    let seq = 0;
    const waiting = new Map<number, (r: Reply) => void>();

    const call = (msg: object, transfer: Transferable[] = []) =>
      new Promise<Reply>((ok, fail) => {
        const id = ++seq;
        waiting.set(id, ok);
        frame.contentWindow!.postMessage({ id, ...msg }, origin, transfer);
        window.setTimeout(() => {
          if (waiting.delete(id)) fail(new Error('bridge: hết thời gian chờ'));
        }, 60_000);
      });
    const must = (r: Reply) => {
      if (!r.ok) throw new Error(`bridge: ${String(r.value)}`);
      return r;
    };
    const bridge: Bridge = {
      get: async <T>(key: string) => must(await call({ op: 'get', key })).value as T | undefined,
      set: async (key, value, transfer = []) => void must(await call({ op: 'set', key, value }, transfer)),
      del: async (key) => void must(await call({ op: 'del', key })),
      api: async <T>(path: string, body: unknown) => {
        const r = await call({ op: 'api', path, body });
        return { ok: r.ok, status: r.status ?? 0, value: r.value as T };
      },
    };

    const timer = window.setTimeout(() => resolve(null), timeoutMs);
    window.addEventListener('message', (e) => {
      if (e.origin !== origin || e.source !== frame.contentWindow) return;
      const d = e.data as Reply & { ready?: boolean };
      if (d?.ready) {
        clearTimeout(timer);
        resolve(bridge);
        return;
      }
      const cb = waiting.get(d?.id);
      if (cb) {
        waiting.delete(d.id);
        cb(d);
      }
    });
    document.body.appendChild(frame);
  });
  return pending;
}

/** Cầu nối đã kết nối (hoặc null). Gọi sau connectBridge. */
export const bridgeReady = () => pending ?? Promise.resolve(null);
