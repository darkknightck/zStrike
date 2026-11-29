#!/bin/bash
# Tắt sảnh và server của mọi phòng.
cd "$(dirname "$0")"
pkill -f "lobby/lobby.py" 2>/dev/null && echo "Đã tắt sảnh"
for p in $(docker compose ls -a --format json 2>/dev/null | python3 -c "import json,sys;print(' '.join(x['Name'] for x in json.load(sys.stdin) if x['Name'].startswith('zstrike-room')))"); do
  docker compose -p "$p" down >/dev/null 2>&1 && echo "Đã tắt $p"
done
true
