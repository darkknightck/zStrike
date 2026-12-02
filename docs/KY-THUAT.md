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
| `bridge.ts` + `lobby/bridge.html` | iframe tới sảnh: kho IndexedDB chung (gói game tải 1 lần cho mọi phòng) và gọi API sảnh. `connectExtension`: kho của extension (xem dưới) |
| `gamefiles.ts` | lấy gói: nhờ sảnh (`bridge.pack`), không được thì tải từ server phòng như cũ (kho chung → kho riêng → tải mới) |
| `usermsg.ts` | **bọc tin game gửi cho client** (xem dưới) |
| `overlay.ts` | menu chọn đội / nhân vật / mua / bảng điểm / radio / cài đặt, thanh đội, banner hiệp, tư thế, điều khiển phòng |
| `hud.ts` | HUD kiểu CS2 + ẩn phần HUD gốc |
| `minimap.ts` | minimap tròn xoay |
| `radio.ts` | giọng radio và tiếng chết theo nhân vật |
| `settings.ts` | cài đặt người chơi (lưu localStorage + hồ sơ ở sảnh) |

### Tải sẵn gói game (`extension/packs.js`, sảnh phát ở `/packs.js`)

- Sảnh phát gói ở `/packs/<gói>.zip` (HEAD + Range `bytes=N-`). Máy phát triển lấy `web-ghcr/*.zip`; máy chơi lấy `lobby/packs/`, do `start.sh` chép từ image (lấy lại khi image đổi, so mã image trong `lobby/packs/.image`). `docker cp` giữ ngày sửa, nên phiên bản trùng với gói server phòng phát.
- Kho: IndexedDB `zs-shared` của origin sảnh. Khoá `<gói>:<i>` (khúc 32 MB), `<gói>:part` `{version, size, done}` khi đang tải, `<gói>:meta` `{version, size, chunks}` khi xong. Phiên bản = `cỡ-Last-Modified`.
- Trang sảnh gọi `zsPacks.ensure` ngay khi mở (custom → lite → HD nếu bật), hiện tiến độ ở thanh trên. Vào trận khi chưa xong: client gọi `bridge.pack`, bridge.html chạy cùng `ensure`, tải tiếp từ khúc đã lưu và báo tiến độ.
- bridge.html lấy origin trang cha từ `location.ancestorOrigins` (Chrome, Safari), không có thì lấy `document.referrer` (Firefox).
- Trình duyệt tích hợp của Claude desktop không cho iframe khác cổng nhắn tin, nên thử bằng Chrome.

### Extension giữ gói game (`extension/`)

- Kho theo origin, nên đổi IP máy chủ là mất kho. Extension giữ kho ở origin `chrome-extension://nlhchlnebkhpdaibankbhnldfamkenpb` (ID cố định nhờ `key` trong `manifest.json`; khoá riêng không cần, không lưu).
- Trang sảnh và client nhúng iframe `chrome-extension://<id>/bridge.html` (1,5 giây không có `{ready}` thì coi như không cài). Giao thức như `lobby/bridge.html` (không có `api`), `pack` nhận thêm `prefix` = `http://<máy chủ>:<cổng sảnh>/packs/`. Có extension thì sảnh tải sẵn vào kho extension, client dùng kho extension thay cho kho sảnh.
- `host_permissions: http://*/*` để kho trong iframe không bị Chrome tách theo trang nhúng (storage partitioning) và để tải gói khác origin. bridge.js chỉ phục vụ trang `http` ở localhost / IP LAN / `.local`, chỉ tải từ đúng máy chủ của trang.
- `unlimitedStorage`: Chrome không tự xoá kho khi ổ gần đầy. Popup: xem gói đã lưu, xoá hết.
- Sảnh phát `/zstrike-extension.zip` (nén thư mục `extension/` lúc tải). Sửa extension thì người chơi tải lại, giải nén đè, bấm tải lại ở `chrome://extensions`.
- Bản đầy đủ (`scripts/build-extension.py` → `zstrike-extension-full.zip`): thêm `packs/*.zip` và `packs/versions.json` {gói: phiên bản}. `packs.js` thấy phiên bản khớp với HEAD của sảnh thì chép từ `chrome.runtime.getURL('packs/…')` vào kho, lệch thì tải từ sảnh. Tốn đĩa gấp đôi (file trong extension + kho IndexedDB).
- Trang sảnh qua IP LAN là http thường (không phải secure context): không có `navigator.userAgentData`, `navigator.clipboard`. Nhận Chrome bằng `navigator.userAgent`.
- Thử: Chrome for Testing `--load-extension` (Chrome chính thức đã bỏ cờ này).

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
