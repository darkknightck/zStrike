import { heapU8 } from './wasmmem';

// Mã định danh riêng cho từng trình duyệt.
//
// Engine tạo mã người chơi (server hiện "ID_<md5>") từ phần cứng: CPU, card mạng, ổ đĩa
// (engine/client/identification.c). Trong trình duyệt không đọc được gì nên mã thô = 0 và mọi người
// chơi web đều có cùng mã ID_7dea362b3fac8e00956a4952a3d4f474 (= md5 của 8 byte 0). Engine cũng không
// nhận mã đặt qua file (đối chiếu với phần cứng). Server CS crash "double free or corruption" khi có
// người vào game lúc đã có người chơi khác, nghi do trùng mã này.
// Cách làm: sau khi engine khởi động, trước khi kết nối, ghi đè chuỗi md5 đó trong bộ nhớ engine bằng
// một mã ngẫu nhiên lưu trong localStorage (mỗi trình duyệt giữ một mã cố định).

const ZERO_ID = '7dea362b3fac8e00956a4952a3d4f474';
const KEY = 'cs16-client-id';

function myId(): string {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved && /^[0-9a-f]{32}$/.test(saved)) return saved;
  } catch {
    /* localStorage bị chặn: dùng mã mới mỗi lần */
  }
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const id = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  try {
    localStorage.setItem(KEY, id);
  } catch {
    /* bỏ qua */
  }
  return id;
}

/** Mã người chơi (= mã hồ sơ ở sảnh nếu vào từ sảnh). Dùng để sảnh kiểm tra quyền, lưu cài đặt. */
export const getClientId = () => myId();

/** Dùng mã người chơi do sảnh cấp (hồ sơ người chơi), để mọi phòng cùng nhận ra một người. */
export function setClientId(id: string) {
  if (!/^[0-9a-f]{32}$/.test(id)) return;
  try {
    localStorage.setItem(KEY, id);
  } catch {
    /* bỏ qua */
  }
}

/** Ghi đè mã trùng trong bộ nhớ engine. Trả về số chỗ đã thay (0 nếu không thấy). */
export function applyClientId(): number {
  let u8: Uint8Array;
  try {
    u8 = heapU8();
  } catch {
    return 0;
  }
  const needle = new TextEncoder().encode(ZERO_ID);
  const repl = new TextEncoder().encode(myId());
  let count = 0;
  for (let i = u8.indexOf(needle[0]); i >= 0 && i <= u8.length - needle.length; i = u8.indexOf(needle[0], i + 1)) {
    let ok = true;
    for (let j = 1; j < needle.length; j++) {
      if (u8[i + j] !== needle[j]) {
        ok = false;
        break;
      }
    }
    if (ok) {
      u8.set(repl, i);
      count++;
      i += needle.length - 1;
    }
  }
  console.log(`client id: đã thay ${count} chỗ`);
  return count;
}
