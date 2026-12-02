import { createEngine } from './engine';
import { CUSTOM_PACK, GAME_PACK, HD_PACK, hdEnabled, loadPack, setHdEnabled, useSharedCache } from './gamefiles';
import { mb, removeDesktop, setReady, updateProgress, updateStatus } from './desktop';
import { cachePlayerName, getPlayerName } from './player';
import type { Xash3DWebRTC } from './webrtc';
import type JSZip from 'jszip';
import { installOverlay } from './overlay';
import { applyClientId, getClientId, setClientId } from './clientid';
import { connectBridge, connectExtension } from './bridge';
import { settingCommands, syncSettings } from './settings';
import { prepareRadio } from './radio';
import { prepareHud } from './hud';

declare global {
  interface Window {
    __xash?: Xash3DWebRTC;
  }
}

// Màn Retina (devicePixelRatio 2): engine vẽ canvas theo điểm ảnh thật (2048x1536) nhưng ống ngắm
// AWP/Scout của client CS vẽ theo nửa kích thước đó, nên chỉ phủ 1/4 màn hình ở góc trái trên,
// phần còn lại thành màn đen. Cho engine chạy ở 1x: ống ngắm vẽ đúng, và nhẹ hơn 4 lần.
// Phải đặt trước khi tạo engine. Thêm ?hidpi=1 vào link để giữ độ nét cao (ống ngắm sẽ lỗi).
if (new URLSearchParams(location.search).get('hidpi') !== '1') {
  Object.defineProperty(window, 'devicePixelRatio', { get: () => 1, configurable: true });
}

// Giữ các AudioContext engine tạo ra để bật lại sau khi người chơi bấm vào trang (tự vào game thì
// AudioContext bị trình duyệt tạm dừng vì chưa có thao tác của người dùng).
const audioContexts: AudioContext[] = [];
{
  const Orig = window.AudioContext;
  if (Orig) {
    window.AudioContext = class extends Orig {
      constructor(opts?: AudioContextOptions) {
        super(opts);
        audioContexts.push(this);
      }
    } as typeof AudioContext;
  }
}
function resumeAudio() {
  for (const ctx of audioContexts) if (ctx.state === 'suspended') void ctx.resume();
}
window.addEventListener('pointerdown', resumeAudio);
window.addEventListener('keydown', resumeAudio);

export type RoomInfo = { id: number; map: string; maps: string[]; lobby_port: number };

// Thông tin phòng (rooms/<N>/room.json, mount vào /room.json): tên phòng, map, link về sảnh.
// Server không có file này (chạy kiểu cũ) thì bỏ qua.
export const roomInfo: Promise<RoomInfo | null> = fetch('/room.json', { cache: 'no-store' })
  .then((r) => (r.ok ? (r.json() as Promise<RoomInfo>) : null))
  .catch(() => null);
// Về sảnh: mở lại đúng phòng chờ của phòng này (#phong-N)
export const lobbyUrl = (r: RoomInfo) => `http://${location.hostname}:${r.lobby_port}/#phong-${r.id}`;
// Nền màn hình chờ = ảnh của map phòng đang chơi (/maps/<map>.jpg). Map hiện tại lấy từ bảng điểm
// (đổi map giữa chừng vẫn đúng), chưa có thì lấy map lúc bật phòng. Ảnh tải xong mới đổi nền.
void roomInfo.then(async (r) => {
  let map = r?.map;
  try {
    const live = await fetch('/live/score.json', { cache: 'no-store' });
    if (live.ok) map = ((await live.json()) as { map?: string }).map || map;
  } catch {
    /* dùng map lúc bật phòng */
  }
  if (!map || !/^[a-z0-9_]+$/.test(map)) return;
  const img = new Image();
  img.onload = () => document.documentElement.style.setProperty('--bg-img', `url('/maps/${map}.jpg')`);
  img.src = `/maps/${map}.jpg`;
});
void roomInfo.then((r) => {
  const el = document.getElementById('room-line');
  if (!r || !el) return;
  el.innerHTML = `Phòng ${r.id} · <a href="${lobbyUrl(r)}">← Về sảnh</a>`;
  el.hidden = false;
});

// Cầu nối tới sảnh (kho gói game dùng chung giữa các phòng, quyền admin, cài đặt): xem bridge.ts.
const bridge = roomInfo.then((r) => connectBridge(r?.lobby_port));
// Có extension thì gói game lấy từ kho của extension (không phụ thuộc IP máy chủ).
const extension = roomInfo.then((r) => connectExtension(r?.lobby_port));

const playButton = document.getElementById('play-button') as HTMLButtonElement;
// Tự vào game sau khi trang tự tải lại (server vừa khởi động lại).
const AUTOPLAY = 'cs16-autoplay';
let leaving = false;

// Vào từ sảnh: ?name=<tên>&cid=<mã người chơi>&play=1 -> dùng hồ sơ của sảnh, vào game luôn
// (không hiện ô nhập tên). Xoá tham số khỏi thanh địa chỉ sau khi đọc.
{
  const q = new URLSearchParams(location.search);
  const name = q.get('name')?.trim();
  const cid = q.get('cid');
  // Đội đã chọn ở phòng chờ của sảnh: tự vào đội này khi vào game (overlay.ts)
  const team = q.get('team');
  if (team === 'CT' || team === 'T') {
    try {
      sessionStorage.setItem('cs16-team', team);
    } catch {
      /* bỏ qua: người chơi tự chọn đội */
    }
  }
  if (name) {
    (document.getElementById('player-name-input') as HTMLInputElement).value = name.slice(0, 24);
    cachePlayerName(name.slice(0, 24));
  }
  if (cid) setClientId(cid);
  if (q.get('play') === '1') {
    try {
      sessionStorage.setItem(AUTOPLAY, '1');
    } catch {
      /* bỏ qua: người chơi bấm Chơi */
    }
  }
  // Đồ hoạ HD chọn ở phòng chờ của sảnh (?hd=1 / 0): nhớ cho các lần tải lại sau
  const hd = q.get('hd');
  if (hd === '0' || hd === '1') setHdEnabled(hd === '1');
  if (name || cid || q.has('play') || team || hd) history.replaceState(null, '', location.pathname);
}
let playing = false;

// ---- Tự cập nhật khi server có bản build mới ----
// Mỗi lần build, tên file JS/CSS trong index.html đổi theo mã băm. Cứ 30 giây đọc lại index.html,
// thấy khác bản đang chạy thì: ở màn hình chờ tải lại ngay; đang chơi thì đợi hết hiệp (banner
// thắng / thua) rồi tải lại và tự vào game.
const assetKey = (html: string) => (html.match(/\/assets\/index-[\w-]+\.(?:js|css)/g) ?? []).sort().join(' ');
const currentAssets = assetKey(document.documentElement.outerHTML);
let updatePending = false;

function reloadForUpdate() {
  leaving = true;
  try {
    if (playing) sessionStorage.setItem(AUTOPLAY, '1');
  } catch {
    /* không lưu được: người chơi bấm Chơi lại */
  }
  window.__xash?.Cmd_ExecuteString('disconnect'); // thoát đàng hoàng, tránh server phải chờ timeout
  window.setTimeout(() => location.reload(), 300);
}

async function checkUpdate() {
  if (updatePending || !currentAssets) return;
  try {
    const r = await fetch(`/?v=${Date.now()}`, { cache: 'no-store' });
    if (!r.ok) return;
    const next = assetKey(await r.text());
    if (!next || next === currentAssets) return;
  } catch {
    return; // server đang khởi động lại: lần sau thử tiếp
  }
  updatePending = true;
  if (!playing) return reloadForUpdate();
  const note = document.createElement('div');
  note.id = 'ov-update';
  note.textContent = 'Có bản cập nhật mới, sẽ tự tải lại khi hết hiệp';
  document.body.appendChild(note);
  window.addEventListener('cs16-round-end', () => window.setTimeout(reloadForUpdate, 3500), { once: true });
  // Dự phòng: 3 phút chưa hết hiệp (chơi một mình, không bot...) thì vẫn tải lại.
  window.setTimeout(reloadForUpdate, 180_000);
}
window.setInterval(checkUpdate, 30_000);
const joinForm = document.getElementById('join-form') as HTMLFormElement;
const hdToggle = document.getElementById('hd-toggle') as HTMLInputElement | null;

const useHd = hdEnabled();
// Công tắc HD trên trang này (nếu có): giờ chọn ở phòng chờ của sảnh
if (hdToggle) {
  hdToggle.checked = useHd;
  hdToggle.addEventListener('change', () => {
    setHdEnabled(hdToggle.checked);
    // Gói HD được nạp lúc mở trang, nên đổi lựa chọn thì tải lại trang.
    const url = new URL(location.href);
    url.searchParams.delete('hd');
    location.replace(url);
  });
}

async function initApp() {
  try {
    const engine = createEngine();
    window.__xash = engine; // để gửi lệnh vào game từ trình duyệt (debug, chọn map)
    await initEngine(engine);
    joinForm.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!playButton.disabled) start(engine);
    });
    playButton.disabled = false;
    setReady();
    let autoplay = false;
    try {
      autoplay = sessionStorage.getItem(AUTOPLAY) === '1';
      sessionStorage.removeItem(AUTOPLAY);
    } catch {
      /* bỏ qua */
    }
    if (autoplay) {
      updateStatus('Đang vào trận…');
      start(engine);
    } else {
      // mở thẳng link phòng (không qua sảnh): nhập tên rồi bấm Chơi
      updateStatus('Sẵn sàng', 'Nhập tên rồi bấm Chơi');
      joinForm.hidden = false;
      playButton.focus();
    }
  } catch (error) {
    console.error('Failed to load game:', error);
    updateStatus('Không tải được game', 'Tải lại trang để thử lại');
  }
}

// Tiến độ tải gộp của các gói (byte).
const packs = new Map<string, { loaded: number; total: number; cached: boolean }>();
function reportDownload() {
  let loaded = 0;
  let total = 0;
  let allCached = true;
  for (const p of packs.values()) {
    loaded += p.loaded;
    total += p.total;
    allCached &&= p.cached;
  }
  updateProgress(loaded, total);
  if (allCached && total > 0) updateStatus('Đọc dữ liệu đã lưu trên máy…', mb(total));
  else updateStatus('Đang tải dữ liệu game…', total ? `${mb(loaded)} / ${mb(total)}` : mb(loaded));
}

function track(url: string) {
  packs.set(url, { loaded: 0, total: 0, cached: false });
  return (loaded: number, total: number, cached: boolean) => {
    packs.set(url, { loaded, total, cached });
    reportDownload();
  };
}

async function writeZip(
  engine: Xash3DWebRTC,
  zip: JSZip,
  label: string,
  rename: (name: string) => string = (n) => n
) {
  const entries = Object.entries(zip.files).filter(([, f]) => !f.dir);
  let done = 0;
  for (const [name, file] of entries) {
    const path = '/rodir/' + rename(name);
    engine.em!.FS.mkdirTree(path.split('/').slice(0, -1).join('/'));
    engine.em!.FS.writeFile(path, await file.async('uint8array'));
    done += 1;
    if (done % 100 === 0 || done === entries.length) {
      updateProgress(done, entries.length);
      updateStatus(label, `${done} / ${entries.length} file`);
    }
  }
}

async function initEngine(engine: Xash3DWebRTC): Promise<void> {
  updateStatus('Đang khởi động engine…');
  const [b, ext] = await Promise.all([bridge, extension]);
  useSharedCache(ext ?? b);
  void syncSettings(b, getClientId());
  const [gamefiles, , hd, custom] = await Promise.all([
    loadPack(GAME_PACK, track(GAME_PACK)),
    engine.init(),
    useHd
      ? loadPack(HD_PACK, track(HD_PACK)).catch((e) => {
          console.warn('HD pack skipped:', e);
          return null;
        })
      : Promise.resolve(null),
    loadPack(CUSTOM_PACK, track(CUSTOM_PACK)).catch((e) => {
      console.warn('custom pack skipped:', e);
      return null;
    }),
  ]);

  await writeZip(engine, gamefiles, 'Đang giải nén dữ liệu game…');

  // Gói HD ghi đè file gốc; giữ đúng chữ hoa/thường của file gốc để không sinh 2 bản trùng tên.
  if (hd) {
    const original = new Map(Object.keys(gamefiles.files).map((n) => [n.toLowerCase(), n]));
    await writeZip(engine, hd, 'Đang nạp gói HD…', (n) => original.get(n.toLowerCase()) ?? n);
  }

  // Model tuỳ chỉnh (vd. Angelina thay Elite Crew) ghi đè sau cùng.
  if (custom) {
    const original = new Map(Object.keys(gamefiles.files).map((n) => [n.toLowerCase(), n]));
    await writeZip(engine, custom, 'Đang nạp model tuỳ chỉnh…', (n) => original.get(n.toLowerCase()) ?? n);
  }

  engine.em!.FS.chdir('/rodir');
  // Giọng radio theo nhân vật (radio.ts): nạp giọng nữ, bảng mã câu radio.
  prepareRadio(engine.em!.FS as unknown as Parameters<typeof prepareRadio>[0]);
  // HUD kiểu CS2 (hud.ts): ẩn số máu / giáp / tiền / đạn / thời gian của HUD gốc
  prepareHud(engine.em!.FS as unknown as Parameters<typeof prepareHud>[0]);
}

function start(engine: Xash3DWebRTC): void {
  playing = true;
  const playerName = getPlayerName() || 'Player';
  cachePlayerName(playerName);
  removeDesktop();

  engine.main();
  engine.Cmd_ExecuteString('_vgui_menus 0');
  // Giữ Ctrl (ngồi) + W (đi tới) thành Ctrl+W, Chrome đóng tab: ngồi bằng C cho an toàn.
  // C: bật / tắt ngồi, Z / X / V: menu radio, đều do overlay.ts xử lý. Bỏ phím gán sẵn của game
  // (Z/X/C mở menu radio dạng chữ, bản web không hiện được).

  // Không kiểm tra lỗi OpenGL (dòng "OpenGL Error" đỏ ở góc trái, lại tốn thời gian mỗi khung hình)
  // và không hiện dòng console ở góc trái ("X died"...). Console (~) vẫn xem đầy đủ.
  engine.Cmd_ExecuteString('gl_check_errors 0');
  engine.Cmd_ExecuteString('con_notifytime 0');
  // Đồ hoạ: map tối dễ nhìn hơn
  engine.Cmd_ExecuteString('gl_overbright 1');
  // Tên tiếng Việt có dấu: chữ trên HUD (tên người chơi, chat, kill feed) đọc theo UTF-8.
  engine.Cmd_ExecuteString('hud_utf8 1');
  // Cài đặt người chơi (độ nhạy, âm lượng, độ sáng, tâm ngắm…): settings.ts, đổi trong menu M.
  // Chạy lại khi đã vào game: lúc này client CS mới khai báo xong các cvar của nó (tâm ngắm, độ nhạy).
  // Ẩn radar chấm tròn của game: đã có minimap (minimap.ts) ở cùng chỗ.
  const applyClientCvars = () => {
    for (const c of settingCommands()) engine.Cmd_ExecuteString(c);
    engine.Cmd_ExecuteString('hideradar');
    // C (ngồi), Z/X/V (radio), B (mua), M (chọn đội) do overlay.ts xử lý: bỏ phím gán sẵn của game
    // (menu chữ cũ). Chạy lại khi vào game vì cấu hình phím của game nạp sau.
    for (const key of ['c', 'z', 'x', 'v', 'b', 'm']) engine.Cmd_ExecuteString(`unbind ${key}`);
    // Không hiện lịch sử nhặt đạn / súng bên phải (HUD mới đã hiện đạn, hud.ts)
    engine.Cmd_ExecuteString('hud_drawhistory_time 0');
  };
  applyClientCvars();
  window.addEventListener('cs16-entered', applyClientCvars);
  // Detail textures chỉ có trong gói HD (maps/<map>_detail.txt)
  engine.Cmd_ExecuteString(`r_detailtextures ${useHd ? 1 : 0}`);
  if (!window.matchMedia('(hover: hover)').matches) {
    engine.Cmd_ExecuteString('touch_enable 1');
  }
  engine.Cmd_ExecuteString(`name "${playerName.replace(/"/g, '')}"`);
  // Mỗi trình duyệt một mã người chơi riêng (trước đây mọi người trùng mã): xem clientid.ts.
  applyClientId();
  engine.Cmd_ExecuteString('connect 127.0.0.1:8080');

  // Menu đẹp: chọn đội/nhân vật (M), mua súng (B), bảng điểm (Tab)
  let preTeam: 'CT' | 'T' | null = null;
  try {
    const t = sessionStorage.getItem('cs16-team');
    if (t === 'CT' || t === 'T') preTeam = t;
  } catch {
    /* bỏ qua */
  }
  const overlay = installOverlay(engine, playerName.replace(/"/g, ''), roomInfo, preTeam);

  // Tự vào game (từ sảnh, sau khi tải lại): trình duyệt chỉ cho khoá chuột và phát tiếng sau khi người
  // chơi bấm vào trang. Hiện lớp phủ "Bấm để vào trận", bấm thì khoá chuột + bật âm thanh.
  if (!navigator.userActivation?.hasBeenActive) {
    const gate = document.createElement('button');
    gate.id = 'ov-gate';
    gate.type = 'button';
    gate.innerHTML = '<strong>Bấm để vào trận</strong><span>Khoá chuột và bật âm thanh</span>';
    gate.addEventListener('click', (e) => {
      e.stopPropagation();
      gate.remove();
      resumeAudio();
      const canvas = document.getElementById('canvas') as HTMLCanvasElement;
      canvas.requestPointerLock?.()?.catch?.(() => {});
    });
    document.body.appendChild(gate);
  }

  // Mất kết nối (server crash rồi watchdog khởi động lại): kết nối WebRTC cũ không dùng lại được,
  // nên chờ server lên lại rồi tự tải lại trang và vào game luôn.
  engine.onLost = () => {
    const note = document.createElement('div');
    note.id = 'ov-toast';
    note.textContent = 'Mất kết nối tới server, đang chờ server khởi động lại…';
    document.body.appendChild(note);
    // Server có thể lên rồi lại bị khởi động lại lần nữa (sảnh mở lại cổng UDP),
    // nên chỉ tải lại khi server trả lời liên tục khoảng 15 giây.
    let okCount = 0;
    const tryReload = async () => {
      try {
        const r = await fetch(`/?t=${Date.now()}`, { method: 'HEAD', cache: 'no-store' });
        okCount = r.ok ? okCount + 1 : 0;
        if (okCount >= 8) {
          leaving = true;
          try {
            sessionStorage.setItem(AUTOPLAY, '1');
          } catch {
            /* không lưu được: người chơi bấm Chơi lại */
          }
          location.reload();
          return;
        }
      } catch {
        okCount = 0; // server chưa lên
      }
      window.setTimeout(tryReload, 2000);
    };
    window.setTimeout(tryReload, 2000);
  };

  // Server crash khi phải ngắt người chơi bị mất kết nối (quá thời gian chờ). Tránh bằng cách
  // luôn thoát đàng hoàng: khi đóng tab, và khi tab bị ẩn lâu (trình duyệt dừng game ở tab nền).
  let hiddenTimer = 0;
  let leftWhileHidden = false;
  window.addEventListener('pagehide', () => engine.Cmd_ExecuteString('disconnect'));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      hiddenTimer = window.setTimeout(() => {
        engine.Cmd_ExecuteString('disconnect');
        leftWhileHidden = true;
      }, 45_000);
    } else {
      clearTimeout(hiddenTimer);
      if (leftWhileHidden) {
        leftWhileHidden = false;
        engine.Cmd_ExecuteString('connect 127.0.0.1:8080');
        overlay.waitForEnter();
      }
    }
  });

  window.addEventListener('beforeunload', (event) => {
    if (leaving) return; // tự tải lại sau khi server khởi động lại: không hỏi
    event.preventDefault();
    event.returnValue = '';
    return '';
  });
}

initApp();
