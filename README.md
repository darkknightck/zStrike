# zStrike: Counter-Scam 1.6

> Counter-Strike 1.6 chạy ngay trên trình duyệt: **zSafety** đấu **Scambodia**. Vào sảnh, tạo phòng, chia đội, bắt đầu.

zStrike là bản CS 1.6 cho các buổi chơi LAN của team. Máy host chạy sảnh và server bằng Docker; người chơi chỉ cần mở một đường link trên Chrome, Edge hoặc Firefox, không cài game, không cần Steam.

![Phòng chờ](docs/img/zstrike-lobby-room.jpg)

| Trong trận | Mua trang bị | Bảng điểm |
|---|---|---|
| ![HUD](docs/img/zstrike-hud.jpg) | ![Mua trang bị](docs/img/zstrike-buy-menu.jpg) | ![Bảng điểm](docs/img/zstrike-scoreboard.jpg) |

---

## Mục lục

- [Tính năng](#tính-năng)
- [Chạy nhanh (máy chơi)](#chạy-nhanh-máy-chơi)
- [Vận hành](#vận-hành)
- [Phát triển](#phát-triển)
- [Cấu trúc thư mục](#cấu-trúc-thư-mục)
- [Mạng và xử lý sự cố](#mạng-và-xử-lý-sự-cố)
- [Hạn chế đã biết](#hạn-chế-đã-biết)
- [Bản quyền và ghi công](#bản-quyền-và-ghi-công)

Chi tiết kỹ thuật (cách các phần hoạt động, các bản vá engine): [docs/KY-THUAT.md](docs/KY-THUAT.md).

---

## Tính năng

**Sảnh và phòng**
- Hồ sơ người chơi: đặt tên một lần, lần sau vào là chơi.
- Tạo phòng theo map (26 map, ảnh minh hoạ riêng), tối đa 5 phòng cùng lúc.
- Phòng chờ: vào là tự xếp đội cân bằng (bằng nhau thì vào bên trái), tự đổi bên được nhưng hai đội không lệch quá 2 người. Chủ phòng chọn map, thêm / bớt bot từng đội, bấm **Bắt đầu** thì server mới bật; mọi người tự vào trận đúng đội.
- Phòng không còn người thật thì tự tắt và xoá.
- Mở sảnh là tự tải sẵn gói game (~255 MB, thêm 89 MB nếu bật HD), vào trận chỉ còn giải nén; tải dở thì vào trận tải tiếp. Tải một lần dùng cho mọi phòng; công tắc đồ hoạ HD ở phòng chờ.
- Đổi IP máy chủ thì trình duyệt coi là trang mới và phải tải lại. Người dùng Chrome / Edge / Brave cài extension (nút **Giữ game khi đổi IP** trên sảnh, tải `zstrike-extension.zip`, giải nén, `chrome://extensions` → bật Developer mode → Load unpacked) thì game lưu trong extension, đổi IP hay đổi máy chủ vẫn dùng lại. Bấm biểu tượng extension để xem / xoá gói đã lưu. Muốn gửi kèm sẵn gói game (khỏi tải qua mạng): `python3 scripts/build-extension.py` → `zstrike-extension-full.zip` (~330 MB, chỉ gửi nội bộ); gói trên máy chủ đổi bản thì extension tự tải bản mới.

**Trong game**
- HUD kiểu CS2: máu, giáp, tiền, súng / đạn; đồng hồ hiệp giữa hai đội; thanh đếm người còn sống mỗi đội.
- Minimap tròn xoay theo hướng nhìn, có ảnh map, đồng đội (cả bot), bom, khu đặt bom A / B.
- Menu HTML: chọn đội / nhân vật, mua súng (mua là đầy đạn, sang hiệp tự nạp), bảng điểm (Tab), radio gọn (Z / X / V), cài đặt (độ nhạy, âm lượng, tâm ngắm...) lưu theo hồ sơ.
- Nhân vật nữ (Angelina, Choi Ji Yoon) có giọng radio và tiếng chết / headshot nữ.
- C bật / tắt ngồi, có biểu tượng tư thế. Banner thắng / thua, dấu kill giữa màn hình.
- Chủ phòng / admin: ván mới, hiệp mới, thêm / bớt bot, độ khó bot, đổi map (phím M). Client không có rcon.

---

## Chạy nhanh (máy chơi)

Cần: Docker (Docker Desktop trên Mac / Windows), Python 3, Git. Máy chơi **không cần file game**: mọi thứ nằm trong image private `ghcr.io/darkknightck/zstrike`.

```bash
git clone https://github.com/darkknightck/zStrike.git && cd zStrike
```

```bash
docker login ghcr.io
```

(Tên đăng nhập GitHub, mật khẩu là Personal Access Token có quyền `read:packages`.)

```bash
./start.sh
```

Script tự tìm IP LAN, tải image (lần đầu, vài GB), lấy gói game từ image ra `lobby/packs/` cho sảnh phát, bật sảnh ở `http://<IP>:27100`. Gửi link này cho mọi người. Tắt hết:

```bash
./stop.sh
```

Trên Windows: chạy trong WSL2.

---

## Vận hành

**Luồng chơi:** vào sảnh → bấm một map → **Tạo phòng** → phòng chờ (mọi người bấm **Vào phòng**) → chủ phòng thêm bot, bấm **Bắt đầu** → sau ~20 giây tất cả tự vào trận. Người đến sau vào phòng chờ rồi bấm **Vào trận**. Trong game, menu M có nút **Về phòng chờ**.

**Quyền:** chủ phòng (người tạo) điều khiển phòng của mình. Admin điều khiển mọi phòng: danh sách mã hồ sơ trong `lobby/admins.json` (không đưa lên Git), ví dụ:

```json
["0123456789abcdef0123456789abcdef"]
```

Mã hồ sơ xem trong `lobby/players.json`.

**Phím trong game:** B mua súng · M chọn đội / cài đặt / điều khiển phòng · Tab bảng điểm · C ngồi / đứng · Z X V radio · ` console.

**Cấu hình server** (`cstrike/server.cfg`): tiền đầu hiệp 16000, thời gian mua 9 phút, tắt bắn đồng đội, không tự đổi map (`mp_timelimit 0`), tắt rcon (lệnh điều khiển đi qua sảnh).

**Biến môi trường của sảnh:** `MAX_ROOMS` (5), `LOBBY_PORT` (27100), `ZSTRIKE_IMAGE`, `USE_IMAGE=1` (bỏ chế độ phát triển).

**Cổng:** sảnh TCP 27100; phòng N: web TCP `27016 + 10*(N-1)`, WebRTC TCP + UDP `27018 + 10*(N-1)`.

**Log:** sảnh `server-logs/lobby.log`; phòng N: `rooms/N/logs`, `docker logs zstrike-roomN-server`.

---

## Phát triển

Máy phát triển có thêm file game (không có trong repo, tạo bằng script). Khi có `web-ghcr/gamefiles-lite.zip`, `./start.sh` tự bật **chế độ phát triển**: phòng gắn file nguồn ở máy đè lên image (`docker-compose.room.dev.yml`), sửa xong chỉ cần build client hoặc tạo phòng mới.

**Tạo file game** (cần Docker, macOS `sips`):

```bash
python3 scripts/build_packs.py all
```

Tạo `web-ghcr/gamefiles-lite.zip` (gói game rút gọn + cs_mansion), `web-ghcr-122/ui/` (ảnh menu), `custom/cstrike/` + `web-ghcr/custom-pack.zip` (tên phe, model, giọng nữ), `lobby/maps/*.png` (radar). Ảnh minh hoạ map (`lobby/maps/*.jpg`) và model CSO lấy riêng, xem `custom/README.txt`. Gói HD (tuỳ chọn): `python3 scripts/build_packs.py hd <Ultimate HD Pack.7z>`.

**Bot YaPB:**

```bash
./scripts/get-yapb.sh
```

**Build client web** (Node trong Docker, ra `web-ghcr-122/index.html` + `assets/`):

```bash
./scripts/build-client.sh
```

Người chơi bấm F5 là nhận bản mới (trang cũng tự cập nhật khi hết hiệp).

**Build và đẩy image** (private):

```bash
./scripts/build-image.sh --push
```

---

## Cấu trúc thư mục

```
start.sh / stop.sh            bật / tắt sảnh (và các phòng)
lobby/
  lobby.py                    sảnh: phòng chờ, đội, bot, quyền, bật server từng phòng (chỉ thư viện chuẩn)
  index.html                  trang sảnh
  bridge.html                 cầu nối trang phòng <-> sảnh (kho gói game chung, API)
  packs/                      gói game lấy từ image (máy chơi, không trong Git)
  maps/                       ảnh map (không trong Git)
extension/                    extension Chrome giữ gói game khi đổi IP (sảnh phát ở /zstrike-extension.zip)
  packs.js                    tải gói game vào kho chung (dùng chung với sảnh, sảnh phát ở /packs.js)
docker-compose.room.yml       1 phòng = 1 container từ image zstrike
docker-compose.room.dev.yml   chế độ phát triển: file nguồn đè lên image
Dockerfile                    image zstrike
server/
  watchdog.sh                 chạy lại engine khi crash, nhận lệnh qua /tmp/cmd, ghi ping / model người chơi
  entrypoint.sh               bảng điểm + watchdog
scoreboard/score.py           log server -> live/score.json
cstrike/server.cfg            cấu hình server
custom-maps/cs_mansion.bsp    map thêm
web-ghcr-122/src/             mã client web (TypeScript, Vite) + thư viện CS (wasm)
web-ghcr-122/{index.html,assets/,ui/}  client đã build
web-ghcr/*.zip                gói tải về trình duyệt (không trong Git)
custom/                       model CSO, giọng nữ, tên phe, YaPB (không trong Git)
scripts/                      build_packs.py, build-client.sh, build-image.sh, build-extension.py, get-yapb.sh
rooms/<N>/                    dữ liệu chạy của từng phòng (sảnh tạo)
```

---

## Mạng và xử lý sự cố

Cần mở: TCP 27100 (sảnh), và cổng các phòng (xem [Vận hành](#vận-hành)). WebRTC cần đường UDP trực tiếp, nên **Cloudflare Tunnel hay ngrok không dùng được**.

| Triệu chứng | Nguyên nhân thường gặp | Cách xử lý |
|---|---|---|
| Không mở được sảnh | Wi-Fi công ty chặn kết nối giữa các máy | Dùng mạng khác (router riêng, hotspot) hoặc nhờ IT mở cổng |
| Mở được từ cùng Wi-Fi, không mở được từ dải khác | VPN split-tunnel trên máy host | Tắt VPN trên máy host |
| Bấm Bắt đầu, báo không bật được server | Docker chưa mở được cổng UDP | Bấm Bắt đầu lại; sảnh tự thử lại 4 lần |
| Đổi mạng xong không ai vào được | IP cũ | Chạy lại `./start.sh`, gửi lại link |
| Mọi người bị ngắt cùng lúc ~10 giây | Server crash, watchdog đang chạy lại | Trang tự vào lại |
| Không thấy bản client mới | Trình duyệt giữ trang cũ | F5, hoặc Ctrl / Cmd + Shift + R |

Kiểm tra từ máy người chơi:

```bash
nc -vz -w 3 <IP host> 27100
```

---

## Hạn chế đã biết

- **Server đôi khi crash khi ngắt người chơi mất kết nối** (`double free`, nhất là khi tải lại trang liên tục). Lỗi nằm trong image balintsoos, không build lại được. Watchdog tự chạy lại; client luôn thoát đàng hoàng khi đóng tab.
- **Trên Apple Silicon**, server chạy qua giả lập QEMU (32-bit), mỗi phòng tốn khá CPU.
- **Docker Desktop đôi khi mất cổng UDP** sau khi engine chạy lại; sảnh tự phát hiện và khởi động lại phòng.
- Tên khu đặt bom A / B lấy theo gợi ý trong file map; vài map không có gợi ý thì theo thứ tự, có thể bị ngược.
- Giọng radio nữ là giọng đọc máy (macOS Samantha) đã lọc tiếng bộ đàm.
- `mp_consistency 0`: server không chặn người chơi tự sửa model.

---

## Bản quyền và ghi công

- **Counter-Strike** và **Half-Life**: game, map, model, âm thanh thuộc **Valve Corporation**. Repo **không** chứa nội dung game của Valve; file game tạo bằng `scripts/build_packs.py`. Image `zstrike` có chứa nội dung này nên **chỉ để private**.
- **Nhân vật Angelina, Choi Ji Yoon** (model, tiếng chết / headshot): từ **Counter-Strike Online** (Nexon), bản cộng đồng chỉnh sửa. Không có trong repo.
- **Ultimate HD Pack by ralex**: gói của cộng đồng, không có trong repo.
- **YaPB**: bot của cộng đồng ([yapb](https://github.com/yapb/yapb)), tải bằng `scripts/get-yapb.sh`.
- **Engine**: [Xash3D FWGS](https://github.com/FWGS/xash3d-fwgs) và bản WebAssembly `xash3d-fwgs` trên npm của **yohimik**.
- **Client CS**: [cs16-client](https://github.com/Velaron/cs16-client) (Velaron), bản Emscripten lấy từ image Docker.
- **Server và client web gốc**: [balintsoos/cs16-web-server](https://github.com/balintsoos/cs16-web-server) (MIT).

Dự án nội bộ, phi thương mại, phục vụ chơi LAN giữa những người sở hữu Counter-Strike. Không liên kết với Valve, Nexon hay các dự án nêu trên.
