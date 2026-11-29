// Bọc hàm nhận "user message" (tin của game gửi cho client: SendAudio, Radar, BombDrop…).
//
// Engine giữ danh sách tin: { char tên[32]; int số; int cỡ; con trỏ hàm } (con trỏ hàm C = 1 ô trong
// bảng hàm wasm). Tìm ô của tin theo tên rồi thay bằng hàm của mình (gói trong 1 module wasm nhỏ vì
// bảng chỉ nhận hàm wasm). Hàm của mình đọc nội dung tin, trả true nếu muốn chặn (client không nhận).
import { funcTable, heapU8 } from './wasmmem';

export type MsgHandler = (buf: number, size: number, mem: Uint8Array) => boolean | void;

// Module wasm: hàm (i32, i32, i32) -> i32 gọi sang hàm JS "e.f".
const WRAP = new Uint8Array([
  0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
  0x01, 0x08, 0x01, 0x60, 0x03, 0x7f, 0x7f, 0x7f, 0x01, 0x7f, // type (i32 i32 i32) -> i32
  0x02, 0x07, 0x01, 0x01, 0x65, 0x01, 0x66, 0x00, 0x00, // import "e" "f"
  0x03, 0x02, 0x01, 0x00, // 1 hàm
  0x07, 0x05, 0x01, 0x01, 0x66, 0x00, 0x01, // export "f" = hàm 1
  0x0a, 0x0c, 0x01, 0x0a, 0x00, 0x20, 0x00, 0x20, 0x01, 0x20, 0x02, 0x10, 0x00, 0x0b, // gọi import
]);

const hooked = new Set<string>();

/** Bọc tin `name`. Gọi khi đã vào game (client đã đăng ký tin). Trả true nếu đã bọc (hoặc đã bọc trước đó). */
export function hookUserMsg(name: string, handler: MsgHandler): boolean {
  if (hooked.has(name)) return true;
  const table = funcTable();
  if (!table) return false;
  let u8: Uint8Array;
  try {
    u8 = heapU8();
  } catch {
    return false;
  }
  const dv = new DataView(u8.buffer);
  const needle = new TextEncoder().encode(`${name}\0`);
  let slot = -1;
  for (let i = u8.indexOf(needle[0]); i >= 0 && slot < 0; i = u8.indexOf(needle[0], i + 1)) {
    if (i % 4 !== 0 || i + 44 > u8.length) continue;
    let ok = true;
    for (let j = 1; j < needle.length; j++) {
      if (u8[i + j] !== needle[j]) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    const idx = dv.getInt32(i + 40, true);
    if (idx <= 0 || idx >= table.length) continue;
    const fn = table.get(idx) as { length?: number } | null;
    if (typeof fn === 'function' && fn.length === 3) slot = idx;
  }
  if (slot < 0) return false;
  const orig = table.get(slot) as (n: number, s: number, b: number) => number;
  const wrapped = (namePtr: number, size: number, buf: number) => {
    try {
      if (handler(buf, size, heapU8())) return 1;
    } catch {
      /* lỗi đọc tin: để client xử lý như cũ */
    }
    return orig(namePtr, size, buf);
  };
  const inst = new WebAssembly.Instance(new WebAssembly.Module(WRAP), { e: { f: wrapped } });
  table.set(slot, inst.exports.f as never);
  hooked.add(name);
  console.log(`usermsg: đã bọc ${name} (ô ${slot})`);
  return true;
}

/** Đọc tin: byte, short, coord (short / 8), chuỗi. */
export function reader(mem: Uint8Array, buf: number, size: number) {
  let p = buf;
  const end = buf + size;
  const dv = new DataView(mem.buffer);
  return {
    byte: () => (p < end ? mem[p++] : 0),
    short: () => {
      const v = p + 2 <= end ? dv.getInt16(p, true) : 0;
      p += 2;
      return v;
    },
    long: () => {
      const v = p + 4 <= end ? dv.getInt32(p, true) : 0;
      p += 4;
      return v;
    },
    coord: () => {
      const v = p + 2 <= end ? dv.getInt16(p, true) / 8 : 0;
      p += 2;
      return v;
    },
    string: () => {
      const s = p;
      while (p < end && mem[p]) p++;
      const out = new TextDecoder().decode(mem.subarray(s, p));
      p++;
      return out;
    },
  };
}
