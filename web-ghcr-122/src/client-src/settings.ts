// Cài đặt người chơi: độ nhạy chuột, âm lượng, độ sáng, tâm ngắm, FPS.
// Lưu ở máy (localStorage, dùng ngay) và trong hồ sơ ở sảnh (qua bridge.ts), nên đổi phòng / đổi máy
// vẫn giữ. Mỗi thay đổi gửi thẳng lệnh console vào engine, không cần vào lại game.
import type { Bridge } from './bridge';

export type Settings = {
  sensitivity: number;
  volume: number;
  music: number;
  brightness: number;
  xhair_size: number; // 0 tự động, 1 nhỏ, 2 vừa, 3 to
  xhair_color: number; // chỉ số trong COLORS
  xhair_alpha: number; // 1: trong suốt
  xhair_dynamic: number; // 1: tâm nở khi di chuyển / bắn
  fps: number;
};

export const DEFAULTS: Settings = {
  sensitivity: 3,
  volume: 0.7,
  music: 0.4,
  brightness: 2,
  xhair_size: 0,
  xhair_color: 0,
  xhair_alpha: 1,
  xhair_dynamic: 1,
  fps: 0,
};

export const COLORS = [
  { name: 'Xanh lá', rgb: '50 250 50' },
  { name: 'Đỏ', rgb: '250 50 50' },
  { name: 'Xanh dương', rgb: '50 120 250' },
  { name: 'Vàng', rgb: '250 250 50' },
  { name: 'Xanh ngọc', rgb: '50 250 250' },
];
const SIZES = ['Tự động', 'Nhỏ', 'Vừa', 'To'];
const SIZE_CVAR = ['auto', 'small', 'medium', 'large'];
const KEY = 'zs-settings';

let current: Settings = { ...DEFAULTS };
let bridge: Bridge | null = null;
let pid = '';
let saveTimer = 0;

function clean(raw: unknown): Settings {
  const out = { ...DEFAULTS };
  if (raw && typeof raw === 'object') {
    for (const k of Object.keys(DEFAULTS) as (keyof Settings)[]) {
      const v = Number((raw as Record<string, unknown>)[k]);
      if (Number.isFinite(v)) out[k] = v;
    }
  }
  out.xhair_color = Math.max(0, Math.min(COLORS.length - 1, Math.round(out.xhair_color)));
  out.xhair_size = Math.max(0, Math.min(3, Math.round(out.xhair_size)));
  return out;
}

try {
  current = clean(JSON.parse(localStorage.getItem(KEY) || 'null'));
} catch {
  /* dùng mặc định */
}

export const getSettings = () => current;

/** Lấy cài đặt trong hồ sơ ở sảnh (nếu có), ghi đè bản trên máy. */
export async function syncSettings(b: Bridge | null, playerId: string) {
  bridge = b;
  pid = playerId;
  if (!b) return current;
  try {
    const r = await b.api<{ settings?: unknown }>('/api/settings', { pid });
    if (r.ok && r.value?.settings) {
      current = clean(r.value.settings);
      localStorage.setItem(KEY, JSON.stringify(current));
    }
  } catch {
    /* giữ bản trên máy */
  }
  return current;
}

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    /* bỏ qua */
  }
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    void bridge?.api('/api/settings/save', { pid, settings: current }).catch(() => {});
  }, 800);
}

/** Lệnh console tương ứng với cài đặt. */
export function settingCommands(s: Settings = current): string[] {
  return [
    `sensitivity ${s.sensitivity.toFixed(2)}`,
    `volume ${s.volume.toFixed(2)}`,
    `MP3Volume ${s.music.toFixed(2)}`,
    `brightness ${s.brightness.toFixed(2)}`,
    `cl_crosshair_size ${SIZE_CVAR[s.xhair_size]}`,
    `cl_crosshair_color "${COLORS[s.xhair_color].rgb}"`,
    `cl_crosshair_translucent ${s.xhair_alpha ? 1 : 0}`,
    `cl_dynamiccrosshair ${s.xhair_dynamic ? 1 : 0}`,
    `cl_showfps ${s.fps ? 1 : 0}`,
  ];
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** HTML phần thân bảng cài đặt (đặt trong panel của overlay). */
export function settingsBody(): string {
  const s = current;
  const range = (k: keyof Settings, label: string, min: number, max: number, step: number, fmt: (v: number) => string) =>
    `<label class="st-row"><span>${label}</span>
      <input type="range" data-set="${k}" min="${min}" max="${max}" step="${step}" value="${s[k]}">
      <output data-out="${k}">${fmt(s[k])}</output></label>`;
  const seg = (k: keyof Settings, label: string, opts: string[]) =>
    `<div class="st-row"><span>${label}</span><div class="ov-row seg-row">${opts
      .map((o, i) => `<button class="ov-btn seg${s[k] === i ? ' on' : ''}" data-set="${k}" data-val="${i}">${esc(o)}</button>`)
      .join('')}</div></div>`;
  const colors = `<div class="st-row"><span>Màu tâm</span><div class="ov-row">${COLORS.map(
    (c, i) =>
      `<button class="st-swatch${s.xhair_color === i ? ' on' : ''}" data-set="xhair_color" data-val="${i}" title="${esc(c.name)}"
        aria-label="${esc(c.name)}" style="--c: rgb(${c.rgb.replace(/ /g, ',')})"></button>`
  ).join('')}</div></div>`;
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  return `<div class="st-grid">
    <section class="adm"><h3>Chuột & hình ảnh</h3>
      ${range('sensitivity', 'Độ nhạy chuột', 0.5, 10, 0.1, (v) => v.toFixed(1))}
      ${range('brightness', 'Độ sáng', 0, 3, 0.1, (v) => v.toFixed(1))}
      ${seg('fps', 'Hiện FPS', ['Tắt', 'Bật'])}</section>
    <section class="adm"><h3>Âm thanh</h3>
      ${range('volume', 'Âm lượng game', 0, 1, 0.05, pct)}
      ${range('music', 'Nhạc', 0, 1, 0.05, pct)}</section>
    <section class="adm"><h3>Tâm ngắm</h3>
      ${colors}
      ${seg('xhair_size', 'Cỡ tâm', SIZES)}
      ${seg('xhair_alpha', 'Trong suốt', ['Không', 'Có'])}
      ${seg('xhair_dynamic', 'Nở khi bắn', ['Không', 'Có'])}</section>
  </div>
  <div class="ov-row st-foot"><button class="ov-btn ghost" data-set-reset>Về mặc định</button>
    <span class="adm-note">Tự lưu vào hồ sơ, dùng cho mọi phòng.</span></div>`;
}

/** Gắn sự kiện cho bảng cài đặt trong `root`. `run` gửi lệnh console, `rerender` vẽ lại bảng. */
export function bindSettings(root: HTMLElement, run: (c: string) => void, rerender: () => void) {
  const applyAll = () => settingCommands().forEach(run);
  root.querySelectorAll<HTMLInputElement>('input[data-set]').forEach((el) =>
    el.addEventListener('input', () => {
      const k = el.dataset.set as keyof Settings;
      current = { ...current, [k]: Number(el.value) };
      const out = root.querySelector(`output[data-out="${k}"]`);
      if (out) out.textContent = k === 'volume' || k === 'music' ? `${Math.round(current[k] * 100)}%` : current[k].toFixed(1);
      applyAll();
      save();
    })
  );
  root.querySelectorAll<HTMLButtonElement>('button[data-set]').forEach((el) =>
    el.addEventListener('click', () => {
      const k = el.dataset.set as keyof Settings;
      current = { ...current, [k]: Number(el.dataset.val) };
      applyAll();
      save();
      rerender();
    })
  );
  root.querySelector('[data-set-reset]')?.addEventListener('click', () => {
    current = { ...DEFAULTS };
    applyAll();
    save();
    rerender();
  });
}
