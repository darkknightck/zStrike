#!/bin/sh
# Entrypoint của image zstrike: chạy bảng điểm (score.py) nền, rồi chạy server qua watchdog.
# IP (bắt buộc): IP LAN của máy chạy container, người chơi dùng IP này để kết nối.
[ -n "$IP" ] || { echo "Thiếu biến IP (IP LAN của máy chạy server)"; exit 1; }
mkdir -p /xashds/cstrike/logs /xashds/public/live 2>/dev/null
LOG_DIR=/xashds/cstrike/logs OUT=/xashds/public/live/score.json python3 -u /app/score.py &
exec /bin/sh /watchdog.sh "$@"
