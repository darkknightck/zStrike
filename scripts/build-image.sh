#!/bin/bash
# Build image zstrike (server + client + gói game + bot + ảnh map) và tuỳ chọn đẩy lên GHCR (PRIVATE).
#   ./scripts/build-image.sh           build
#   ./scripts/build-image.sh --push    build rồi đẩy (cần: docker login ghcr.io)
# Cần có ở máy: web-ghcr/{gamefiles-lite,hd-pack,custom-pack}.zip (scripts/build_packs.py), client đã build
# (scripts/build-client.sh), custom/ (model CSO, YaPB: scripts/get-yapb.sh), lobby/maps.
set -e
cd "$(dirname "$0")/.."
IMAGE=${ZSTRIKE_IMAGE:-ghcr.io/darkknightck/zstrike:latest}
for f in web-ghcr/gamefiles-lite.zip web-ghcr/hd-pack.zip web-ghcr/custom-pack.zip custom/yapb/liblist.gam \
         custom/cstrike/models/player/leet/leet.mdl web-ghcr-122/index.html; do
  [ -e "$f" ] || { echo "✗ Thiếu $f"; exit 1; }
done
[ -n "$(ls lobby/maps 2>/dev/null)" ] || { echo "✗ Thiếu ảnh map (lobby/maps)"; exit 1; }
docker build --platform linux/386 -t "$IMAGE" .
echo "Đã build $IMAGE"
if [ "$1" = "--push" ]; then
  docker push "$IMAGE"
  echo "Đã đẩy $IMAGE (nhớ để package PRIVATE trên GitHub)"
fi
