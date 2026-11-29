# Image zStrike: mọi thứ một phòng chơi cần, trong 1 image. Sảnh (lobby/lobby.py) bật mỗi phòng thành
# 1 container từ image này (docker-compose.room.yml).
#   - server CS (image balintsoos) + watchdog tự chạy lại khi crash + nhận lệnh qua stdin (/tmp/cmd)
#   - bot YaPB, model nhân vật CSO, cs_mansion, server.cfg
#   - client web (web-ghcr-122) + gói game tải về trình duyệt + ảnh map (nền màn hình chờ, minimap)
#   - bảng điểm (score.py ghi /xashds/public/live/score.json)
# CHỨA NỘI DUNG BẢN QUYỀN Valve/Nexon: chỉ đẩy lên registry PRIVATE.
#
# Build:  ./scripts/build-image.sh            (cần file game ở máy: web-ghcr/*.zip, custom/, lobby/maps)
# Đẩy:    ./scripts/build-image.sh --push
FROM ghcr.io/balintsoos/cs16-web-server:latest

USER root

# python3 cho bảng điểm (score.py chỉ dùng thư viện chuẩn)
RUN apt-get update && apt-get install -y --no-install-recommends python3 \
 && rm -rf /var/lib/apt/lists/*

# Server
COPY server/watchdog.sh /watchdog.sh
COPY server/entrypoint.sh /entrypoint.sh
COPY scoreboard/score.py /app/score.py
COPY cstrike/server.cfg /xashds/cstrike/server.cfg
COPY custom-maps/cs_mansion.bsp /xashds/cstrike/maps/cs_mansion.bsp
COPY custom/cstrike/models/player/ /xashds/cstrike/models/player/
# Bot YaPB: liblist.gam nạp YaPB, YaPB nạp game. Mỗi phòng gắn yapb.cfg riêng (số bot = 0, thêm theo phe).
COPY custom/yapb/liblist.gam /xashds/cstrike/liblist.gam
COPY custom/yapb/addons/ /xashds/cstrike/addons/

# Client web + gói tải về trình duyệt. Bỏ client và gamefiles.zip gốc của image.
RUN rm -rf /xashds/public/assets /xashds/public/index.html /xashds/public/gamefiles.zip
COPY web-ghcr-122/index.html web-ghcr-122/bg.jpg /xashds/public/
COPY web-ghcr-122/assets/ /xashds/public/assets/
COPY web-ghcr-122/ui/ /xashds/public/ui/
COPY web-ghcr/gamefiles-lite.zip web-ghcr/hd-pack.zip web-ghcr/custom-pack.zip /xashds/public/
COPY lobby/maps/ /xashds/public/maps/

# Thư mục ghi lúc chạy: log sự kiện, score.json, dữ liệu học của bot.
RUN mkdir -p /xashds/cstrike/logs /xashds/public/live \
 && chown -R xashds:xashds /xashds/cstrike/logs /xashds/public/live /xashds/cstrike/addons

USER xashds
EXPOSE 27016/tcp
ENTRYPOINT ["/bin/sh", "/entrypoint.sh"]
CMD ["+map", "de_dust2", "+maxplayers", "16"]
