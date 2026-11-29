# zStrike: ghi chú kỹ thuật

Tài liệu cho người sửa code. Cách chạy xem [README](../README.md).

## Tổng quan

```
Trình duyệt ──HTTP──> Sảnh (lobby.py, máy host, :27100) ──docker compose──> Phòng N (container zstrike)
     │                     ▲                                                   │ web :27016+10(N-1)
     │  iframe bridge.html │ API: phòng, đội, bot, quyền, cài đặt              │ WebRTC :27018+10(N-1)
     └──── trang phòng ────┴──────────────── HTTP + WebRTC ─────────────────────┘
```

- **Sảnh** (`lobby/lobby.py`, Python chuẩn) giữ trạng thái phòng trong bộ nhớ: `waiting` → `starting` → `playing`. Bấm Bắt đầu thì `docker compose -p zstrike-roomN up`; phòng trống (không ai ở phòng chờ, không ai trong game, không ai đang vào) thì `down` và xoá. Sảnh khởi động lại thì nhận lại các container đang chạy (`recover`).
- **Phòng** = 1 container từ image `zstrike`: `entrypoint.sh` chạy `score.py` nền rồi `watchdog.sh`.
- **Client web** (`web-ghcr-122/src/client-src`, TypeScript + Vite) chạy engine Xash3D FWGS bản WebAssembly (npm `xash3d-fwgs` 1.0.0) và thư viện CS (`src/cs/*.wasm`, `*.so`, lấy từ image balintsoos).

## Server (`server/watchdog.sh`)

- Chạy lại engine khi crash ngay trong container (không để Docker khởi động lại container: Docker Desktop hay mất cổng UDP).
- **Lệnh console qua stdin**: engine đọc stdin từ FIFO `/tmp/cmd` (mở đọc-ghi ở fd 3). Sảnh ghi lệnh bằng `docker exec ... printf ... >/tmp/cmd`, chỉ các lệnh trong danh sách (`room_command`). Không dùng rcon.
- Cứ 10 giây gửi `status`, kết quả ghi `logs/status.txt` (ping, slot); rồi `clientinfo <slot>` cho từng người, ghi `logs/models.txt` (model nhân vật). Các dòng này không in ra `docker logs`.
- `score.py` đọc log sự kiện + 2 file trên, ghi `live/score.json`: đội, điểm, sống / chết, ping, slot, model, kết quả hiệp.

## Client

| File | Việc |
|---|---|
| `main.ts` | khởi động, tải gói, tham số từ sảnh (`name`, `cid`, `team`, `hd`, `play`), tự cập nhật bản mới, tự vào lại khi mất kết nối |
| `engine.ts` | tạo engine 1.0.0, chuyển log console cho các phần khác |
| `wasmmem.ts` | bắt `WebAssembly.Memory` và bảng hàm thật của engine (`HEAPU8` của engine là bản chụp cũ) |
| `webrtc.ts` | mạng qua WebRTC data channel tới SFU của server |
| `clientid.ts` | ghi đè mã người chơi trong bộ nhớ engine (mặc định mọi trình duyệt trùng mã, server crash) |
| `bridge.ts` + `lobby/bridge.html` | iframe tới sảnh: kho IndexedDB chung (gói game tải 1 lần cho mọi phòng) và gọi API sảnh |
| `gamefiles.ts` | tải gói, lưu từng khúc 32 MB (kho chung → kho riêng → tải mới) |
| `usermsg.ts` | **bọc tin game gửi cho client** (xem dưới) |
| `overlay.ts` | menu chọn đội / nhân vật / mua / bảng điểm / radio / cài đặt, thanh đội, banner hiệp, tư thế, điều khiển phòng |
| `hud.ts` | HUD kiểu CS2 + ẩn phần HUD gốc |
| `minimap.ts` | minimap tròn xoay |
| `radio.ts` | giọng radio và tiếng chết theo nhân vật |
| `settings.ts` | cài đặt người chơi (lưu localStorage + hồ sơ ở sảnh) |

### Bọc user message (`usermsg.ts`)

Engine giữ danh sách tin `{ char tên[32]; int số; int cỡ; con trỏ hàm }`; con trỏ hàm là chỉ số trong bảng hàm wasm. Tìm chuỗi tên tin trong bộ nhớ, đọc ô bảng ở `tên + 40`, thay bằng hàm JS (gói trong một module wasm nhỏ vì bảng chỉ nhận hàm wasm). Hàm JS đọc nội dung tin, trả `true` để chặn không cho client nhận. Bọc sau khi đã vào game (`cs16-entered`), thử lại vài lần.

Các tin đang dùng: `ScoreAttrib`, `TeamInfo` (thanh đội), `ResetHUD` (hồi sinh: hiện lại HUD, nạp đạn), `SendAudio` (giọng radio), `Radar`, `BombDrop`, `BombPickup` (minimap), `Health`, `Battery`, `ArmorType`, `Money`, `CurWeapon`, `AmmoX`, `RoundTime` (HUD).

### HUD (`hud.ts`)

Trước `engine.main()`, sửa `sprites/hud.txt` và `sprites/weapon_*.txt` trong FS của engine: các ảnh số, chữ thập máu, khiên giáp, $, đồng hồ, ký hiệu đạn có kích thước 0, nên HUD gốc không vẽ các phần đó; tâm ngắm, kill feed, chat, menu đổi súng vẫn giữ. Phần thay thế vẽ bằng HTML từ các tin ở trên. `hud_drawhistory_time 0` tắt lịch sử nhặt đồ.

Bảng điểm cũ của game tự bật suốt lúc mình chết: `hud_draw 0` từ lúc chết tới tin `ResetHUD`.

### Minimap (`minimap.ts`)

- Vị trí / hướng của mình: lệnh `viewpos` 20 lần/giây (dòng `org ( x y z )`, `ang ( ... )`, không in ra console trình duyệt), vẽ nội suy.
- Đồng đội ở gần: đọc thẳng mảng `cl_entity_t` của engine (3000 byte / phần tử, tìm 1 lần bằng cách dò vị trí của mình rồi kiểm tra `index` của phần tử trước / sau, lấy trường `origin` nằm sau cùng). Đồng đội ở xa: tin `Radar` (server chỉ gửi cho đồng đội ngoài tầm), trượt dần giữa 2 tin.
- Ảnh: `/maps/<map>.png` (overview của game); thông số `overviews/<map>.txt` (mỗi điểm ảnh 1024x768 = 8/ZOOM đơn vị; ROTATED 0: ngang = -y, dọc = -x).
- Khu đặt bom: đọc `maps/<map>.bsp` (thực thể `func_bomb_target` + hộp bao của model), tên A / B theo tên đích (`tgt_a`, `a_crates`...).

### Giọng nữ (`radio.ts`)

- Radio: bọc `SendAudio` (số người gửi + mã `%!MRAD_*`), tra `sound/sentences.txt`; người gửi dùng model `leet` / `gsg9` thì phát `sound/radio_f/<file>.wav` (giọng đọc macOS + ffmpeg lọc bộ đàm) và chặn tin, còn lại để client phát giọng gốc.
- Tiếng chết: tắt `player/die*.wav` gốc trong FS engine, phát lại bằng JS khi console báo `X killed Y` (giọng nữ `sound/female/<model>/` cho nhân vật nữ), to nhỏ theo khoảng cách.

### Bản vá engine (`scripts/build-client.sh`)

- `xash3d-fwgs` 1.0.0 (bản 1.2.x làm server crash khi có người vào).
- Vá nhị phân `xash.wasm` (17 byte): `view_ofs` luôn nội suy, hết giật màn hình khi giữ ngồi.

## Sảnh (`lobby/lobby.py`)

- Hồ sơ: `players.json` (`{id: {name, settings}}`), mã 32 hex cũng là mã người chơi trong game.
- Quyền: chủ phòng hoặc `admins.json`. API điều khiển: `perm`, `cmd`, `bot`, `config`, `start`, `stop`.
- Đội: vào phòng tự xếp (`auto_team`), đổi bên không được làm lệch quá `MAX_DIFF` = 2 người.
- Bot: số bot từng phe lưu ở phòng chờ; bắt đầu trận thì `yb_quota 0` rồi `yb add_ct` / `yb add_t`; tắt `yb_autovacate`.
- Phòng trống: tính cả người đang vào game (`enter`, giữ 3 phút) và người vừa rớt khỏi game (giữ 30 giây).
- Canh UDP từng phòng, mất thì down / up.
