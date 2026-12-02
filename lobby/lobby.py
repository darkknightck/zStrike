"""Sảnh zStrike: phòng chờ, chia đội, bật / tắt server từng phòng. Chạy trên máy chủ (Mac), không trong
container.

  python3 lobby/lobby.py        chạy sảnh ở cổng 27100 (start.sh tự bật)

Không có phòng mặc định. Mỗi phòng do một người tạo (chủ phòng) và đi qua 2 trạng thái:
  - chờ (waiting): người chơi vào phòng trên trang sảnh, chọn đội zSafety / Scambodia. Chủ phòng chọn map,
    số bot rồi bấm Bắt đầu. Chưa có server nào chạy.
  - trong trận (playing): sảnh bật server của phòng (docker-compose.room.yml, project zstrike-room<N>),
    người chơi vào game với đội đã chọn. Người đến sau vẫn vào phòng chờ, chọn đội rồi vào trận.
Chủ phòng / admin (lobby/admins.json) bấm Kết thúc thì tắt server, phòng về trạng thái chờ. Phòng không
còn người thật (chỉ còn bot, phòng chờ cũng không ai) thì tắt server và xoá phòng ngay.
Cổng phòng N: web 27016 + 10*(N-1), UDP 27018 + 10*(N-1). Sảnh gọi `docker compose` trên máy chủ, không
gắn docker.sock vào container nào. Sảnh còn canh cổng UDP (Docker Desktop mất cổng UDP khi engine chạy
lại), mất thì down/up.
Biến môi trường: MAX_ROOMS (mặc định 5), LOBBY_PORT (27100), IP (IP LAN, start.sh đặt),
ZSTRIKE_IMAGE (image phòng, mặc định ghcr.io/darkknightck/zstrike:latest), ZSTRIKE_DEV=1 (gắn file nguồn ở
máy đè lên image, docker-compose.room.dev.yml).
"""

import email.utils
import io
import json
import os
import shutil
import re
import subprocess
import sys
import threading
import time
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ROOMS_DIR = os.path.join(ROOT, "rooms")
MAX_ROOMS = int(os.environ.get("MAX_ROOMS", "5"))
LOBBY_PORT = int(os.environ.get("LOBBY_PORT", "27100"))
YAPB_CFG = os.path.join(ROOT, "custom/yapb/addons/yapb/conf/yapb.cfg")
# Ảnh map cho trang sảnh: <map>.jpg ảnh minh hoạ (AI, tạo một lần), <map>.png radar từ gói game
# (scripts/build_packs.py lobbymaps). Thư mục này không đưa lên Git.
MAPS_IMG = os.path.join(ROOT, "lobby/maps")
# Gói game cho trang sảnh tải sẵn (extension/packs.js). Máy phát triển: web-ghcr/; máy chơi: start.sh lấy
# từ image ra lobby/packs/ (cùng file với phòng, nhất là custom-pack phải khớp model của server).
PACK_NAMES = ("gamefiles-lite.zip", "hd-pack.zip", "custom-pack.zip")
PACK_DIR = os.path.join(ROOT, "web-ghcr" if os.environ.get("ZSTRIKE_DEV") == "1" else "lobby/packs")

# Map có đủ ở server (image + cs_mansion) và trong gói game của trình duyệt.
MAPS = """de_dust2 de_dust de_inferno de_nuke de_train de_aztec de_cbble de_dust de_prodigy de_vertigo
de_chateau de_piranesi de_storm de_survivor de_torn de_airstrip cs_mansion cs_office cs_italy
cs_assault cs_militia cs_havana cs_estate cs_backalley cs_siege cs_747 as_oilrig""".split()
MAPS = list(dict.fromkeys(MAPS))  # bỏ trùng, giữ thứ tự

# Hồ sơ người chơi: {id (32 hex, cũng là mã người chơi trong game): {"name", "created"}}
PLAYERS = os.path.join(ROOT, "lobby", "players.json")
NAME_RE = re.compile(r"^[^\"\\;<>]{2,20}$")  # tên game: không dấu nháy, chấm phẩy (lệnh console)

lock = threading.Lock()
players_lock = threading.Lock()


def load_players():
    try:
        with open(PLAYERS) as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def save_profile(pid, name):
    """Tạo / đổi tên hồ sơ. Trả (hồ sơ, lỗi)."""
    name = " ".join(str(name or "").split())
    if not re.fullmatch(r"[0-9a-f]{32}", str(pid or "")):
        return None, "Mã người chơi không hợp lệ"
    if not NAME_RE.match(name):
        return None, "Tên dài 2–20 ký tự, không dùng dấu nháy, ; < > hoặc \\"
    # Chuỗi hex dài trông như mã hồ sơ: không cho làm tên (mã là bí mật, tên hiện cho mọi người)
    if re.fullmatch(r"[0-9a-fA-F]{12,}", name):
        return None, "Tên không được là mã hồ sơ"
    with players_lock:
        players = load_players()
        for other, p in players.items():
            if other != pid and p["name"].casefold() == name.casefold():
                return None, "Tên này đã có người dùng"
        prof = players.get(pid, {"created": int(time.time())})
        prof["name"] = name
        players[pid] = prof
        tmp = PLAYERS + ".tmp"
        with open(tmp, "w") as f:
            json.dump(players, f, ensure_ascii=False, indent=1)
        os.replace(tmp, PLAYERS)
    return {"id": pid, "name": name}, None
# Admin toàn bộ phòng: danh sách mã người chơi trong lobby/admins.json (không đưa lên Git), vd.
#   ["0123456789abcdef0123456789abcdef"]
# Phòng tạo thêm: người tạo phòng (chủ phòng) cũng có quyền điều khiển phòng đó.
ADMINS = os.path.join(ROOT, "lobby", "admins.json")


def is_admin(pid):
    try:
        with open(ADMINS) as f:
            return pid in json.load(f)
    except (OSError, ValueError):
        return False


def room_owner(n):
    room = ROOMS.get(n)
    return room["owner"] if room else ""


def can_control(n, pid):
    if not re.fullmatch(r"[0-9a-f]{32}", str(pid or "")) or pid not in load_players():
        return False
    return is_admin(pid) or room_owner(n) == pid


def container(n):
    return f"zstrike-room{n}-server"


def room_command(n, action, arg):
    """Lệnh điều khiển phòng (chỉ các lệnh trong danh sách). Ghi vào /tmp/cmd của server (watchdog.sh)."""
    fixed = {"restart": "sv_restart 1", "nextround": "yb kill", "add_ct": "yb add_ct", "add_t": "yb add_t",
             "add": "yb add", "kick": "yb kick", "kickall": "yb kickall", "kick_ct": "yb kick_ct",
             "kick_t": "yb kick_t"}
    if action in fixed:
        line = fixed[action]
    elif action == "difficulty" and str(arg) in "01234" and len(str(arg)) == 1:
        line = f"yb_difficulty {arg}"
    elif action == "map" and arg in MAPS:
        line = f"changelevel {arg}"
    else:
        return "Lệnh không hợp lệ"
    if not send_line(n, line):
        return "Không gửi được lệnh (server đang khởi động lại?)"
    log(f"phòng {n}: {line}")
    return None


def send_line(n, line):
    """Ghi 1 lệnh console vào stdin server phòng n (watchdog.sh, /tmp/cmd)."""
    r = subprocess.run(["docker", "exec", container(n), "sh", "-c", 'printf "%s\\n" "$1" >/tmp/cmd', "sh", line],
                       capture_output=True, text=True, timeout=10)
    return r.returncode == 0


# Cài đặt người chơi (độ nhạy chuột, âm lượng, tâm ngắm…): lưu trong hồ sơ, dùng ở mọi phòng / máy.
SETTING_KEYS = {"sensitivity": (0.5, 10), "volume": (0, 1), "music": (0, 1), "brightness": (0, 3),
                "xhair_size": (0, 3), "xhair_color": (0, 4), "xhair_alpha": (0, 1), "xhair_dynamic": (0, 1),
                "fps": (0, 1)}


def save_settings(pid, data):
    out = {}
    for k, (lo, hi) in SETTING_KEYS.items():
        try:
            out[k] = max(lo, min(hi, float(data[k])))
        except (KeyError, TypeError, ValueError):
            pass
    with players_lock:
        players = load_players()
        if pid not in players:
            return False
        players[pid]["settings"] = out
        tmp = PLAYERS + ".tmp"
        with open(tmp, "w") as f:
            json.dump(players, f, ensure_ascii=False, indent=1)
        os.replace(tmp, PLAYERS)
    return True


# ---------- Phòng ----------
# ROOMS[n] = {id, owner, map, bots, state: waiting|starting|playing, members: {pid: {name, team, seen}},
#             teams, entering, created, error, started, last_human}
# members: người đang mở phòng chờ trên trang sảnh (gửi tín hiệu 2 giây/lần). Đội chọn ở phòng chờ được
# giữ trong `teams` (pid -> CT/T) để người đã vào game quay lại sảnh vẫn thấy đội của mình.
ROOMS = {}
# Phòng không còn người thật (chỉ còn bot hoặc không ai) thì tắt server và xoá ngay. Người đang trên
# đường vào game (đã bấm Vào trận, đang tải ~330 MB lần đầu) và người vừa rớt khỏi game (tải lại trang,
# server khởi động lại) vẫn được tính là còn trong phòng một lúc:
ENTER_GRACE = 180  # giây, từ lúc bấm Vào trận tới khi có tên trong game
SEEN_GRACE = 30  # giây, từ lần cuối thấy trong game
MEMBER_TTL = 15  # giây không thấy tín hiệu thì coi như đã rời phòng chờ


def log(msg):
    print(time.strftime("%F %T"), msg, flush=True)


def ports(n):
    return 27016 + 10 * (n - 1), 27018 + 10 * (n - 1)


def room_dir(n):
    return os.path.join(ROOMS_DIR, str(n))


def write_room_json(n, map_name):
    d = room_dir(n)
    os.makedirs(d, exist_ok=True)
    data = {"id": n, "map": map_name, "maps": MAPS, "lobby_port": LOBBY_PORT}
    target = os.path.join(d, "room.json")
    # Ghi đè tại chỗ (giữ inode) nếu file đang được mount vào container
    with open(target, "w") as f:
        json.dump(data, f)


def has_udp(port):
    out = subprocess.run(["lsof", "-nP", f"-iUDP:{port}"], capture_output=True, text=True).stdout
    return f"UDP *:{port}" in out


def docker_running():
    out = subprocess.run(["docker", "ps", "--format", "{{.Names}}"], capture_output=True, text=True).stdout
    return set(out.split())


def lan_ip():
    if os.environ.get("IP"):
        return os.environ["IP"]
    for iface in ("en0", "en1"):
        out = subprocess.run(["ipconfig", "getifaddr", iface], capture_output=True, text=True).stdout.strip()
        if out:
            return out
    return "127.0.0.1"


def compose(n, *args, map_name=None):
    web, udp = ports(n)
    env = dict(os.environ, ROOM=str(n), WEB_PORT=str(web), UDP_PORT=str(udp), IP=lan_ip(),
               MAP=map_name or "de_dust2", ROOM_DIR=room_dir(n))
    files = ["-f", os.path.join(ROOT, "docker-compose.room.yml")]
    if os.environ.get("ZSTRIKE_DEV") == "1":  # phát triển: file nguồn ở máy đè lên image
        files += ["-f", os.path.join(ROOT, "docker-compose.room.dev.yml")]
    return subprocess.run(["docker", "compose", "-p", f"zstrike-room{n}", *files, *args],
                          cwd=ROOT, env=env, capture_output=True, text=True)


def read_score(n):
    try:
        with open(os.path.join(room_dir(n), "live/score.json")) as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def name_of(pid):
    return load_players().get(pid, {}).get("name", "")


def prune(room):
    now = time.time()
    for pid in [p for p, m in room["members"].items() if now - m["seen"] > MEMBER_TTL]:
        room["members"].pop(pid)


def room_summary(room, pid=""):
    """Thông tin phòng cho trang sảnh. pid: người đang xem (đánh dấu mình, quyền chủ phòng)."""
    n = room["id"]
    prune(room)
    web, _ = ports(n)
    sc = read_score(n) if room["state"] == "playing" else {}
    ingame = [p for p in sc.get("players", []) if not p.get("bot")]
    ingame_names = {p["name"] for p in ingame}
    people = []
    # Người trong game (đội theo game)
    for p in ingame:
        people.append({"name": p["name"], "team": p.get("team") if p.get("team") in ("CT", "T") else "",
                       "ingame": True, "me": bool(pid) and p["name"] == name_of(pid)})
    # Bot: đang chơi thì lấy bot thật trong game, đang chờ thì theo số chủ phòng đặt
    if room["state"] == "playing" and sc:
        bots = [{"name": p["name"], "team": p.get("team", "")} for p in sc.get("players", []) if p.get("bot")]
    else:
        bots = [{"name": "", "team": t} for t in ("CT", "T") for _ in range(room["bots"][t])]
    # Người ở phòng chờ (chưa vào game)
    for mp, m in room["members"].items():
        if m["name"] in ingame_names:
            continue
        people.append({"name": m["name"], "team": room["teams"].get(mp, ""), "ingame": False, "me": mp == pid})
    return {
        "id": n,
        "map": sc.get("map") or room["map"],
        "botList": bots,
        "bots": len(bots),
        "state": room["state"],
        "error": room.get("error", ""),
        "port": web,
        "owner": name_of(room["owner"]),
        "isOwner": bool(pid) and room["owner"] == pid,
        "canControl": bool(pid) and can_control(n, pid),
        "myTeam": room["teams"].get(pid, "") if pid else "",
        "maxDiff": MAX_DIFF,
        "people": people,
        "score": sc.get("teams", {}),
    }


MAX_DIFF = 2  # hai đội lệch tối đa 2 người (không tính bot)


def human_counts(room, skip_pid=""):
    """Số người thật mỗi đội (ở phòng chờ + trong game), không tính người skip_pid."""
    me = name_of(skip_pid) if skip_pid else None
    counts = {"CT": 0, "T": 0}
    for p in room_summary(room)["people"]:
        if p["team"] in counts and p["name"] != me:
            counts[p["team"]] += 1
    return counts


def auto_team(room, pid):
    """Xếp đội cho người mới vào: bên ít người hơn, bằng nhau thì bên trái (zSafety)."""
    c = human_counts(room, pid)
    return "T" if c["T"] < c["CT"] else "CT"


def list_rooms():
    with lock:
        return [room_summary(r) for r in sorted(ROOMS.values(), key=lambda r: r["id"])]


def start_room(n):
    """Bật server phòng n (chạy trong thread). Docker Desktop đôi khi chưa mở UDP: down/up lại vài lần."""
    room = ROOMS[n]
    map_name, bots = room["map"], dict(room["bots"])
    try:
        d = room_dir(n)
        for sub in ("logs", "live"):
            os.makedirs(os.path.join(d, sub), exist_ok=True)
            os.chmod(os.path.join(d, sub), 0o777)  # container chạy user xashds (uid 1000) ghi vào đây
        # Bảng điểm cũ của lần chơi trước: xoá để sảnh không đọc nhầm
        for f in ("live/score.json",):
            try:
                os.remove(os.path.join(d, f))
            except OSError:
                pass
        write_room_json(n, map_name)
        # Bot thêm theo từng phe sau khi server lên (yb add_ct / add_t), nên quota ban đầu = 0
        with open(YAPB_CFG) as f:
            cfg = re.sub(r'^yb_quota ".*"', 'yb_quota "0"', f.read(), flags=re.M)
        # Số bot do chủ phòng quyết: không tự kick bot khi có người vào
        cfg = re.sub(r'^yb_autovacate ".*"', 'yb_autovacate "0"', cfg, flags=re.M)
        cfg = re.sub(r'^yb_kick_after_player_connect ".*"', 'yb_kick_after_player_connect "0"', cfg, flags=re.M)
        with open(os.path.join(d, "yapb.cfg"), "w") as f:
            f.write(cfg)
        _, udp = ports(n)
        ok = False
        for attempt in range(1, 5):
            compose(n, "down", map_name=map_name)
            time.sleep(attempt * 2)
            r = compose(n, "up", "-d", map_name=map_name)
            if r.returncode != 0:
                log(f"phòng {n}: compose up lỗi: {r.stderr.strip()[-300:]}")
                break
            time.sleep(4)
            if has_udp(udp):
                ok = True
                break
            log(f"phòng {n}: UDP {udp} chưa mở, thử lại ({attempt})")
        if ok and (bots["CT"] or bots["T"]):
            time.sleep(4)  # chờ server nạp map xong
            for team in ("CT", "T"):
                for _ in range(bots[team]):
                    send_line(n, f"yb add_{team.lower()}")
                    time.sleep(0.3)
        with lock:
            if n in ROOMS:
                ROOMS[n]["state"] = "playing" if ok else "waiting"
                ROOMS[n]["error"] = "" if ok else "Không bật được server, thử lại"
                ROOMS[n]["started"] = ROOMS[n]["last_human"] = time.time()
        log(f"phòng {n}: {'đã bật' if ok else 'bật lỗi'} (map {map_name}, bot zSafety {bots['CT']}, Scambodia {bots['T']})")
    except Exception as e:  # noqa: BLE001
        log(f"phòng {n}: lỗi khi bật: {e}")
        with lock:
            if n in ROOMS:
                ROOMS[n]["state"] = "waiting"
                ROOMS[n]["error"] = "Không bật được server"


def stop_room(n, delete=False):
    compose(n, "down")
    with lock:
        if n in ROOMS:
            if delete:
                ROOMS.pop(n)
            else:
                ROOMS[n]["state"] = "waiting"
    log(f"phòng {n}: đã tắt server{' và xoá phòng' if delete else ''}")


def new_room(n, owner, map_name, bots=None, state="waiting"):
    # bots: số bot từng phe, chủ phòng thêm ở phòng chờ
    return {"id": n, "owner": owner, "map": map_name, "bots": bots or {"CT": 0, "T": 0}, "state": state, "members": {},
            "teams": {}, "entering": {}, "created": time.time(), "error": "", "started": time.time(),
            "last_human": time.time()}


def recover():
    """Sảnh khởi động lại: nhận lại các phòng có server đang chạy."""
    running = docker_running()
    for n in range(1, MAX_ROOMS + 1):
        if container(n) not in running:
            continue
        owner = ""
        try:
            with open(os.path.join(room_dir(n), "owner")) as f:
                owner = f.read().strip()
        except OSError:
            pass
        try:
            with open(os.path.join(room_dir(n), "room.json")) as f:
                map_name = json.load(f).get("map", "de_dust2")
        except (OSError, ValueError):
            map_name = "de_dust2"
        ROOMS[n] = new_room(n, owner, map_name, None, "playing")
        log(f"phòng {n}: nhận lại server đang chạy (map {map_name})")


def room_empty(room):
    """Không còn người thật: không ai ở phòng chờ, không ai trong game, không ai đang vào game."""
    now = time.time()
    prune(room)
    if room["members"] or room["state"] == "starting":
        return False
    if room["state"] == "playing":
        n = room["id"]
        if any(not p.get("bot") for p in read_score(n).get("players", [])):
            room["last_human"] = now
        if now - room.get("last_human", 0) < SEEN_GRACE:
            return False
        if any(now - t < ENTER_GRACE for t in room["entering"].values()):
            return False
    return True


def watch():
    """Canh UDP, tắt / xoá phòng trống. Chạy nền mãi."""
    while True:
        time.sleep(5)
        try:
            with lock:
                rooms = [(r["id"], r["state"]) for r in ROOMS.values()]
            for n, state in rooms:
                room = ROOMS.get(n)
                if not room:
                    continue
                if state == "playing":
                    _, udp = ports(n)
                    if not has_udp(udp):
                        time.sleep(5)
                        if not has_udp(udp) and ROOMS.get(n, {}).get("state") == "playing":
                            log(f"phòng {n}: mất UDP {udp}, khởi động lại")
                            with lock:
                                room["state"] = "starting"
                            start_room(n)
                            continue
                with lock:
                    empty = room_empty(room)
                if empty:
                    log(f"phòng {n}: không còn người chơi, tắt và xoá")
                    if state == "playing":
                        stop_room(n, delete=True)
                    else:
                        with lock:
                            ROOMS.pop(n, None)
        except Exception as e:  # noqa: BLE001 - không để vòng canh dừng
            log(f"watch lỗi: {e}")


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass

    def send_json(self, code, data):
        body = json.dumps(data, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def send_pack(self, name, head=False):
        """Gói game: hỗ trợ HEAD (phiên bản = cỡ + ngày sửa) và Range 'bytes=N-' (tải tiếp)."""
        fp = os.path.join(PACK_DIR, name)
        if not os.path.isfile(fp):
            self.send_response(404)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        st = os.stat(fp)
        size, start = st.st_size, 0
        m = re.fullmatch(r"bytes=(\d+)-", self.headers.get("Range") or "")
        if m and 0 < int(m.group(1)) < size:
            start = int(m.group(1))
        self.send_response(206 if start else 200)
        self.send_header("Content-Type", "application/zip")
        self.send_header("Content-Length", str(size - start))
        self.send_header("Last-Modified", email.utils.formatdate(st.st_mtime, usegmt=True))
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Cache-Control", "no-cache")
        if start:
            self.send_header("Content-Range", f"bytes {start}-{size - 1}/{size}")
        self.end_headers()
        if head:
            return
        try:
            with open(fp, "rb") as f:
                f.seek(start)
                shutil.copyfileobj(f, self.wfile, 1 << 20)
        except (BrokenPipeError, ConnectionResetError):
            pass  # người chơi vào trận / đóng tab giữa chừng

    def send_extension(self):
        """Extension giữ gói game (thư mục extension/), nén zip tại chỗ để người chơi tải về cài."""
        buf = io.BytesIO()
        src = os.path.join(ROOT, "extension")
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
            for name in sorted(os.listdir(src)):
                if not name.startswith("."):
                    z.write(os.path.join(src, name), f"zstrike-extension/{name}")
        body = buf.getvalue()
        self.send_response(200)
        self.send_header("Content-Type", "application/zip")
        self.send_header("Content-Disposition", 'attachment; filename="zstrike-extension.zip"')
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_HEAD(self):
        m = re.fullmatch(r"/packs/([\w.-]+)", self.path.split("?")[0])
        if m and m.group(1) in PACK_NAMES:
            return self.send_pack(m.group(1), head=True)
        self.send_response(404)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        path = self.path.split("?")[0]
        if (m := re.fullmatch(r"/packs/([\w.-]+)", path)) and m.group(1) in PACK_NAMES:
            return self.send_pack(m.group(1))
        if path == "/zstrike-extension.zip":
            return self.send_extension()
        if path in ("/", "/index.html", "/bridge.html", "/packs.js"):
            name = path.lstrip("/") or "index.html"
            # packs.js dùng chung với extension, bản gốc nằm ở extension/
            with open(os.path.join(ROOT, "extension" if name == "packs.js" else "lobby", name), "rb") as f:
                body = f.read()
            self.send_response(200)
            self.send_header("Content-Type", ("text/javascript" if name.endswith(".js") else "text/html") + "; charset=utf-8")
            self.send_header("Cache-Control", "no-store" if name == "index.html" else "no-cache")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        elif m := re.fullmatch(r"/maps/([a-z0-9_]+)\.(png|jpg)", path):
            img = os.path.join(MAPS_IMG, f"{m.group(1)}.{m.group(2)}")
            if not os.path.isfile(img):
                return self.send_json(404, {"error": "không có ảnh"})
            with open(img, "rb") as f:
                body = f.read()
            self.send_response(200)
            self.send_header("Content-Type", "image/png" if m.group(2) == "png" else "image/jpeg")
            self.send_header("Cache-Control", "public, max-age=3600")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        elif m := re.fullmatch(r"/api/profile/([0-9a-f]{32})", path):
            prof = load_players().get(m.group(1))
            if prof:
                self.send_json(200, {"id": m.group(1), "name": prof["name"]})
            else:
                self.send_json(404, {"error": "Chưa có hồ sơ"})
        elif path == "/api/rooms":
            self.send_json(200, {"rooms": list_rooms(), "max": MAX_ROOMS, "maps": MAPS})
        else:
            self.send_json(404, {"error": "không có"})

    def do_POST(self):
        length = int(self.headers.get("Content-Length") or 0)
        try:
            body = json.loads(self.rfile.read(min(length, 4096)) or b"{}")
        except ValueError:
            body = {}
        if not isinstance(body, dict):
            body = {}
        pid = str(body.get("pid") or "")
        valid = bool(re.fullmatch(r"[0-9a-f]{32}", pid)) and pid in load_players()
        path = self.path

        if path == "/api/profile":
            prof, err = save_profile(body.get("id"), body.get("name"))
            return self.send_json(200, prof) if prof else self.send_json(400 if "hợp lệ" in err or "ký tự" in err else 409, {"error": err})
        if path == "/api/settings":
            prof = load_players().get(pid) if valid else None
            return self.send_json(200, {"settings": (prof or {}).get("settings")})
        if path == "/api/settings/save":
            ok = valid and isinstance(body.get("settings"), dict) and save_settings(pid, body["settings"])
            return self.send_json(200 if ok else 400, {"ok": bool(ok)})

        # Tạo phòng chờ (chưa bật server)
        if path == "/api/rooms":
            if not valid:
                return self.send_json(400, {"error": "Cần tạo hồ sơ trước"})
            map_name = body.get("map")
            if map_name not in MAPS:
                return self.send_json(400, {"error": "Map không hợp lệ"})
            with lock:
                free = [n for n in range(1, MAX_ROOMS + 1) if n not in ROOMS]
                if not free:
                    return self.send_json(409, {"error": f"Đã đủ {MAX_ROOMS} phòng"})
                n = free[0]
                ROOMS[n] = new_room(n, pid, map_name)
                ROOMS[n]["members"][pid] = {"name": name_of(pid), "seen": time.time()}
                ROOMS[n]["teams"][pid] = "CT"  # chủ phòng: bên trái
            os.makedirs(room_dir(n), exist_ok=True)
            with open(os.path.join(room_dir(n), "owner"), "w") as f:
                f.write(pid)
            log(f"phòng {n}: {name_of(pid)} tạo phòng chờ (map {map_name})")
            return self.send_json(201, {"id": n})

        m = re.fullmatch(r"/api/rooms/(\d+)/(\w+)", path)
        if not m:
            return self.send_json(404, {"error": "không có"})
        n, action = int(m.group(1)), m.group(2)
        room = ROOMS.get(n)
        if not room:
            return self.send_json(404, {"error": "Phòng không còn"})

        if action == "perm":
            return self.send_json(200, {"admin": can_control(n, pid), "owner": room["owner"] == pid})
        if action == "cmd":
            if not can_control(n, pid):
                return self.send_json(403, {"error": "Chỉ chủ phòng hoặc admin mới dùng được"})
            err = room_command(n, str(body.get("action") or ""), body.get("arg"))
            if not err and body.get("action") == "map":
                room["map"] = body.get("arg")
            return self.send_json(400 if err else 200, {"error": err} if err else {"ok": True})
        if not valid:
            return self.send_json(400, {"error": "Cần tạo hồ sơ trước"})

        # Ở phòng chờ: tín hiệu 2 giây/lần, trả về thông tin phòng
        if action == "join":
            with lock:
                if room["teams"].get(pid) not in ("CT", "T"):
                    room["teams"][pid] = auto_team(room, pid)  # vào phòng là có đội, tự cân bằng
                room["members"][pid] = {"name": name_of(pid), "seen": time.time()}
                return self.send_json(200, room_summary(room, pid))
        if action == "leave":
            with lock:
                room["members"].pop(pid, None)
                gone = room["state"] == "waiting" and room_empty(room)
                if gone:
                    ROOMS.pop(n, None)
            if gone:
                log(f"phòng {n}: không còn ai, xoá phòng chờ")
            return self.send_json(200, {"ok": True})
        # Bấm Vào trận: giữ chỗ trong lúc tải game (ENTER_GRACE)
        if action == "enter":
            with lock:
                room["entering"][pid] = time.time()
            return self.send_json(200, {"ok": True})
        if action == "team":
            team = body.get("team")
            if team not in ("CT", "T"):
                return self.send_json(400, {"error": "Đội không hợp lệ"})
            with lock:
                c = human_counts(room, pid)
                other = "T" if team == "CT" else "CT"
                if c[team] + 1 - c[other] > MAX_DIFF:
                    return self.send_json(409, {"error": f"Không đổi được: hai đội sẽ lệch quá {MAX_DIFF} người"})
                room["teams"][pid] = team
                room["members"][pid] = {"name": name_of(pid), "seen": time.time()}
                return self.send_json(200, room_summary(room, pid))

        # Chủ phòng / admin
        if not can_control(n, pid):
            return self.send_json(403, {"error": "Chỉ chủ phòng hoặc admin mới làm được"})
        if action == "config":
            if room["state"] != "waiting":
                return self.send_json(409, {"error": "Đang trong trận: đổi map trong game (phím M)"})
            with lock:
                if body.get("map") in MAPS:
                    room["map"] = body["map"]
                return self.send_json(200, room_summary(room, pid))
        # Thêm / bớt 1 bot của 1 phe. Đang chờ: đổi số bot; đang chơi: gửi lệnh vào server.
        if action == "bot":
            team, delta = body.get("team"), body.get("delta")
            if team not in ("CT", "T") or delta not in (1, -1):
                return self.send_json(400, {"error": "Yêu cầu không hợp lệ"})
            if room["state"] == "playing":
                err = room_command(n, f"{'add' if delta > 0 else 'kick'}_{team.lower()}", None)
                if err:
                    return self.send_json(400, {"error": err})
                time.sleep(0.8)  # chờ bảng điểm cập nhật
            elif room["state"] == "waiting":
                with lock:
                    total = room["bots"]["CT"] + room["bots"]["T"]
                    if delta > 0 and total >= 15:
                        return self.send_json(409, {"error": "Tối đa 15 bot (server 16 chỗ)"})
                    room["bots"][team] = max(0, room["bots"][team] + delta)
            else:
                return self.send_json(409, {"error": "Đang bật server, đợi chút"})
            with lock:
                return self.send_json(200, room_summary(room, pid))
        if action == "start":
            with lock:
                if room["state"] != "waiting":
                    return self.send_json(409, {"error": "Phòng đã bắt đầu"})
                room["state"] = "starting"
                room["error"] = ""
            threading.Thread(target=start_room, args=(n,), daemon=True).start()
            log(f"phòng {n}: bắt đầu trận (map {room['map']})")
            return self.send_json(202, {"ok": True})
        if action == "stop":
            if room["state"] == "waiting":
                with lock:
                    ROOMS.pop(n, None)
                log(f"phòng {n}: chủ phòng xoá phòng chờ")
                return self.send_json(200, {"ok": True, "deleted": True})
            threading.Thread(target=stop_room, args=(n,), daemon=True).start()
            return self.send_json(202, {"ok": True})
        return self.send_json(404, {"error": "không có"})


def main():
    recover()
    threading.Thread(target=watch, daemon=True).start()
    log(f"sảnh chạy ở cổng {LOBBY_PORT}, tối đa {MAX_ROOMS} phòng")
    ThreadingHTTPServer(("0.0.0.0", LOBBY_PORT), Handler).serve_forever()


if __name__ == "__main__":
    main()
