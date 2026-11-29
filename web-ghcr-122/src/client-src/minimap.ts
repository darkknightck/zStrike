// Minimap tròn góc trái trên, thay radar chấm tròn của game. Giống radar CS: mình ở giữa, hướng nhìn
// luôn chỉ lên trên, map xoay theo; nhưng có ảnh map nên biết mình đang ở đâu.
// - Ảnh map: /maps/<map>.png (ảnh overview của game, 512x384, sảnh tạo sẵn trong lobby/maps).
// - Thông số ảnh: overviews/<map>.txt trong gói game (ZOOM, ORIGIN, ROTATED).
// - Vị trí + hướng nhìn của mình: lệnh `viewpos` của engine ("org ( x y z )", "ang ( p yaw r )"),
//   hỏi 20 lần/giây, vẽ nội suy giữa 2 lần đo cho mượt.
// - Đồng đội (cả bot), giống radar gốc:
//   + ở gần (trong tầm của client): đọc vị trí nhân vật thẳng từ bộ nhớ engine mỗi khung hình (mảng
//     cl_entity_t, tìm 1 lần bằng cách dò vị trí của chính mình, xem locateEntities);
//   + ở xa: tin "Radar" server gửi (khoảng 1 lần/giây, chỉ cho đồng đội ngoài tầm), bọc bằng
//     usermsg.ts, vẽ trượt dần giữa 2 tin.
// - Bom rơi / đã đặt: tin "BombDrop" / "BombPickup".
// - Khu đặt bom A / B: đọc từ file map (maps/<map>.bsp, thực thể func_bomb_target / info_bomb_target),
//   xem bombSites.
// Đổi toạ độ (ảnh overview 1024x768, mỗi điểm ảnh = 8/ZOOM đơn vị trong game, tâm ảnh = ORIGIN):
//   ROTATED 0: ngang = -y, dọc = -x.   ROTATED 1: ngang = +x, dọc = -y.
import type { Xash3DWebRTC } from './webrtc';
import { onEnginePrint } from './engine';
import { hookUserMsg, reader } from './usermsg';
import { heapU8 } from './wasmmem';

type Overview = { zoom: number; ox: number; oy: number; rotated: boolean };
type Info = {
  map: string;
  team: string | null;
  /** Số người chơi của mình (= slot + 1 trong bảng điểm). */
  meEnt?: number;
  /** Đồng đội: số người chơi, tên, còn sống. */
  mates: { ent: number; name: string; alive: boolean }[];
};
type Sample = { x: number; y: number; t: number };

const SIZE = 210; // đường kính minimap (px)
const R = SIZE / 2;
const VIEW = 1.2; // phóng to ảnh overview (ảnh 512 px)
const STALE_MS = 3000; // quá 3 giây không có tin Radar của người đó: ẩn chấm
const POLL_MS = 50; // hỏi vị trí của mình 20 lần/giây

export function installMinimap(engine: Xash3DWebRTC, info: () => Info) {
  const el = document.createElement('div');
  el.id = 'ov-minimap';
  el.hidden = true;
  el.innerHTML = `<div class="mm-map"><img alt=""></div><div class="mm-sites"></div><div class="mm-mates"></div><i class="mm-bomb" hidden></i>
    <b class="mm-north">N</b>
    <svg class="mm-me" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 2 L16 17 L10 13 L4 17 Z"/></svg>`;
  document.body.appendChild(el);
  const mapEl = el.querySelector<HTMLDivElement>('.mm-map')!;
  const img = el.querySelector('img')!;
  const matesEl = el.querySelector<HTMLDivElement>('.mm-mates')!;
  const bombEl = el.querySelector<HTMLElement>('.mm-bomb')!;
  const northEl = el.querySelector<HTMLElement>('.mm-north')!;
  const sitesEl = el.querySelector<HTMLDivElement>('.mm-sites')!;
  let sites: { label: string; x: number; y: number; el: HTMLElement }[] = [];

  let map = '';
  let ov: Overview | null = null;
  // 2 lần đo gần nhất của mình (vẽ nội suy giữa chúng)
  let prev: (Sample & { yaw: number }) | null = null;
  let cur: (Sample & { yaw: number }) | null = null;
  let pendingOrg: { x: number; y: number } | null = null;
  // Tin Radar gần nhất của từng đồng đội (đồng đội ở xa)
  const radar = new Map<number, { a: Sample; b: Sample }>();
  const dots = new Map<number, HTMLElement>();
  // Mảng nhân vật trong bộ nhớ engine: vị trí người số j = float32 tại base + j*stride (x, y, z)
  let ents: { base: number; stride: number } | null = null;
  let locateTries = 0;
  let locateAt = 0;
  let bomb: { x: number; y: number; planted: boolean } | null = null;

  /**
   * Khu đặt bom của map: tâm các khối func_bomb_target (gộp các khối gần nhau) hoặc info_bomb_target.
   * Tên A / B: theo tên đích của thực thể (tgt_a, a_crates, targetb...); không có thì theo thứ tự trong
   * file, riêng 2 khu chồng tầng (de_nuke) thì khu ở trên là A.
   */
  function bombSites(name: string): { label: string; x: number; y: number }[] {
    let b: Uint8Array;
    try {
      b = engine.em!.FS.readFile(`/rodir/cstrike/maps/${name}.bsp`) as Uint8Array;
    } catch {
      return [];
    }
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const lump = (i: number) => [dv.getInt32(4 + 8 * i, true), dv.getInt32(8 + 8 * i, true)];
    const [eo, el] = lump(0);
    const [mo] = lump(14);
    const text = new TextDecoder('latin1').decode(b.subarray(eo, eo + el));
    const found: { x: number; y: number; z: number; tag: string }[] = [];
    for (const block of text.match(/\{[^}]*\}/g) ?? []) {
      const kv: Record<string, string> = {};
      for (const m of block.matchAll(/"([^"]*)"\s+"([^"]*)"/g)) kv[m[1]] = m[2];
      const tag = `${kv.target ?? ''} ${kv.targetname ?? ''}`.toLowerCase();
      if (kv.classname === 'func_bomb_target' && kv.model?.startsWith('*')) {
        const o = mo + 64 * Number(kv.model.slice(1));
        const f = (k: number) => dv.getFloat32(o + 4 * k, true);
        found.push({ x: (f(0) + f(3)) / 2, y: (f(1) + f(4)) / 2, z: (f(2) + f(5)) / 2, tag });
      } else if (kv.classname === 'info_bomb_target' && kv.origin) {
        const [x, y, z] = kv.origin.split(/\s+/).map(Number);
        found.push({ x, y, z, tag });
      }
    }
    // Gộp các khối gần nhau (1 khu có thể gồm nhiều khối)
    const groups: { x: number; y: number; z: number; n: number; tag: string }[] = [];
    for (const f of found) {
      const g = groups.find((g) => Math.hypot(g.x / g.n - f.x, g.y / g.n - f.y) < 700 && Math.abs(g.z / g.n - f.z) < 200);
      if (g) {
        g.x += f.x;
        g.y += f.y;
        g.z += f.z;
        g.n++;
        g.tag += ` ${f.tag}`;
      } else groups.push({ ...f, n: 1 });
    }
    const list = groups.map((g) => ({ x: g.x / g.n, y: g.y / g.n, z: g.z / g.n, tag: g.tag }));
    const letter = (tag: string) => /(^|[^a-z])a($|[^a-z])|targeta|_a\b/.test(tag) ? 'A' : /(^|[^a-z])b($|[^a-z])|targetb|_b\b/.test(tag) ? 'B' : '';
    let labels = list.map((g) => letter(g.tag));
    if (list.length === 2 && (!labels[0] || !labels[1] || labels[0] === labels[1])) {
      const stacked = Math.hypot(list[0].x - list[1].x, list[0].y - list[1].y) < 400;
      labels = stacked ? (list[0].z >= list[1].z ? ['A', 'B'] : ['B', 'A']) : ['A', 'B'];
    }
    return list.map((g, i) => ({ label: labels[i] || String.fromCharCode(65 + i), x: g.x, y: g.y }));
  }

  function readOverview(name: string): Overview | null {
    try {
      const txt = new TextDecoder().decode(engine.em!.FS.readFile(`/rodir/cstrike/overviews/${name}.txt`) as Uint8Array);
      const zoom = Number(/ZOOM\s+([-\d.]+)/i.exec(txt)?.[1]);
      const o = /ORIGIN\s+([-\d.]+)\s+([-\d.]+)/i.exec(txt);
      const rotated = /ROTATED\s+1/i.test(txt);
      if (!zoom || !o) return null;
      return { zoom, ox: Number(o[1]), oy: Number(o[2]), rotated };
    } catch {
      return null; // map không có overview (cs_mansion)
    }
  }

  // Toạ độ trong game -> điểm ảnh trên ảnh 512x384 đã phóng VIEW lần.
  function toImg(x: number, y: number) {
    const k = (ov!.zoom / 8) * 0.5 * VIEW;
    const cx = 256 * VIEW;
    const cy = 192 * VIEW;
    return ov!.rotated
      ? { px: cx + (x - ov!.ox) * k, py: cy - (y - ov!.oy) * k }
      : { px: cx - (y - ov!.oy) * k, py: cy - (x - ov!.ox) * k };
  }
  // Góc (độ, theo chiều kim đồng hồ) của hướng nhìn trên ảnh overview chưa xoay.
  const viewDeg = (yaw: number) => (ov!.rotated ? 90 - yaw : -yaw);
  const lerp = (a: number, b: number, f: number) => a + (b - a) * f;
  const lerpAngle = (a: number, b: number, f: number) => a + (((((b - a) % 360) + 540) % 360) - 180) * f;

  // Vị trí + hướng của mình lúc này (nội suy giữa 2 lần đo, trễ 1 nhịp đo cho mượt)
  function mePose(now: number) {
    if (!cur) return null;
    if (!prev) return cur;
    const span = Math.max(1, cur.t - prev.t);
    const f = Math.min(1, (now - cur.t) / span);
    return { x: lerp(prev.x, cur.x, f), y: lerp(prev.y, cur.y, f), yaw: lerpAngle(prev.yaw, cur.yaw, f) };
  }

  const f32 = () => new Float32Array(heapU8().buffer);
  const i32 = () => new Int32Array(heapU8().buffer);

  /**
   * Tìm mảng cl_entity_t của engine: { int index; int player; ... vec3 origin ... }, mỗi phần tử cùng cỡ.
   * Dò vị trí (x, y) của mình trong bộ nhớ, rồi tìm phía trước nó số `index` = số người chơi của mình,
   * phần tử trước / sau có index = mình - 1 / mình + 1 (cùng khoảng cách = cỡ phần tử).
   */
  function locateEntities(meEnt: number, x: number, y: number): { base: number; stride: number } | null {
    let F: Float32Array;
    let I: Int32Array;
    try {
      F = f32();
      I = i32();
    } catch {
      return null;
    }
    // Toạ độ của mình có ở nhiều trường trong cùng phần tử (baseline lúc hồi sinh, lịch sử, ...): lấy
    // trường khớp nằm sau cùng trong phần tử, là `origin` (vị trí vẽ hiện tại).
    const n = F.length;
    let best: { head: number; k: number; stride: number } | null = null;
    for (let k = 0; k < n - 2; k++) {
      if (Math.abs(F[k] - x) > 0.05 || Math.abs(F[k + 1] - y) > 0.05) continue;
      if (best && k - best.head < best.stride) {
        best.k = k; // cùng phần tử, nằm sau: ưu tiên
        continue;
      }
      if (best) break; // đã qua phần tử của mình
      // Tìm đầu phần tử (int index == meEnt, int player == 1) phía trước
      for (let off = 2; off < 1200 && off <= k && !best; off++) {
        const head = k - off;
        if (I[head] !== meEnt || I[head + 1] !== 1) continue;
        for (let stride = 500; stride < 1500; stride++) {
          const okNext = I[head + stride] === meEnt + 1;
          const okPrev = meEnt === 1 || I[head - stride] === meEnt - 1;
          if (okNext && okPrev && I[head - meEnt * stride] === 0) {
            best = { head, k, stride };
            break;
          }
        }
      }
    }
    if (best) return { base: best.k - meEnt * best.stride, stride: best.stride };
    return null;
  }

  /** Vị trí đồng đội số `ent`: tin Radar còn mới (đồng đội ở xa) hoặc đọc từ bộ nhớ (ở gần). */
  function matePos(ent: number, wall: number, me: { x: number; y: number }) {
    const r = radar.get(ent);
    if (r && wall - r.b.t < 1600) {
      const span = Math.max(200, r.b.t - r.a.t);
      const f = Math.min(1, (wall - r.b.t) / span);
      return { x: lerp(r.a.x, r.b.x, f), y: lerp(r.a.y, r.b.y, f) };
    }
    if (ents) {
      try {
        const F = f32();
        const k = ents.base + ent * ents.stride;
        const x = F[k];
        const y = F[k + 1];
        // Bỏ qua giá trị lạ (chưa có dữ liệu): 0,0 hoặc quá xa
        if (Number.isFinite(x) && Number.isFinite(y) && (x || y) && Math.hypot(x - me.x, y - me.y) < 8192) return { x, y };
      } catch {
        /* bộ nhớ đổi: dò lại */
        ents = null;
      }
    }
    if (r && wall - r.b.t < STALE_MS) return { x: r.b.x, y: r.b.y };
    return null;
  }

  let raf = 0;
  function frame() {
    raf = 0;
    const i = info();
    if (i.map !== map) {
      map = i.map;
      ov = map ? readOverview(map) : null;
      if (ov) img.src = `/maps/${map}.png`;
      sitesEl.innerHTML = '';
      sites = (ov ? bombSites(map) : []).map((s) => {
        const e = document.createElement('b');
        e.textContent = s.label;
        sitesEl.appendChild(e);
        return { ...s, el: e };
      });
      dots.forEach((d) => d.remove());
      dots.clear();
      radar.clear();
      bomb = null;
      ents = null;
      locateTries = 0;
    }
    const now = performance.now();
    const me = mePose(now);
    const show = !!ov && !!me && (i.team === 'T' || i.team === 'CT');
    el.hidden = !show;
    if (!show) return;
    el.classList.toggle('t', i.team === 'T');

    const m0 = toImg(me!.x, me!.y);
    const rot = -viewDeg(me!.yaw); // xoay map để hướng nhìn chỉ lên trên
    mapEl.style.width = `${512 * VIEW}px`;
    mapEl.style.height = `${384 * VIEW}px`;
    mapEl.style.transform = `translate(${R}px, ${R}px) rotate(${rot}deg) translate(${-m0.px}px, ${-m0.py}px)`;
    const rad = (rot * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    // Đặt 1 điểm (toạ độ game) lên minimap đã xoay; ngoài vòng tròn thì dính vào mép
    const place = (dot: HTMLElement, x: number, y: number) => {
      const p = toImg(x, y);
      const dx = p.px - m0.px;
      const dy = p.py - m0.py;
      let fx = dx * cos - dy * sin;
      let fy = dx * sin + dy * cos;
      const d = Math.hypot(fx, fy);
      const max = R - 7;
      const edge = d > max;
      if (edge) {
        fx = (fx / d) * max;
        fy = (fy / d) * max;
      }
      dot.style.transform = `translate(${R + fx}px, ${R + fy}px)`;
      dot.classList.toggle('edge', edge);
    };
    // Hướng bắc của map (toạ độ game +y) trên mép vòng tròn
    {
      const n = toImg(0, 1e6);
      const o = toImg(0, 0);
      const a = Math.atan2(n.py - o.py, n.px - o.px) + rad;
      northEl.style.transform = `translate(${R + Math.cos(a) * (R - 11)}px, ${R + Math.sin(a) * (R - 11)}px)`;
    }
    // Dò mảng nhân vật (1 lần, khi đã biết số người chơi của mình và đang đứng yên tương đối)
    if (!ents && i.meEnt && cur && locateTries < 20 && now - locateAt > 1500) {
      locateAt = now;
      locateTries++;
      ents = locateEntities(i.meEnt, cur.x, cur.y);
      if (ents) console.log(`minimap: mảng nhân vật tại ${ents.base}, mỗi người ${ents.stride * 4} byte`);
    }
    for (const st of sites) place(st.el, st.x, st.y);
    const wall = Date.now();
    const want = new Set<number>();
    for (const m of i.mates) {
      if (!m.alive) continue;
      const pos = matePos(m.ent, wall, me!);
      if (!pos) continue;
      want.add(m.ent);
      let dot = dots.get(m.ent);
      if (!dot) {
        dot = document.createElement('i');
        matesEl.appendChild(dot);
        dots.set(m.ent, dot);
      }
      dot.title = m.name;
      place(dot, pos.x, pos.y);
    }
    for (const [ent, dot] of dots) dot.hidden = !want.has(ent);
    bombEl.hidden = !bomb;
    if (bomb) {
      place(bombEl, bomb.x, bomb.y);
      bombEl.classList.toggle('planted', bomb.planted);
    }
    raf = requestAnimationFrame(frame);
  }
  const kick = () => {
    if (!raf) raf = requestAnimationFrame(frame);
  };

  onEnginePrint((line) => {
    const org = /\] org \( (\S+) (\S+) \S+ \)/.exec(line);
    if (org) {
      pendingOrg = { x: Number(org[1]), y: Number(org[2]) };
      return;
    }
    const ang = /\] ang \( \S+ (\S+) \S+ \)/.exec(line);
    if (ang && pendingOrg) {
      prev = cur;
      cur = { ...pendingOrg, yaw: Number(ang[1]), t: performance.now() };
      pendingOrg = null;
      kick();
    }
  });

  window.setInterval(() => {
    if (engine.running && !document.hidden) engine.Cmd_ExecuteString('viewpos');
  }, POLL_MS);

  /** Bọc tin Radar / BombDrop / BombPickup. Gọi khi đã vào game; trả true nếu bọc được Radar. */
  function hook(): boolean {
    const ok = hookUserMsg('Radar', (buf, size, mem) => {
      const r = reader(mem, buf, size);
      const ent = r.byte();
      const x = r.coord();
      const y = r.coord();
      const now = Date.now();
      const m = radar.get(ent);
      if (!m || now - m.b.t > STALE_MS) {
        radar.set(ent, { a: { x, y, t: now - 1000 }, b: { x, y, t: now } });
      } else {
        // trượt tiếp từ chỗ đang vẽ tới vị trí mới
        const span = Math.max(200, m.b.t - m.a.t);
        const f = Math.min(1, (now - m.b.t) / span);
        m.a = { x: lerp(m.a.x, m.b.x, f), y: lerp(m.a.y, m.b.y, f), t: m.b.t };
        m.b = { x, y, t: now };
      }
      return false; // vẫn chuyển cho client (radar gốc đang ẩn)
    });
    hookUserMsg('BombDrop', (buf, size, mem) => {
      const r = reader(mem, buf, size);
      const x = r.coord();
      const y = r.coord();
      r.coord();
      bomb = { x, y, planted: r.byte() === 1 };
      return false;
    });
    hookUserMsg('BombPickup', () => {
      bomb = null;
      return false;
    });
    return ok;
  }

  /** Khoảng cách từ mình tới đồng đội tên `name`, null nếu không biết. */
  function distanceTo(name: string): number | null {
    if (!cur) return null;
    const m = info().mates.find((x) => x.name === name);
    const p = m && matePos(m.ent, Date.now(), cur);
    return p ? Math.hypot(p.x - cur.x, p.y - cur.y) : null;
  }

  return { render: kick, distanceTo, hook };
}
