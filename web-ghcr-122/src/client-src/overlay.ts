// Menu HTML đè lên game: chọn đội, chọn nhân vật, mua súng (B) và bảng điểm (Tab).
// Bản web không có VGUI nên menu gốc của CS chỉ là chữ nhỏ; ở đây gửi đúng lệnh console
// (jointeam / joinclass / lệnh mua) vào engine, server vẫn tự kiểm tra tiền, đội, vùng mua.
import type { Xash3DWebRTC } from './webrtc';
import { onEnginePrint } from './engine';
import type { RoomInfo } from './main';
import { bridgeReady } from './bridge';
import { getClientId } from './clientid';
import { bindSettings, settingsBody } from './settings';
import { installMinimap } from './minimap';
import { hookRadio, playDeath } from './radio';
import { hookUserMsg, reader } from './usermsg';
import { installHud } from './hud';

type Team = 'T' | 'CT';
type Item = { cmd: string; name: string; price: number; img: string; team?: Team };

const UI = '/ui/';

const BUY: { title: string; items: Item[] }[] = [
  {
    title: 'Súng lục',
    items: [
      { cmd: 'glock', name: 'Glock-18', price: 400, img: 'glock18' },
      { cmd: 'usp', name: 'USP', price: 500, img: 'usp45' },
      { cmd: 'p228', name: 'P228', price: 600, img: 'p228' },
      { cmd: 'deagle', name: 'Desert Eagle', price: 650, img: 'deserteagle' },
      { cmd: 'elites', name: 'Dual Elites', price: 800, img: 'elites', team: 'T' },
      { cmd: 'fn57', name: 'Five-SeveN', price: 750, img: 'fiveseven', team: 'CT' },
    ],
  },
  {
    title: 'Shotgun',
    items: [
      { cmd: 'm3', name: 'M3 Super 90', price: 1700, img: 'm3' },
      { cmd: 'xm1014', name: 'XM1014', price: 3000, img: 'xm1014' },
    ],
  },
  {
    title: 'Tiểu liên',
    items: [
      { cmd: 'mac10', name: 'MAC-10', price: 1400, img: 'mac10', team: 'T' },
      { cmd: 'tmp', name: 'TMP', price: 1250, img: 'tmp', team: 'CT' },
      { cmd: 'mp5', name: 'MP5 Navy', price: 1500, img: 'mp5' },
      { cmd: 'ump45', name: 'UMP45', price: 1700, img: 'ump45' },
      { cmd: 'p90', name: 'P90', price: 2350, img: 'p90' },
    ],
  },
  {
    title: 'Súng trường',
    items: [
      { cmd: 'galil', name: 'Galil', price: 2000, img: 'galil', team: 'T' },
      { cmd: 'famas', name: 'FAMAS', price: 2250, img: 'famas', team: 'CT' },
      { cmd: 'ak47', name: 'AK-47', price: 2500, img: 'ak47', team: 'T' },
      { cmd: 'm4a1', name: 'M4A1', price: 3100, img: 'm4a1', team: 'CT' },
      { cmd: 'sg552', name: 'SG 552', price: 3500, img: 'sg552', team: 'T' },
      { cmd: 'aug', name: 'AUG', price: 3500, img: 'aug', team: 'CT' },
      { cmd: 'scout', name: 'Scout', price: 2750, img: 'scout' },
      { cmd: 'awp', name: 'AWP', price: 4750, img: 'awp' },
      { cmd: 'g3sg1', name: 'G3SG1', price: 5000, img: 'g3sg1', team: 'T' },
      { cmd: 'sg550', name: 'SG550', price: 4200, img: 'sg550', team: 'CT' },
    ],
  },
  {
    title: 'Súng máy',
    items: [{ cmd: 'm249', name: 'M249', price: 5750, img: 'm249' }],
  },
  {
    title: 'Trang bị',
    items: [
      { cmd: 'vesthelm', name: 'Giáp + mũ', price: 1000, img: 'kevlar_helmet' },
      { cmd: 'vest', name: 'Giáp', price: 650, img: 'kevlar' },
      { cmd: 'hegren', name: 'Lựu đạn HE', price: 300, img: 'hegrenade' },
      { cmd: 'flash', name: 'Lựu đạn choáng', price: 200, img: 'flashbang' },
      { cmd: 'sgren', name: 'Lựu đạn khói', price: 300, img: 'smokegrenade' },
      { cmd: 'defuser', name: 'Bộ gỡ bom', price: 200, img: 'defuser', team: 'CT' },
      { cmd: 'nvgs', name: 'Kính nhìn đêm', price: 1250, img: 'nightvision' },
      { cmd: 'shield', name: 'Khiên', price: 2200, img: 'shield', team: 'CT' },
    ],
  },
];

const CLASSES: Record<Team, { name: string; img: string }[]> = {
  T: [
    { name: 'Phoenix Connexion', img: 'terror' },
    { name: 'Angelina', img: 'angelina.jpg' },
    { name: 'Arctic Avengers', img: 'arctic' },
    { name: 'Guerilla Warfare', img: 'guerilla' },
  ],
  CT: [
    { name: 'Seal Team 6', img: 'urban' },
    { name: 'Choi Ji Yoon', img: 'choijiyoon.jpg' },
    { name: 'SAS', img: 'sas' },
    { name: 'GIGN', img: 'gign' },
  ],
};

type Score = {
  map: string;
  teams: Record<Team, number>;
  players: { name: string; team: string; kills: number; deaths: number; frags: number; bot?: boolean; alive?: boolean; ping?: number; model?: string; slot?: number }[];
  round?: { id: number; winner: string; reason: string };
};

// Lý do kết thúc hiệp (log server) -> chữ hiển thị dưới banner thắng / thua.
const ROUND_REASON: Record<string, string> = {
  CTs_Win: 'Tiêu diệt toàn bộ đối phương',
  Terrorists_Win: 'Tiêu diệt toàn bộ đối phương',
  Target_Bombed: 'Bom đã nổ',
  Bomb_Defused: 'Gỡ bom thành công',
  Target_Saved: 'Hết giờ, mục tiêu an toàn',
  All_Hostages_Rescued: 'Giải cứu toàn bộ con tin',
  Hostages_Not_Rescued: 'Con tin chưa được giải cứu',
  VIP_Escaped: 'VIP đã thoát',
  VIP_Assassinated: 'VIP bị hạ',
  VIP_Not_Escaped: 'VIP không thoát được',
  Terrorists_Escaped: 'Đối phương đã thoát',
  Terrorists_Not_Escaped: 'Chặn được đối phương',
  CTs_PreventEscape: 'Chặn được đối phương',
  Round_Draw: 'Hoà',
};

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function installOverlay(
  engine: Xash3DWebRTC,
  playerName: string,
  room: Promise<RoomInfo | null>,
  preTeam: Team | null = null // đội đã chọn ở phòng chờ của sảnh
) {
  let roomData: RoomInfo | null = null;
  const roomP = room;
  void room.then((r) => (roomData = r));
  const canvas = document.getElementById('canvas') as HTMLCanvasElement;
  const root = document.createElement('div');
  root.id = 'overlay';
  root.hidden = true;
  document.body.appendChild(root);

  const board = document.createElement('div');
  board.id = 'scoreboard';
  board.hidden = true;
  document.body.appendChild(board);

  const toastEl = document.createElement('div');
  toastEl.id = 'ov-toast';
  toastEl.hidden = true;
  document.body.appendChild(toastEl);
  let toastTimer = 0;
  function toast(msg: string, ms = 2500) {
    toastEl.textContent = msg;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => (toastEl.hidden = true), ms);
  }

  type Kind = 'team' | 'class' | 'buy' | 'settings';
  let open: Kind | null = null;
  let myTeam: Team | null = null;
  let chatting = false;
  let tabHeld = false;
  let consoleOpen = false; // console của engine (phím ~): mọi phím phải đi thẳng vào console
  let hotkeys: ((n: number) => void) | null = null;

  const cmd = (c: string) => engine.Cmd_ExecuteString(c);

  // Nhả mọi phím di chuyển / bắn. Dùng khi mở menu hoặc rời cửa sổ (Alt-Tab, bấm ra ngoài):
  // lúc đó trình duyệt không gửi sự kiện nhả phím, nhân vật bị kẹt đi lùi / đi tới / bắn mãi.
  // Ngồi bằng C là bật / tắt (không phải giữ), nên không nhả khi mở menu hay rời cửa sổ.
  const HELD = ['forward', 'back', 'moveleft', 'moveright', 'left', 'right', 'jump', 'speed', 'attack', 'attack2', 'use', 'reload', 'showscores'];
  function releaseKeys() {
    for (const k of HELD) engine.Cmd_ExecuteString(`-${k}`);
    if (!duckToggled) engine.Cmd_ExecuteString('-duck');
    ctrlHeld = false;
    renderStance();
  }

  // ---- Tư thế: C bật / tắt ngồi, Ctrl giữ để ngồi (như cũ). Icon đứng / ngồi ở góc trái dưới ----
  let duckToggled = false;
  let ctrlHeld = false;
  const stanceEl = document.createElement('div');
  stanceEl.id = 'ov-stance';
  stanceEl.hidden = true;
  document.body.appendChild(stanceEl);
  // Ảnh biểu tượng đứng / ngồi (ui/stance-stand.png, ui/stance-crouch.png). Tải trước để đổi không bị nháy.
  const STANCE_IMG = { stand: `${UI}stance-stand.png`, crouch: `${UI}stance-crouch.png` };
  for (const src of Object.values(STANCE_IMG)) new Image().src = src;
  function renderStance() {
    const ducked = duckToggled || ctrlHeld;
    stanceEl.innerHTML = `<img src="${ducked ? STANCE_IMG.crouch : STANCE_IMG.stand}" alt="">`;
    stanceEl.title = ducked ? (duckToggled ? 'Đang ngồi (C để đứng)' : 'Đang ngồi') : 'Đang đứng';
    stanceEl.classList.toggle('ducked', ducked);
    stanceEl.classList.toggle('locked', duckToggled);
  }
  renderStance();
  function toggleDuck(on = !duckToggled) {
    duckToggled = on;
    cmd(on ? '+duck' : '-duck');
    renderStance();
  }
  window.addEventListener('blur', releaseKeys);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) releaseKeys();
  });
  document.addEventListener('pointerlockchange', () => {
    if (!document.pointerLockElement) releaseKeys();
  });

  // ---- Chỉ chọn đội khi đã vào hẳn game ----
  // Server crash ("double free or corruption") nếu nhận jointeam/joinclass trước khi người chơi
  // "entered the game" (đang tải map). Biết đã vào game khi tên mình có trong /live/score.json
  // (container score ghi theo log server). Lệnh bấm sớm được giữ lại, gửi khi đã vào.
  let entered = false;
  let seenAbsent = false; // phải thấy "chưa có tên" trước, tránh đọc nhầm dữ liệu của lần vào trước
  let enterWaitStart = Date.now();
  let enterTimer = 0;
  const pendingTeam: string[] = [];
  const isMe = (n: string) => isMeName(n); // isMeName khai báo bên dưới (tên thật trong game)

  function teamCmd(c: string) {
    if (entered) cmd(c);
    else {
      pendingTeam.push(c);
      toast('Đang vào game, sẽ chọn đội ngay khi vào xong', 2500);
    }
  }

  function onEntered() {
    entered = true;
    stanceEl.hidden = false;
    window.dispatchEvent(new CustomEvent('cs16-entered')); // main.ts: áp dụng cài đặt, ẩn radar cũ
    clearInterval(enterTimer);
    if (pendingTeam.length) {
      const cmds = pendingTeam.splice(0);
      cmds.forEach((c, i) => window.setTimeout(() => cmd(c), i * 300));
      // Menu chữ của server vẫn hiện: bấm lại số vừa chọn để ẩn (như clearTextMenu).
      const last = /(\d+)$/.exec(cmds[cmds.length - 1])?.[1];
      if (last) window.setTimeout(() => cmd(`slot${last}`), cmds.length * 300 + 500);
    } else if (preTeam && !myTeam) {
      // Đã chọn đội ở phòng chờ: vào đội luôn, chỉ còn chọn nhân vật
      pickTeam(preTeam === 'CT' ? '2' : '1');
    } else if (!open && !myTeam) {
      openTeam();
    }
  }

  async function checkEntered() {
    try {
      const r = await fetch(`/live/score.json?t=${Date.now()}`, { cache: 'no-store' });
      if (r.ok) {
        const s = (await r.json()) as Score;
        const here = s.players.some((p) => isMe(p.name));
        if (!here) seenAbsent = true;
        else if (seenAbsent) return onEntered();
      }
    } catch {
      /* thử lại lần sau */
    }
    // Không đọc được bảng điểm (trùng tên, container score tắt): coi như đã vào sau 30 giây.
    if (Date.now() - enterWaitStart > 30_000) onEntered();
  }

  /** Gọi mỗi khi bắt đầu kết nối (vào lần đầu, vào lại sau khi tab bị ẩn lâu). */
  function waitForEnter() {
    entered = false;
    seenAbsent = false;
    enterWaitStart = Date.now();
    myTeam = null;
    clearInterval(enterTimer);
    enterTimer = window.setInterval(checkEntered, 1000);
    void checkEntered();
  }
  // jointeam/joinclass không đóng menu chữ cũ của server. Bấm lại đúng số vừa chọn (slotN) để client
  // ẩn menu đó; server đã xử lý lệnh join trước nên lựa chọn không đổi.
  const clearTextMenu = (n: string | number) => window.setTimeout(() => cmd(`slot${n}`), 500);

  // Chặn chuột/phím trên menu đi xuống game.
  for (const ev of ['mousedown', 'mouseup', 'click', 'wheel', 'contextmenu'] as const) {
    root.addEventListener(ev, (e) => e.stopPropagation());
  }

  function show(kind: Kind, html: string, keys: (n: number) => void) {
    releaseKeys();
    open = kind;
    hotkeys = keys;
    root.innerHTML = html;
    root.hidden = false;
    if (document.pointerLockElement) document.exitPointerLock();
  }

  function close(relock = true) {
    open = null;
    hotkeys = null;
    root.hidden = true;
    root.innerHTML = '';
    if (relock) canvas.requestPointerLock?.()?.catch?.(() => {});
  }

  function panel(title: string, sub: string, body: string, wide = false) {
    return `<div class="ov-panel${wide ? ' wide' : ''}" role="dialog" aria-label="${esc(title)}">
      <header class="ov-head"><div><h2>${esc(title)}</h2><p>${sub}</p></div>
      <button class="ov-close" data-close aria-label="Đóng">Esc</button></header>${body}</div>`;
  }

  root.addEventListener('click', (e) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>(
      '[data-close],[data-team],[data-class],[data-buy],[data-admin],[data-diff],[data-settings]'
    );
    if (!t) {
      if (e.target === root) close();
      return;
    }
    if (t.dataset.close !== undefined) close();
    else if (t.dataset.team) pickTeam(t.dataset.team);
    else if (t.dataset.class) pickClass(Number(t.dataset.class));
    else if (t.dataset.buy) buy(t.dataset.buy);
    else if (t.dataset.admin) admin(t.dataset.admin);
    else if (t.dataset.diff) setDifficulty(Number(t.dataset.diff));
    else if (t.dataset.settings !== undefined) openSettings();
  });

  // ---- Chọn đội / nhân vật ----
  function openTeam(refresh = true) {
    const body = `<div class="ov-teams">
      <button class="team-card t" data-team="1"><img src="${UI}terror.png" alt=""><span><b>1</b> Scambodia</span><small>Đặt bom · giữ con tin</small></button>
      <button class="team-card ct" data-team="2"><img src="${UI}gign.png" alt=""><span><b>2</b> zSafety</span><small>Gỡ bom · giải cứu con tin</small></button>
    </div>
    <div class="ov-row">
      <button class="ov-btn" data-team="5"><b>5</b> Tự chọn đội</button>
      <button class="ov-btn ghost" data-team="6"><b>6</b> Xem (spectator)</button>
    </div>${adminSections()}`;
    show('team', panel('Chọn đội', 'Bấm vào thẻ hoặc phím số · M để mở lại menu này', body, true), (n) => {
      if ([1, 2, 5, 6].includes(n)) pickTeam(String(n));
    });
    if (refresh) void refreshAdmin();
  }

  // ---- Radio: danh sách nhỏ ở mép trái, không che màn hình, không nhả chuột (vẫn chạy / bắn được) ----
  // Z: 9 câu hay dùng · X: hiệu lệnh · V: trả lời. Phím số để gửi, bấm lại phím nhóm hoặc Esc để đóng,
  // tự đóng sau 4 giây. Lệnh radio là lệnh của game (server phát tiếng và chữ cho cả đội).
  const RADIO: { key: string; title: string; items: [string, string][] }[] = [
    {
      key: 'Z',
      title: 'Nhanh',
      items: [
        ['coverme', 'Yểm trợ tôi'],
        ['followme', 'Theo tôi'],
        ['go', 'Tiến lên'],
        ['fallback', 'Rút lui'],
        ['enemyspot', 'Thấy địch'],
        ['needbackup', 'Cần hỗ trợ'],
        ['sectorclear', 'Khu vực an toàn'],
        ['roger', 'Rõ'],
        ['negative', 'Không'],
      ],
    },
    {
      key: 'X',
      title: 'Hiệu lệnh',
      items: [
        ['takepoint', 'Giữ vị trí này'],
        ['holdpos', 'Giữ nguyên vị trí'],
        ['regroup', 'Tập hợp lại'],
        ['sticktog', 'Đi cùng nhau'],
        ['getinpos', 'Vào vị trí'],
        ['stormfront', 'Xông lên'],
        ['report', 'Báo cáo tình hình'],
        ['takingfire', 'Đang bị bắn'],
      ],
    },
    {
      key: 'V',
      title: 'Trả lời',
      items: [
        ['roger', 'Rõ'],
        ['enemyspot', 'Thấy địch'],
        ['needbackup', 'Cần tiếp viện'],
        ['sectorclear', 'An toàn'],
        ['inposition', 'Đã vào vị trí'],
        ['reportingin', 'Báo cáo'],
        ['getout', 'Sắp nổ, chạy đi'],
        ['negative', 'Không'],
        ['enemydown', 'Đã hạ địch'],
      ],
    },
  ];
  const RADIO_KEYS: Record<string, number> = { z: 0, x: 1, v: 2 };
  const radioEl = document.createElement('div');
  radioEl.id = 'ov-radio';
  radioEl.hidden = true;
  document.body.appendChild(radioEl);
  let radioGroup = -1; // nhóm đang mở, -1 = đóng
  let radioTimer = 0;
  function openRadio(group: number) {
    if (radioGroup === group) return closeRadio();
    radioGroup = group;
    const g = RADIO[group];
    radioEl.innerHTML = `<div class="rd-tabs">${RADIO.map(
      (r, i) => `<span class="${i === group ? 'on' : ''}"><kbd>${r.key}</kbd>${esc(r.title)}</span>`
    ).join('')}</div><ol>${g.items.map(([, label], i) => `<li><kbd>${i + 1}</kbd>${esc(label)}</li>`).join('')}</ol>`;
    radioEl.hidden = false;
    clearTimeout(radioTimer);
    radioTimer = window.setTimeout(closeRadio, 4000);
  }
  function closeRadio() {
    radioGroup = -1;
    radioEl.hidden = true;
    clearTimeout(radioTimer);
  }
  function sendRadio(c: string) {
    cmd(c);
    closeRadio();
  }

  // ---- Cài đặt (settings.ts) ----
  function openSettings() {
    show('settings', panel('Cài đặt', 'Áp dụng ngay · lưu vào hồ sơ của bạn', settingsBody(), true), () => {});
    bindSettings(root, cmd, () => open === 'settings' && openSettings());
  }

  function pickTeam(v: string) {
    teamCmd(`jointeam ${v}`);
    if (v === '1') myTeam = 'T';
    else if (v === '2') myTeam = 'CT';
    if (v === '1' || v === '2') openClass(myTeam!);
    else {
      if (v === '5') teamCmd('joinclass 5');
      if (entered) clearTextMenu(v);
      close();
    }
  }

  function openClass(team: Team) {
    const cards = CLASSES[team]
      .map(
        (c, i) =>
          `<button class="class-card" data-class="${i + 1}"><img src="${UI}${c.img.includes('.') ? c.img : c.img + '.png'}" alt=""><span><b>${i + 1}</b> ${esc(c.name)}</span></button>`
      )
      .join('');
    const body = `<div class="ov-classes">${cards}</div>
      <div class="ov-row"><button class="ov-btn" data-class="5"><b>5</b> Ngẫu nhiên</button></div>`;
    show(
      'class',
      panel('Chọn nhân vật', team === 'T' ? 'Đội Scambodia' : 'Đội zSafety', body),
      (n) => {
        if (n >= 1 && n <= 5) pickClass(n);
      }
    );
  }

  function pickClass(n: number) {
    teamCmd(`joinclass ${n}`);
    if (entered) clearTextMenu(n);
    close();
  }

  // ---- Mua súng ----
  function openBuy() {
    const team = myTeam ?? teamFromScore();
    let hot = 0;
    const hotMap = new Map<number, string>();
    const sections = BUY.map((g) => {
      const cards = g.items
        .map((it) => {
          const blocked = team && it.team && it.team !== team;
          const tag = it.team ? `<i class="tag ${it.team.toLowerCase()}">${it.team}</i>` : '';
          return `<button class="buy-card${blocked ? ' blocked' : ''}" data-buy="${it.cmd}" ${blocked ? 'disabled' : ''}>
            ${tag}<img src="${UI}${it.img}.png" alt="" loading="lazy"><span>${esc(it.name)}</span><em>$${it.price.toLocaleString('en-US')}</em></button>`;
        })
        .join('');
      return `<section><h3>${esc(g.title)}</h3><div class="buy-grid">${cards}</div></section>`;
    }).join('');
    const quick = `<div class="ov-row">
      <button class="ov-btn" data-buy="primammo"><b>${++hot}</b> Đạn súng chính</button>
      <button class="ov-btn" data-buy="secammo"><b>${++hot}</b> Đạn súng lục</button>
      <button class="ov-btn" data-buy="vesthelm"><b>${++hot}</b> Giáp + mũ</button>
      <button class="ov-btn ghost" data-close>Đóng (B / Esc)</button></div>`;
    hotMap.set(1, 'primammo').set(2, 'secammo').set(3, 'vesthelm');
    const sub = team
      ? `Đội ${team === 'T' ? 'Scambodia' : 'zSafety'} · phải đứng trong vùng mua, trong thời gian mua`
      : 'Phải đứng trong vùng mua, trong thời gian mua';
    show('buy', panel('Mua trang bị', sub, `<div class="buy-scroll">${sections}</div>${quick}`, true), (n) => {
      const c = hotMap.get(n);
      if (c) buy(c, false);
    });
  }

  // Mua súng là mua luôn đầy đạn dự trữ (bấm mua đạn nhiều lần; server tự dừng khi đầy / hết tiền).
  const PISTOLS = new Set(BUY.find((g) => g.title === 'Súng lục')!.items.map((i) => i.cmd));
  const PRIMARY = new Set(
    BUY.filter((g) => g.title !== 'Súng lục' && g.title !== 'Trang bị').flatMap((g) => g.items.map((i) => i.cmd))
  );
  // buyammo1 / buyammo2: lệnh mua 1 băng đạn trực tiếp của server (primammo / secammo của client mở
  // menu mua chữ cũ rồi chọn, menu đó kẹt lại trên màn hình).
  function fillAmmo(kind: 'primammo' | 'secammo', times = 8) {
    const c = kind === 'primammo' ? 'buyammo1' : 'buyammo2';
    for (let i = 0; i < times; i++) window.setTimeout(() => cmd(c), 120 + i * 60);
  }
  function buy(c: string, closeAfter = c !== 'primammo' && c !== 'secammo') {
    if (c === 'primammo' || c === 'secammo') fillAmmo(c, 8);
    else cmd(c);
    if (PRIMARY.has(c)) fillAmmo('primammo');
    else if (PISTOLS.has(c)) fillAmmo('secammo');
    if (closeAfter) close();
  }
  // Sang hiệp mới / hồi sinh (tin ResetHUD server gửi cho mình): tự nạp đầy đạn cho súng đang có.
  // Server phát súng sau tin ResetHUD một chút: nạp lúc 1 giây và nạp lại lúc 2,5 giây cho chắc
  // (đạn đã đầy thì server không bán thêm).
  function refillOnSpawn() {
    for (const at of [1000, 2500]) {
      window.setTimeout(() => {
        fillAmmo('primammo');
        window.setTimeout(() => fillAmmo('secammo'), 600);
      }, at);
    }
  }

  // ---- Bảng điểm ----
  let score: Score | null = null;
  let boardTimer = 0;

  function teamFromScore(): Team | null {
    const me = score?.players.find((p) => p.name === playerName);
    return me?.team === 'T' || me?.team === 'CT' ? me.team : null;
  }

  async function refreshBoard() {
    try {
      const r = await fetch(`/live/score.json?t=${Date.now()}`, { cache: 'no-store' });
      if (r.ok) score = (await r.json()) as Score;
    } catch {
      /* giữ dữ liệu cũ */
    }
    renderBoard();
  }

  function renderBoard() {
    const s = score;
    const rows = (team: string) =>
      (s?.players ?? [])
        .filter((p) => p.team === team)
        .map(
          (p) => `<tr class="${p.name === playerName ? 'me' : ''}"><td class="n">${esc(p.name)}${p.bot ? ' <i class="bot">BOT</i>' : ''}</td>
          <td>${p.frags}</td><td>${p.deaths}</td><td class="p">${p.bot ? 'BOT' : (p.ping ?? '–')}</td></tr>`
        )
        .join('') || `<tr class="empty"><td colspan="4">Chưa có ai</td></tr>`;
    const table = (team: Team, label: string) => `<div class="sb-team ${team.toLowerCase()}">
      <div class="sb-head"><span>${label}</span><strong>${s?.teams?.[team] ?? 0}</strong></div>
      <table><thead><tr><th class="n">Người chơi</th><th>Hạ</th><th>Chết</th><th>Ping</th></tr></thead>
      <tbody>${rows(team)}</tbody></table></div>`;
    const spec = (s?.players ?? []).filter((p) => p.team !== 'T' && p.team !== 'CT');
    board.innerHTML = `<div class="sb-panel">
      <header><h2>Bảng điểm</h2><span>${esc(s?.map || '')}</span></header>
      <div class="sb-cols">${table('CT', 'zSafety')}${table('T', 'Scambodia')}</div>
      <footer>${spec.length ? `Đang xem: ${spec.map((p) => esc(p.name)).join(', ')} · ` : ''}M: chọn đội, cài đặt${isAdmin ? ', ván mới, bot' : ''}</footer>
    </div>`;
  }

  function showBoard(on: boolean) {
    if (on === !board.hidden) return;
    board.hidden = !on;
    clearInterval(boardTimer);
    if (on) {
      renderBoard();
      void refreshBoard();
      boardTimer = window.setInterval(refreshBoard, 1000);
    }
  }

  // ---- Điều khiển trong menu chọn đội (M): ván mới, bot ----
  // Chỉ chủ phòng / admin: lệnh gửi qua sảnh (bridge.ts -> lobby.py kiểm tra quyền -> stdin server).
  // Client không có rcon. `local`: lệnh của riêng người chơi, ai cũng dùng được.
  const ADMIN: { key: string; label: string; local?: string; close?: boolean; note: string }[] = [
    { key: 'restart', label: 'Ván mới', close: true, note: 'Ván mới sau 1 giây' },
    // yb kill: giết hết bot. Phe còn người sống thắng hiệp, sang hiệp mới, tỉ số giữ nguyên.
    { key: 'nextround', label: 'Hiệp mới (giết bot)', close: true, note: 'Giết hết bot, sang hiệp mới' },
    { key: 'suicide', label: 'Tự sát', local: 'kill', close: true, note: 'Tự sát' },
    { key: 'add_ct', label: 'Thêm bot zSafety', note: 'Thêm 1 bot zSafety' },
    { key: 'add_t', label: 'Thêm bot Scambodia', note: 'Thêm 1 bot Scambodia' },
    { key: 'add', label: 'Thêm bot (tự chia đội)', note: 'Thêm 1 bot' },
    { key: 'kick', label: 'Bớt 1 bot', note: 'Bớt 1 bot' },
    { key: 'kickall', label: 'Xoá hết bot', note: 'Đã xoá hết bot' },
  ];
  // Quyền điều khiển phòng: hỏi sảnh khi mở menu M (sảnh có thể đổi admin lúc đang chơi).
  let isAdmin = false;
  async function checkAdmin() {
    const b = await bridgeReady();
    const r = await roomP;
    if (!b || !r) return false;
    try {
      const res = await b.api<{ admin?: boolean }>(`/api/rooms/${r.id}/perm`, { pid: getClientId() });
      return !!res.value?.admin;
    } catch {
      return false;
    }
  }
  async function roomCmd(action: string, arg?: string | number) {
    const b = await bridgeReady();
    const r = await roomP;
    if (!b || !r) return toast('Không kết nối được sảnh, không gửi được lệnh', 3000);
    try {
      const res = await b.api<{ error?: string }>(`/api/rooms/${r.id}/cmd`, { pid: getClientId(), action, arg });
      if (!res.ok) toast(res.value?.error || 'Không gửi được lệnh', 3000);
    } catch {
      toast('Không gửi được lệnh', 3000);
    }
  }
  const DIFF = ['Mới tập', 'Dễ', 'Vừa', 'Khó', 'Siêu khó'];
  let difficulty = 2; // khớp yb_difficulty trong custom/yapb/.../yapb.cfg
  try {
    const d = Number(localStorage.getItem('cs16-bot-diff'));
    if (d >= 0 && d <= 4 && localStorage.getItem('cs16-bot-diff') !== null) difficulty = d;
  } catch {
    /* localStorage bị chặn */
  }
  // Đổi map cho cả phòng (chủ phòng / admin) + nút về sảnh. Danh sách map lấy từ /room.json.
  function mapSection() {
    if (!roomData?.maps?.length) return '';
    const cur = score?.map || roomData.map;
    const name = (m: string) => m.replace(/^(de|cs|as)_/, '').replace(/_/g, ' ');
    const opts = roomData.maps
      .map((m) => `<option value="${m}" ${m === cur ? 'selected' : ''}>${esc(name(m))} (${m})</option>`)
      .join('');
    const lobby = `http://${location.hostname}:${roomData.lobby_port}/#phong-${roomData.id}`;
    const pick = isAdmin
      ? `<select class="ov-select" id="map-select" aria-label="Chọn map">${opts}</select>
      <button class="ov-btn" data-admin="changemap">Đổi map</button>`
      : '';
    return `<section class="adm"><h3>Map <span>Phòng ${roomData.id} · đang chơi ${esc(cur)}</span></h3>
      <div class="ov-row">${pick}<a class="ov-btn ghost-link" href="${lobby}">Về phòng chờ (sảnh)</a></div></section>`;
  }

  function adminSections() {
    const btn = (i: number) => `<button class="ov-btn" data-admin="${ADMIN[i].key}">${esc(ADMIN[i].label)}</button>`;
    const bots = (score?.players ?? []).filter((p) => p.bot);
    const count = (t: string) => bots.filter((p) => p.team === t).length;
    const diff = DIFF.map(
      (d, i) => `<button class="ov-btn seg${i === difficulty ? ' on' : ''}" data-diff="${i}">${esc(d)}</button>`
    ).join('');
    const mine = `<section class="adm"><h3>Của bạn</h3>
        <div class="ov-row">${btn(2)}<button class="ov-btn" data-settings>Cài đặt</button></div></section>`;
    if (!isAdmin) {
      return `<div class="adm-grid">${mine}${mapSection()}
        <p class="adm-note adm-wide">Ván mới, bot, đổi map: chỉ chủ phòng hoặc admin.</p></div>`;
    }
    return `<div class="adm-grid">${mine}
      <section class="adm"><h3>Ván đấu <span>áp dụng cho cả server</span></h3>
        <div class="ov-row">${btn(1)}${btn(0)}</div>
        <p class="adm-note">Hiệp mới: giết hết bot, giữ tỉ số và tiền. Ván mới: tỉ số, điểm, tiền về ban đầu.</p></section>
      <section class="adm"><h3>Bot <span>${bots.length} bot · zSafety ${count('CT')} · Scambodia ${count('T')}</span></h3>
        <div class="ov-row">${btn(3)}${btn(4)}${btn(5)}</div>
        <div class="ov-row">${btn(6)}${btn(7)}</div></section>
      <section class="adm"><h3>Độ khó bot <span>cho bot thêm sau</span></h3>
        <div class="ov-row seg-row">${diff}</div></section>${mapSection()}</div>`;
  }

  async function refreshAdmin() {
    isAdmin = await checkAdmin();
    try {
      const r = await fetch(`/live/score.json?t=${Date.now()}`, { cache: 'no-store' });
      if (r.ok) score = (await r.json()) as Score;
    } catch {
      /* giữ dữ liệu cũ */
    }
    if (open === 'team') openTeam(false);
  }

  function admin(key: string) {
    if (key === 'changemap') {
      const m = (document.getElementById('map-select') as HTMLSelectElement | null)?.value;
      if (!m || !roomData?.maps.includes(m)) return;
      void roomCmd('map', m);
      toast(`Đang đổi sang ${m}…`, 2500);
      close();
      return;
    }
    const a = ADMIN.find((x) => x.key === key);
    if (!a) return;
    if (a.local) cmd(a.local);
    else void roomCmd(key);
    toast(a.note, 1500);
    if (a.close) close();
    else window.setTimeout(refreshAdmin, 1200); // cập nhật số bot
  }

  function setDifficulty(d: number) {
    difficulty = d;
    try {
      localStorage.setItem('cs16-bot-diff', String(d));
    } catch {
      /* bỏ qua */
    }
    void roomCmd('difficulty', d);
    toast(`Độ khó bot: ${DIFF[d]}`, 1500);
    if (open === 'team') openTeam(false);
  }

  // ---- Phím tắt (capture: chạy trước engine) ----
  window.addEventListener(
    'keydown',
    (e) => {
      if (!engine.running) return;
      const k = e.key.toLowerCase();

      // Giữ Ctrl / Shift (ngồi / đi chậm): trình duyệt bắn keydown lặp lại liên tục, game không cần.
      if (e.repeat && ['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) {
        e.stopImmediatePropagation();
        e.preventDefault();
        return;
      }
      // Đang giữ Ctrl để ngồi: chặn phím tắt trình duyệt chặn được (Ctrl+S, D, F, P, R…), phím vẫn
      // vào game. Ctrl+W / Ctrl+T / Ctrl+N thì trình duyệt không cho chặn (trang HTTP): ngồi bằng C.
      if ((e.ctrlKey || e.metaKey) && !['Control', 'Meta'].includes(e.key)) e.preventDefault();

      if (open) {
        e.stopImmediatePropagation();
        e.preventDefault();
        if (k === 'escape' || (open === 'buy' && k === 'b') || (open === 'team' && k === 'm')) close();
        else if (/^[0-9]$/.test(k)) hotkeys?.(Number(k));
        return;
      }

      // Console engine bật / tắt bằng phím ~ (Backquote), Esc cũng đóng. Đang mở thì không bắt phím
      // nào (trước đây gõ chữ m trong console thì bật menu chọn đội).
      if (e.code === 'Backquote') {
        consoleOpen = !consoleOpen;
        return;
      }
      if (consoleOpen) {
        if (k === 'escape') consoleOpen = false;
        return;
      }

      // Đang gõ chat: để phím đi thẳng vào game.
      if (chatting) {
        if (k === 'enter' || k === 'escape') chatting = false;
        return;
      }
      if (k === 'y' || k === 'u') {
        chatting = true;
        return;
      }

      if (e.key === 'Control') {
        ctrlHeld = true;
        renderStance();
      }
      if (k === 'c' && !e.ctrlKey && !e.metaKey) {
        e.stopImmediatePropagation();
        e.preventDefault();
        if (!e.repeat) toggleDuck();
        return;
      }
      // Radio đang mở: phím số chọn câu, Esc đóng (các phím khác vẫn vào game)
      if (radioGroup >= 0) {
        if (/^[1-9]$/.test(k)) {
          e.stopImmediatePropagation();
          e.preventDefault();
          const it = RADIO[radioGroup].items[Number(k) - 1];
          if (it) sendRadio(it[0]);
          return;
        }
        if (k === 'escape') {
          e.stopImmediatePropagation();
          e.preventDefault();
          closeRadio();
          return;
        }
      }
      const radio = RADIO_KEYS[k];
      if (radio !== undefined && !e.repeat && !e.ctrlKey && !e.metaKey) {
        e.stopImmediatePropagation();
        e.preventDefault();
        openRadio(radio);
        return;
      }

      if (k === 'tab') {
        e.stopImmediatePropagation();
        e.preventDefault();
        tabHeld = true;
        showBoard(true);
      } else if (k === 'b' && !e.repeat) {
        e.stopImmediatePropagation();
        e.preventDefault();
        openBuy();
      } else if (k === 'm' && !e.repeat) {
        e.stopImmediatePropagation();
        e.preventDefault();
        openTeam();
      }
    },
    true
  );
  window.addEventListener(
    'keyup',
    (e) => {
      // Nhả phím luôn cho đi tiếp vào game, kể cả khi menu đang mở: nếu chặn, game không biết
      // phím đã nhả (vd. đang giữ S rồi bấm B mua súng) và nhân vật cứ đi lùi mãi.
      if (e.key === 'Control') {
        ctrlHeld = false;
        renderStance();
      }
      if (e.key.toLowerCase() === 'c') {
        e.stopImmediatePropagation(); // C là bật / tắt: nhả phím không đứng dậy
        return;
      }
      if (e.key === 'Tab') {
        e.stopImmediatePropagation();
        e.preventDefault();
        tabHeld = false;
        showBoard(false);
      }
    },
    true
  );

  // Server tự mở menu chọn đội (dạng chữ) khi mới vào: mở menu đẹp thay thế, khi đã vào hẳn game.
  waitForEnter();

  // ---- Banner thắng / thua giữa màn hình ----
  // Container score ghi kết quả hiệp vào /live/score.json (round.id tăng mỗi hiệp). Hiện banner khi
  // id đổi; lần đọc đầu chỉ ghi nhận, không hiện. Chữ "zSafety Win!" gốc của game đã để trống
  // (custom/rename_teams.py) để không bị trùng.
  const roundEl = document.createElement('div');
  roundEl.id = 'ov-round';
  roundEl.hidden = true;
  document.body.appendChild(roundEl);
  let lastRoundId = -1;
  let roundTimer = 0;
  function showRound(r: NonNullable<Score['round']>) {
    window.dispatchEvent(new CustomEvent('cs16-round-end')); // main.ts: cập nhật bản mới lúc hết hiệp
    const mine = myTeam ?? teamFromScore();
    const draw = r.winner !== 'T' && r.winner !== 'CT';
    const name = r.winner === 'T' ? 'Scambodia' : 'zSafety';
    const me = draw || !mine ? '' : mine === r.winner ? 'Bạn thắng' : 'Bạn thua';
    roundEl.className = draw ? 'draw' : r.winner.toLowerCase();
    roundEl.innerHTML = `<div class="r-title">${draw ? 'Hoà' : `${name} thắng`}</div>
      <div class="r-sub">${esc(ROUND_REASON[r.reason] ?? '')}${me ? ` · <b>${me}</b>` : ''}</div>`;
    roundEl.hidden = false;
    roundEl.classList.remove('show');
    void roundEl.offsetWidth; // chạy lại animation
    roundEl.classList.add('show');
    clearTimeout(roundTimer);
    roundTimer = window.setTimeout(() => (roundEl.hidden = true), 3200);
  }
  async function pollRound() {
    try {
      const r = await fetch(`/live/score.json?t=${Date.now()}`, { cache: 'no-store' });
      if (r.ok) {
        const sc = (await r.json()) as Score;
        score = sc;
        renderTeamBar();
        const id = sc.round?.id ?? 0;
        if (lastRoundId >= 0 && id > lastRoundId && sc.round) showRound(sc.round);
        lastRoundId = id;
      }
    } catch {
      /* thử lại lần sau */
    }
  }
  window.setInterval(pollRound, 500);

  // ---- Thanh 2 phe trên đỉnh màn hình: mỗi người 1 icon, sáng = còn sống, mờ = đã chết ----
  const teamBar = document.createElement('div');
  teamBar.id = 'ov-teams';
  teamBar.hidden = true;
  document.body.appendChild(teamBar);
  const PERSON =
    '<svg viewBox="0 0 16 20" aria-hidden="true"><circle cx="8" cy="4.5" r="3.6"/><path d="M1.5 19.5v-4.2C1.5 11.6 4.4 9.5 8 9.5s6.5 2.1 6.5 5.8v4.2z"/></svg>';
  let teamBarKey = '';
  // Trạng thái tức thời theo tin server gửi cho client (usermsg.ts): TeamInfo (đội), ScoreAttrib (cờ
  // 1 = đã chết; gửi ngay khi chết / hồi sinh lúc sang hiệp). Số người chơi = slot + 1 trong bảng điểm.
  // Chưa có tin của ai thì dùng bảng điểm (đọc từ log server, chậm hơn).
  const live = new Map<number, { team?: Team | ''; dead?: boolean; t: number }>();
  let barQueued = false;
  const queueBar = () => {
    if (barQueued) return;
    barQueued = true;
    requestAnimationFrame(() => {
      barQueued = false;
      renderTeamBar();
    });
  };
  function hookLive(): boolean {
    const a = hookUserMsg('ScoreAttrib', (buf, size, mem) => {
      const r = reader(mem, buf, size);
      const idx = r.byte();
      const flags = r.byte();
      const e = live.get(idx) ?? { t: 0 };
      e.dead = (flags & 1) === 1;
      e.t = Date.now();
      live.set(idx, e);
      queueBar();
    });
    const b = hookUserMsg('TeamInfo', (buf, size, mem) => {
      const r = reader(mem, buf, size);
      const idx = r.byte();
      const name = r.string();
      const e = live.get(idx) ?? { t: 0 };
      e.team = name === 'CT' ? 'CT' : name === 'TERRORIST' ? 'T' : '';
      e.t = Date.now();
      live.set(idx, e);
      queueBar();
    });
    // Hồi sinh / sang hiệp mới: hiện lại HUD, nạp đầy đạn
    const c = hookUserMsg('ResetHUD', () => {
      onSpawn();
      refillOnSpawn();
    });
    return a && b && c;
  }
  const tryHookLive = (n = 0) => {
    if (!hookLive() && n < 10) window.setTimeout(() => tryHookLive(n + 1), 3000);
  };
  window.addEventListener('cs16-entered', () => tryHookLive(), { once: true });

  function renderTeamBar() {
    type Pip = { name: string; team: string; alive: boolean; bot?: boolean };
    const list: Pip[] = [];
    const seen = new Set<number>();
    for (const p of score?.players ?? []) {
      const e = p.slot !== undefined ? live.get(p.slot + 1) : undefined;
      if (p.slot !== undefined) seen.add(p.slot + 1);
      list.push({
        name: p.name,
        bot: p.bot,
        team: e?.team ?? p.team,
        alive: e?.dead !== undefined ? !e.dead : !!p.alive,
      });
    }
    // Người mới vào chưa có trong bảng điểm (bảng điểm cập nhật chậm): vẫn hiện theo tin server
    for (const [idx, e] of live) {
      if (!seen.has(idx) && e.team && Date.now() - e.t < 20_000) {
        list.push({ name: '', team: e.team, alive: e.dead === false });
      }
    }
    const ps = list;
    const side = (t: Team) => ps.filter((p) => p.team === t).sort((a, b) => Number(b.alive) - Number(a.alive));
    const ct = side('CT');
    const t = side('T');
    if (!entered || (!ct.length && !t.length)) {
      teamBar.hidden = true;
      return;
    }
    const pips = (list: typeof ps) =>
      list
        .map(
          (p) =>
            `<i class="${p.alive ? 'on' : 'dead'}" title="${esc(p.name)}${p.bot ? ' (bot)' : ''}${p.alive ? '' : ' · đã chết'}">${PERSON}</i>`
        )
        .join('');
    const html = `<div class="tb ct">
        <div class="tb-label"><span>zSafety</span><b>${score?.teams?.CT ?? 0}</b></div>
        <div class="tb-body"><div class="tb-pips">${pips(ct)}</div></div>
      </div>
      <div class="tb t">
        <div class="tb-body"><div class="tb-pips">${pips(t)}</div></div>
        <div class="tb-label"><b>${score?.teams?.T ?? 0}</b><span>Scambodia</span></div>
      </div>`;
    if (html !== teamBarKey) {
      teamBar.innerHTML = html;
      teamBarKey = html;
    }
    teamBar.hidden = false;
  }
  // Có kill trong game (console in ngay): làm mờ người bị hạ luôn, không chờ bảng điểm server.
  function markDead(name: string) {
    const p = score?.players.find((x) => x.name === name);
    if (p && p.alive) {
      p.alive = false;
      renderTeamBar();
    }
  }

  // ---- Dấu kill giữa màn hình + tắt bảng điểm cũ khi chết ----
  // Client CS in ra console mỗi lần có người chết:
  //   "*** A killed B with a headshot from ak47 ***" / "A killed B with ak47" / "A killed self with ..." / "A died"
  const hitEl = document.createElement('div');
  hitEl.id = 'ov-hit';
  hitEl.hidden = true;
  document.body.appendChild(hitEl);
  let hitTimer = 0;
  // Tên thật trong game (server có thể đổi, vd. tên trùng thành "Tên (1)"): hỏi engine bằng lệnh
  // `name`, engine in ra: "name" is "Tên". Hỏi lại mỗi lần vào game và định kỳ.
  let myName = playerName;
  const isMeName = (n: string) =>
    n === myName || n === playerName || /^(.*) \(\d+\)$/.exec(n)?.[1] === playerName;
  const askName = () => cmd('name');
  window.setInterval(askName, 10_000);
  window.setTimeout(askName, 3000);
  function showHit(headshot: boolean) {
    hitEl.className = headshot ? 'hs' : '';
    hitEl.hidden = false;
    hitEl.classList.remove('show');
    void hitEl.offsetWidth;
    hitEl.classList.add('show');
    clearTimeout(hitTimer);
    hitTimer = window.setTimeout(() => (hitEl.hidden = true), 450);
  }
  // Client CS luôn vẽ bảng điểm cũ khi máu = 0, suốt ~3 giây "camera tử thần" trước khi server chuyển
  // sang chế độ xem người khác (-showscores không tắt được, không có cvar). Ẩn HUD gốc trong lúc đó.
  let hudTimer = 0;
  // Thay vào đó hiện bảng điểm mới (bảng HTML của phím Tab) trong lúc đó.
  let dead = false;
  function onSpawn() {
    clearTimeout(hudTimer);
    if (dead) {
      dead = false;
      cmd('hud_draw 1');
    }
  }
  function onDied() {
    if (duckToggled) toggleDuck(false); // hồi sinh ở hiệp sau thì đứng
    // Client CS giữ bảng điểm cũ suốt lúc mình đang chết: ẩn HUD cho tới khi hồi sinh (tin ResetHUD,
    // xem onSpawn). Không hiện bảng điểm nào thay thế (giữ Tab để xem bảng điểm). Dự phòng: tối đa 3 phút.
    dead = true;
    cmd('hud_draw 0');
    clearTimeout(hudTimer);
    hudTimer = window.setTimeout(onSpawn, 180_000);
  }
  onEnginePrint((line) => {
    const raw = line.replace(/^\[\d\d:\d\d:\d\d\]\s?/, '').trim();
    const nm = /^"name" is "(.*?)"/.exec(raw);
    if (nm) {
      myName = nm[1];
      return;
    }
    const hs = /^\*\*\* (.+) killed (.+) with a headshot from .+ \*\*\*$/.exec(raw);
    const k = hs ?? /^(.+?) killed (.+?) with .+$/.exec(raw);
    if (k) {
      const [, killer, victim] = k;
      markDead(victim === 'self' ? killer : victim);
      deathSound(victim === 'self' ? killer : victim, killer, !!hs);
      if (victim !== 'self' && isMeName(killer) && !isMeName(victim)) showHit(!!hs);
      if (isMeName(victim) || (victim === 'self' && isMeName(killer))) onDied();
      return;
    }
    const died = /^(.+) died$/.exec(raw);
    if (died) {
      markDead(died[1]);
      deathSound(died[1], '', false);
    }
    if (died && isMeName(died[1])) onDied();
  });

  // ---- Giọng radio theo nhân vật (radio.ts) ----
  // Bọc tin SendAudio khi đã vào game (client đăng ký tin lúc kết nối). Người gửi = slot + 1.
  const radioModel = (ent: number) => score?.players.find((p) => p.slot === ent - 1)?.model;
  const tryHookRadio = (n = 0) => {
    if (!hookRadio(radioModel) && n < 10) window.setTimeout(() => tryHookRadio(n + 1), 3000);
  };
  window.addEventListener('cs16-entered', () => tryHookRadio(), { once: true });

  // Tiếng chết theo nhân vật (radio.ts). To nhỏ theo khoảng cách: mình giết / bị giết thì to nhất;
  // đồng đội (vị trí từ tin Radar, cả bot) nhỏ dần, xa 1500 đơn vị thì không nghe;
  // phe địch không biết vị trí: nghe nhỏ.
  function deathSound(victim: string, killer: string, headshot: boolean) {
    const model = score?.players.find((p) => p.name === victim)?.model;
    let volume = 0.3;
    if (isMeName(victim) || isMeName(killer)) volume = 1;
    else {
      const d = minimap.distanceTo(victim);
      if (d !== null) volume = Math.max(0, 1 - d / 1500);
    }
    playDeath(model, headshot, volume);
  }

  // ---- HUD kiểu CS2 (hud.ts) ----
  const hud = installHud({
    visible: () => {
      const me = score?.players.find((p) => isMeName(p.name));
      const t = me?.team === 'T' || me?.team === 'CT' ? me.team : myTeam;
      return entered && (t === 'T' || t === 'CT');
    },
  });
  const tryHookHud = (n = 0) => {
    if (!hud.hook() && n < 10) window.setTimeout(() => tryHookHud(n + 1), 3000);
  };
  window.addEventListener('cs16-entered', () => tryHookHud(), { once: true });

  // ---- Minimap (minimap.ts) ----
  const minimap = installMinimap(engine, () => {
    const me = score?.players.find((p) => isMeName(p.name));
    return {
      map: score?.map || roomData?.map || '',
      team: me?.team === 'T' || me?.team === 'CT' ? me.team : myTeam,
      meEnt: me?.slot !== undefined ? me.slot + 1 : undefined,
      // Đồng đội: số người chơi (= slot + 1), tên, còn sống (theo tin server nếu có, không thì bảng điểm)
      mates: (score?.players ?? [])
        .filter((p) => p.slot !== undefined && !isMeName(p.name))
        .map((p) => {
          const e = live.get(p.slot! + 1);
          return {
            ent: p.slot! + 1,
            name: p.name,
            team: e?.team ?? p.team,
            alive: e?.dead !== undefined ? !e.dead : p.alive !== false,
          };
        })
        .filter((p) => p.team === (me?.team === 'T' || me?.team === 'CT' ? me.team : myTeam)),
    };
  });
  // Bọc tin Radar (đồng đội trên minimap) khi đã vào game, thử lại vài lần.
  const tryHookMap = (n = 0) => {
    if (!minimap.hook() && n < 10) window.setTimeout(() => tryHookMap(n + 1), 3000);
  };
  window.addEventListener('cs16-entered', () => tryHookMap(), { once: true });

  return { openTeam, openBuy, showBoard, waitForEnter, openSettings };
}
