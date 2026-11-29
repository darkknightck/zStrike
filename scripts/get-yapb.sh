#!/bin/sh
# Tải bot YaPB cho server (Linux 32-bit) vào custom/yapb/ và cấu hình sẵn.
# Nguồn: https://github.com/yapb/yapb/releases (bản 4.4.957, giấy phép MIT).
set -e
ROOT=$(cd "$(dirname "$0")/.." && pwd)
VER=4.4.957
SHA=8c095ac89b9b2ccc70a66a71d608e1a570b5268c57c6083ced8c06161533a4b1
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT

curl -fsSL -o "$TMP/yapb.tar.xz" "https://github.com/yapb/yapb/releases/download/$VER/yapb-$VER-linux.tar.xz"
echo "$SHA  $TMP/yapb.tar.xz" | shasum -a 256 -c -
tar -xJf "$TMP/yapb.tar.xz" -C "$TMP"
chmod -R u+rwX,go+rX "$TMP/addons"          # thư mục trong gói thiếu quyền x
mkdir -p "$ROOT/custom/yapb"
rm -rf "$ROOT/custom/yapb/addons"
cp -R "$TMP/addons" "$ROOT/custom/yapb/"
chmod -R a+rwX "$ROOT/custom/yapb/addons/yapb/data"   # bot ghi log, đường đi tự học

CFG="$ROOT/custom/yapb/addons/yapb/conf/yapb.cfg"
# 0 bot lúc đầu (thêm bằng F6), không xịt spray (server crash với spray), độ khó vừa.
sed -i '' -e 's/^yb_quota ".*"/yb_quota "0"/' -e 's/^yb_spraypaints ".*"/yb_spraypaints "0"/' \
  -e 's/^yb_difficulty ".*"/yb_difficulty "2"/' "$CFG"

# liblist.gam: server nạp yapb.so thay cho dlls/cs.so
cat > "$ROOT/custom/yapb/liblist.gam" <<'LIB'
game "Counter-Strike"
url_info "www.counter-strike.net"
url_dl ""
version "1.6"
size "184000000"
svonly "0"
secure "1"
type "multiplayer_only"
cldll "1" 
hlversion "1111"
nomodels "1"
nohimodel "1"
mpentity "info_player_start"
gamedll "dlls\mp.dll"
gamedll_linux "addons/yapb/bin/yapb.so"
gamedll_osx "dlls/cs.dylib"
trainmap "tr_1"
edicts	"1800"
LIB
echo "Xong: custom/yapb. Phòng tạo sau sẽ có bot (chế độ phát triển) hoặc build lại image: ./scripts/build-image.sh"
