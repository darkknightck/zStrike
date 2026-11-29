#!/bin/sh
# Build lại client web (web-ghcr-122/) từ mã nguồn trong web-ghcr-122/src, chạy trong Docker (node:24).
#
# Các bước:
#  1. Dựng lại cây thư mục vite (src/client/...) trong thư mục tạm.
#  2. npm install (xash3d-fwgs@1.0.0: đúng bản engine của server trong image; bản 1.2.2 làm server
#     crash mỗi khi người chơi vào game lúc có bot).
#  3. Chỉ với engine 1.2.x: bản npm có số build = -1 nên host_ver là "-1 0.21 ...", client CS
#     (cs16-client 0.0.2) đòi >= 4190. Đổi "%i 0.21 %s %s %s" -> "9999%c %s %s %s " (cùng độ dài).
#     Engine 1.0.0 không cần vá host_ver, nhưng được vá lỗi giật màn hình lúc vừa ngồi xong
#     (xem chú thích trong đoạn node bên dưới).
#  4. vite build, chép index.html + assets vào web-ghcr-122/.
#
# Thư viện CS (src/cs/*.wasm, *.so) lấy từ image ghcr.io/balintsoos/cs16-web-server vì cs16-client
# đã bị gỡ khỏi npm. client_emscripten_wasm32.wasm đã được vá sẵn tên phe (zSafety / Scambodia).
set -e
ROOT=$(cd "$(dirname "$0")/.." && pwd)
SRC="$ROOT/web-ghcr-122/src"
OUT="$ROOT/web-ghcr-122"
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

mkdir -p "$WORK/src/client"
cp "$SRC/package.json" "$SRC/tsconfig.json" "$SRC/vite.config.ts" "$WORK/"
cp -R "$SRC/client-src" "$WORK/src/client/src"
cp -R "$SRC/cs" "$SRC/public" "$SRC/index.html" "$WORK/src/client/"

docker run --rm -v "$WORK":/app -w /app node:24-alpine sh -c '
  npm install --no-audit --no-fund --ignore-scripts >/dev/null &&
  node -e "
    const fs = require(\"fs\");
    const p = \"node_modules/xash3d-fwgs/dist/xash.wasm\";
    const b = fs.readFileSync(p);
    const from = Buffer.from(\"%i 0.21 %s %s %s\\0\", \"latin1\");
    const to = Buffer.from(\"9999%c %s %s %s \\0\", \"latin1\");
    const i = b.indexOf(from);
    const ver = require(\"./node_modules/xash3d-fwgs/package.json\").version;
    if (ver.startsWith(\"1.2\") && i >= 0) { to.copy(b, i); console.log(\"đã vá host_ver\"); }
    if (ver.startsWith(\"1.0.0\")) {
      // Vá giật màn hình lúc vừa ngồi xong (CL_PredictMovement, engine/client/cl_pmove.c):
      // khung hình đổi hull (đứng -> ngồi), origin được nội suy nhưng view_ofs bị chép thẳng
      // giá trị mới, mắt lệch vài đơn vị 1 khung. Thay phép so sánh usehull (17 byte) để luôn
      // nội suy view_ofs cùng tỉ lệ với origin; vẫn lưu cl.local.usehull = usehull mới:
      //   cũ: get from; load usehull; tee l1; get to; load usehull; tee l3; i32.eq
      //   mới: get to; load usehull; tee l1; set l3; i32.const 1; nop x5
      const dold = Buffer.from(\"20042802c80122012002280 2c801220346\".replace(/ /g, \"\"), \"hex\");
      const dnew = Buffer.from(\"20022802c80122012103410101010101 01\".replace(/ /g, \"\"), \"hex\");
      const j = b.indexOf(dold);
      if (j < 0 || b.indexOf(dold, j + 1) >= 0) { console.error(\"không thấy đúng 1 chỗ cần vá giật khi ngồi\"); process.exit(1); }
      dnew.copy(b, j);
      if (!WebAssembly.validate(b)) { console.error(\"xash.wasm sau khi vá không hợp lệ\"); process.exit(1); }
      console.log(\"đã vá giật khi ngồi (byte \" + j + \")\");
    }
    fs.writeFileSync(p, b);
  " &&
  npm run build
'

# Thay bản build cũ (xoá cả wasm của bản build trước)
find "$OUT/assets" -type f -delete
cp "$WORK/src/client/dist/index.html" "$OUT/index.html"
cp "$WORK"/src/client/dist/assets/* "$OUT/assets/"
echo "Xong: $OUT (người chơi bấm F5 để nhận bản mới)"
