#!/usr/bin/env python3
"""Đóng zip extension kèm sẵn gói game, gửi cho mọi người cài (không phải tải ~330 MB từ sảnh).

  python3 scripts/build-extension.py        -> zstrike-extension-full.zip (thư mục gốc, không lên Git)

Gói lấy đúng nơi sảnh phát: lobby/packs/ (máy chơi, start.sh chép từ image) nếu có, không thì web-ghcr/.
packs/versions.json ghi phiên bản (cỡ-Last-Modified, giống sảnh trả) để extension biết gói còn khớp với
máy chủ không; lệch (gói đã cập nhật) thì extension tự tải bản mới từ sảnh.
Gói game có nội dung bản quyền: chỉ gửi nội bộ, không đưa lên Chrome Web Store hay chỗ công khai.
"""
import email.utils
import json
import os
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PACKS = ("gamefiles-lite.zip", "hd-pack.zip", "custom-pack.zip")
OUT = os.path.join(ROOT, "zstrike-extension-full.zip")

src = os.path.join(ROOT, "lobby", "packs")
if not all(os.path.isfile(os.path.join(src, p)) for p in PACKS):
    src = os.path.join(ROOT, "web-ghcr")
versions = {}
for p in PACKS:
    st = os.stat(os.path.join(src, p))
    versions[p] = f"{st.st_size}-{email.utils.formatdate(st.st_mtime, usegmt=True)}"

ext = os.path.join(ROOT, "extension")
tmp = OUT + ".tmp"
with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as z:
    for name in sorted(os.listdir(ext)):
        if not name.startswith("."):
            z.write(os.path.join(ext, name), f"zstrike-extension/{name}")
    z.writestr("zstrike-extension/packs/versions.json", json.dumps(versions, indent=2))
    for p in PACKS:  # gói đã là zip, nén nữa không nhỏ hơn
        z.write(os.path.join(src, p), f"zstrike-extension/packs/{p}", compress_type=zipfile.ZIP_STORED)
os.replace(tmp, OUT)
print(f"Xong: {OUT} ({os.path.getsize(OUT) // 1048576} MB), gói lấy từ {os.path.relpath(src, ROOT)}/")
for p, v in versions.items():
    print(f"  {p}: {v}")
