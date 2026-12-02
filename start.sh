#!/bin/bash
# Bật sảnh zStrike (cổng 27100). Người chơi vào sảnh, tạo phòng, chia đội; chủ phòng bấm Bắt đầu thì sảnh
# bật server của phòng đó (1 container từ image zstrike, xem docker-compose.room.yml). Không cần Internet
# (trừ lần đầu tải image).
#
#   ./start.sh                 tự tìm IP LAN
#   ./start.sh 192.168.1.5     chỉ định IP
#   IFACE=en0 ./start.sh       lấy IP của card chỉ định
#   USE_IMAGE=1 ./start.sh     dùng hẳn image (không gắn file nguồn ở máy, kể cả khi có)
#   ZSTRIKE_IMAGE=... ./start.sh  dùng image khác (mặc định ghcr.io/darkknightck/zstrike:latest)
# Chạy lại để khởi động lại sảnh; các phòng đang chơi vẫn giữ (sảnh nhận lại).
cd "$(dirname "$0")"
IMAGE=${ZSTRIKE_IMAGE:-ghcr.io/darkknightck/zstrike:latest}

IP="$1"
# IFACE=en0 ./start.sh : lấy IP của card chỉ định.
[ -z "$IP" ] && [ -n "$IFACE" ] && { IF=$IFACE; IP=$(ipconfig getifaddr "$IF" 2>/dev/null); }
if [ -z "$IP" ]; then
  # Tự chọn card LAN theo thứ tự mạng của macOS (Set Service Order), bỏ qua các card
  # không dùng để chơi: iPhone USB / Bluetooth (chỉ lấy Internet), Thunderbolt Bridge, VPN.
  # Nhờ vậy vẫn đúng khi Internet đi qua iPhone còn người chơi ở Wi-Fi / dây LAN.
  while IFS='|' read -r port dev; do
    case "$port" in *iPhone*|*Bluetooth*|*Thunderbolt*|*Bridge*|*VPN*) continue ;; esac
    case "$dev" in en*) ;; *) continue ;; esac
    ip=$(ipconfig getifaddr "$dev" 2>/dev/null) || continue
    case "$ip" in 172.20.10.*|169.254.*|"") continue ;; esac   # 172.20.10.x: mạng hotspot iPhone
    IF=$dev; IP=$ip; break
  done <<EOT
$(networksetup -listnetworkserviceorder 2>/dev/null | sed -n 's/^(Hardware Port: \(.*\), Device: \(.*\))$/\1|\2/p')
EOT
fi
[ -n "$IP" ] || { echo "✗ Không tìm thấy IP. Cắm mạng rồi chạy lại, hoặc: ./start.sh <IP>"; exit 1; }
export IP
echo "IP: $IP ${IF:+($IF)}"
mkdir -p server-logs

# Có file game ở máy (máy phát triển): gắn file nguồn đè lên image, sửa xong không cần build lại image.
DEV=0
[ -f web-ghcr/gamefiles-lite.zip ] && [ -z "$USE_IMAGE" ] && DEV=1

# Image phòng: tải về nếu chưa có (máy chơi không cần file game, chỉ cần image)
if ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
  echo "  Tải image $IMAGE (lần đầu, vài GB)..."
  docker pull --platform linux/386 "$IMAGE" || { echo "✗ Không tải được image. Đăng nhập: docker login ghcr.io"; exit 1; }
fi

# Ảnh map cho trang sảnh (lobby/maps): máy không có thì lấy từ image
if [ -z "$(ls lobby/maps 2>/dev/null)" ]; then
  echo "  Lấy ảnh map từ image..."
  cid=$(docker create --platform linux/386 "$IMAGE") && docker cp "$cid:/xashds/public/maps" lobby/ && docker rm "$cid" >/dev/null
fi

# Gói game cho sảnh tải sẵn (lobby/packs): máy chơi lấy từ image, lấy lại khi image đổi. Máy phát triển
# sảnh dùng thẳng web-ghcr/*.zip.
if [ "$DEV" = 0 ]; then
  img_id=$(docker image inspect -f '{{.Id}}' "$IMAGE")
  if [ "$(cat lobby/packs/.image 2>/dev/null)" != "$img_id" ]; then
    echo "  Lấy gói game từ image (cho sảnh tải sẵn)..."
    rm -rf lobby/packs.tmp && mkdir -p lobby/packs.tmp
    if cid=$(docker create --platform linux/386 "$IMAGE") \
      && docker cp "$cid:/xashds/public/gamefiles-lite.zip" lobby/packs.tmp/ \
      && docker cp "$cid:/xashds/public/hd-pack.zip" lobby/packs.tmp/ \
      && docker cp "$cid:/xashds/public/custom-pack.zip" lobby/packs.tmp/; then
      echo "$img_id" >lobby/packs.tmp/.image && rm -rf lobby/packs && mv lobby/packs.tmp lobby/packs
    else
      echo "  ⚠ Không lấy được gói game: người chơi sẽ tải lúc vào trận như cũ"
      rm -rf lobby/packs.tmp
    fi
    [ -n "$cid" ] && docker rm "$cid" >/dev/null
  fi
fi

# Phòng mặc định của bản cũ (cs16-web-server) chiếm cổng 27016/27018 của phòng 1: tắt nếu còn.
docker rm -f cs16-web-server cs16-score >/dev/null 2>&1

pkill -f "lobby/lobby.py" 2>/dev/null && sleep 1
nohup env IP="$IP" ZSTRIKE_IMAGE="$IMAGE" ZSTRIKE_DEV="$DEV" python3 lobby/lobby.py >>server-logs/lobby.log 2>&1 &
for _ in $(seq 1 20); do
  curl -fsS -m 2 -o /dev/null "http://127.0.0.1:27100/" 2>/dev/null && break
  sleep 0.5
done

echo ""
echo "  Sảnh cho người chơi:  http://$IP:27100   (log: server-logs/lobby.log)"
[ "$DEV" = 1 ] && echo "  Chế độ phát triển: file nguồn ở máy đè lên image (USE_IMAGE=1 để tắt)"
echo "  Tắt hết:              ./stop.sh"
echo ""
netstat -rn -f inet 2>/dev/null | grep -q utun && echo "  ⚠ VPN đang bật: nên tắt nếu người chơi khác dải mạng."
true
