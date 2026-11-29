// HUD kiểu CS2: máu, giáp (trái dưới), súng + đạn (phải dưới), tiền (dưới minimap), thời gian hiệp
// (trên cùng, giữa 2 đội). Số liệu lấy từ tin server gửi cho client (usermsg.ts): Health, Battery,
// ArmorType, Money, CurWeapon, AmmoX, RoundTime, BombDrop.
// HUD gốc của game: trước khi engine chạy, sửa sprites/hud.txt và sprites/weapon_*.txt cho các ảnh số,
// chữ thập máu, khiên giáp, $, đồng hồ, ký hiệu đạn có kích thước 0 (prepareHud), nên HUD gốc không
// vẽ các phần đó nữa. Tâm ngắm, kill feed, chat, menu đổi súng, biểu tượng C4 / vùng mua vẫn giữ.
import { hookUserMsg, reader } from './usermsg';

type FS = {
  readFile(path: string): Uint8Array;
  writeFile(path: string, data: string | Uint8Array): void;
  readdir(path: string): string[];
};

const HIDE = new Set(
  'number_0 number_1 number_2 number_3 number_4 number_5 number_6 number_7 number_8 number_9 divider cross dollar minus plus stopwatch suit_full suit_empty suithelmet_full suithelmet_empty'.split(
    ' '
  )
);

/** Ẩn các phần HUD gốc sẽ vẽ lại bằng HTML. Gọi sau khi giải nén gói game, trước engine.main(). */
export function prepareHud(fs: FS) {
  const zero = (text: string, names: (n: string) => boolean) =>
    text.replace(/^(\s*)(\S+)(\s+\d+\s+\S+\s+\d+\s+\d+\s+)\d+(\s+)\d+/gm, (m, a, name, mid, sp) =>
      names(name) ? `${a}${name}${mid}0${sp}0` : m
    );
  try {
    const path = '/rodir/cstrike/sprites/hud.txt';
    fs.writeFile(path, zero(new TextDecoder().decode(fs.readFile(path)), (n) => HIDE.has(n)));
    // Ký hiệu loại đạn cạnh số đạn: dòng "ammo" / "ammo2" trong sprites/weapon_<súng>.txt
    for (const f of fs.readdir('/rodir/cstrike/sprites')) {
      if (!/^weapon_\w+\.txt$/i.test(f)) continue;
      const p = `/rodir/cstrike/sprites/${f}`;
      fs.writeFile(p, zero(new TextDecoder().decode(fs.readFile(p)), (n) => n === 'ammo' || n === 'ammo2'));
    }
  } catch (e) {
    console.warn('hud: không sửa được hud.txt, giữ HUD gốc', e);
  }
}

// Số súng trong CS 1.6 -> tên, loại đạn (số AmmoX)
const WEAPONS: Record<number, [string, number]> = {
  1: ['P228', 9], 3: ['Scout', 2], 4: ['Lựu đạn nổ', 12], 5: ['XM1014', 5], 6: ['C4', 14], 7: ['MAC-10', 6],
  8: ['AUG', 4], 9: ['Lựu đạn khói', 13], 10: ['Dual Elites', 10], 11: ['Five-SeveN', 7], 12: ['UMP45', 6],
  13: ['SG550', 4], 14: ['Galil', 4], 15: ['FAMAS', 4], 16: ['USP', 6], 17: ['Glock-18', 10], 18: ['AWP', 1],
  19: ['MP5', 10], 20: ['M249', 3], 21: ['M3', 5], 22: ['M4A1', 4], 23: ['TMP', 10], 24: ['G3SG1', 2],
  25: ['Lựu đạn choáng', 11], 26: ['Desert Eagle', 8], 27: ['SG552', 4], 28: ['AK-47', 2], 29: ['Dao', -1],
  30: ['P90', 7],
};

const ICON = {
  hp: '<svg viewBox="0 0 24 24"><path d="M9 2h6v7h7v6h-7v7H9v-7H2V9h7z"/></svg>',
  ar: '<svg viewBox="0 0 24 24"><path d="M12 2 3 5.5v6.2c0 5.2 3.8 9.4 9 10.3 5.2-.9 9-5.1 9-10.3V5.5z"/></svg>',
  arh: '<svg viewBox="0 0 24 24"><path d="M12 2 3 5.5v6.2c0 5.2 3.8 9.4 9 10.3 5.2-.9 9-5.1 9-10.3V5.5zM8 10a4 4 0 0 1 8 0v1H8z" fill-rule="evenodd"/></svg>',
  bomb: '<svg viewBox="0 0 24 24"><circle cx="10" cy="14" r="7"/><path d="M14 6.5 17 3.5l3 3-3 3z"/></svg>',
};

export function installHud(opts: { visible: () => boolean }) {
  const root = document.createElement('div');
  root.id = 'hud';
  root.hidden = true;
  root.innerHTML = `
    <div class="hud-left">
      <div class="hud-stat hp">${ICON.hp}<b id="hud-hp">100</b></div>
      <div class="hud-stat ar">${ICON.ar}<b id="hud-ar">0</b></div>
      <div class="hud-hpbar"><i id="hud-hpfill"></i></div>
    </div>
    <div class="hud-money" id="hud-money"><span>$</span><b id="hud-cash">0</b><em id="hud-delta"></em></div>
    <div class="hud-right" id="hud-right">
      <div class="hud-wpn" id="hud-wpn"></div>
      <div class="hud-ammo"><b id="hud-clip">0</b><span id="hud-reserve">/ 0</span></div>
    </div>`;
  document.body.appendChild(root);
  const time = document.createElement('div');
  time.id = 'hud-time';
  time.hidden = true;
  document.body.appendChild(time);
  const $ = (id: string) => document.getElementById(id)!;

  let hp = 100;
  let armor = 0;
  let helmet = false;
  let money = 0;
  let weapon = 0;
  let clip = -1;
  const ammo = new Map<number, number>();
  let roundEnd = 0; // performance.now() lúc hết giờ
  let bombPlanted = false;
  let moneyTimer = 0;

  function draw() {
    $('hud-hp').textContent = String(hp);
    $('hud-ar').textContent = String(armor);
    root.querySelector('.hud-stat.ar svg')!.outerHTML = helmet ? ICON.arh : ICON.ar;
    root.querySelector('.hud-stat.hp')!.classList.toggle('low', hp <= 25);
    root.querySelector('.hud-stat.ar')!.classList.toggle('none', armor <= 0);
    ($('hud-hpfill') as HTMLElement).style.width = `${Math.max(0, Math.min(100, hp))}%`;
    $('hud-hpfill').classList.toggle('low', hp <= 25);
    $('hud-cash').textContent = money.toLocaleString('en-US');
    const w = WEAPONS[weapon];
    $('hud-right').hidden = !w;
    if (w) {
      $('hud-wpn').textContent = w[0];
      const melee = clip < 0 || w[1] < 0;
      $('hud-clip').textContent = melee ? '' : String(clip);
      const reserve = w[1] > 0 ? (ammo.get(w[1]) ?? 0) : 0;
      $('hud-reserve').textContent = melee ? '' : w[1] >= 11 && w[1] <= 14 ? '' : `/ ${reserve}`;
      $('hud-clip').classList.toggle('low', !melee && clip <= 5 && w[1] < 11);
    }
  }

  // Đồng hồ: đếm ngược tại chỗ từ RoundTime; bom đã đặt thì hiện biểu tượng bom nhấp nháy
  function tick() {
    const show = opts.visible();
    root.hidden = !show || hp <= 0;
    time.hidden = !show || !roundEnd;
    if (!time.hidden) {
      if (bombPlanted) {
        time.className = 'bomb';
        time.innerHTML = `${ICON.bomb}<span>BOM</span>`;
      } else {
        const left = Math.max(0, Math.ceil((roundEnd - performance.now()) / 1000));
        time.className = left <= 10 ? 'low' : '';
        time.textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
      }
    }
  }
  window.setInterval(tick, 250);

  function hook(): boolean {
    const ok = [
      hookUserMsg('Health', (b, s, m) => {
        hp = reader(m, b, s).byte();
        draw();
      }),
      hookUserMsg('Battery', (b, s, m) => {
        armor = reader(m, b, s).short();
        draw();
      }),
      hookUserMsg('ArmorType', (b, s, m) => {
        helmet = reader(m, b, s).byte() === 1;
        draw();
      }),
      hookUserMsg('Money', (b, s, m) => {
        const next = reader(m, b, s).long();
        const d = next - money;
        if (money && d) {
          const el = $('hud-delta');
          el.textContent = `${d > 0 ? '+' : '−'}$${Math.abs(d).toLocaleString('en-US')}`;
          el.className = d > 0 ? 'up' : 'down';
          clearTimeout(moneyTimer);
          moneyTimer = window.setTimeout(() => (el.className = ''), 1800);
        }
        money = next;
        draw();
      }),
      hookUserMsg('CurWeapon', (b, s, m) => {
        const r = reader(m, b, s);
        const state = r.byte();
        const id = r.byte();
        const c = r.byte();
        if (state) {
          weapon = id;
          clip = c === 255 ? -1 : c;
          draw();
        }
      }),
      hookUserMsg('AmmoX', (b, s, m) => {
        const r = reader(m, b, s);
        const id = r.byte();
        ammo.set(id, r.byte());
        draw();
      }),
      hookUserMsg('RoundTime', (b, s, m) => {
        roundEnd = performance.now() + reader(m, b, s).short() * 1000;
        bombPlanted = false;
        tick();
      }),
      hookUserMsg('BombDrop', (b, s, m) => {
        const r = reader(m, b, s);
        r.coord();
        r.coord();
        r.coord();
        if (r.byte() === 1) bombPlanted = true;
        tick();
      }),
    ];
    return ok.every(Boolean);
  }

  return { hook };
}
