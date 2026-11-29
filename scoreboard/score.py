"""Đọc log sự kiện của server CS (cstrike/logs/*.log) và ghi bảng điểm ra score.json.

Chạy nền trong container của mỗi phòng (server/entrypoint.sh).
Chỉ dùng thư viện chuẩn. Trang web đọc /live/score.json để vẽ bảng điểm (phím Tab).
"""

import glob
import json
import os
import re
import time

LOG_DIR = os.environ.get("LOG_DIR", "/logs")
OUT = os.environ.get("OUT", "/out/score.json")
INTERVAL = float(os.environ.get("INTERVAL", "0.3"))

# "Tên<userid><steamid><TEAM>"
P = r'"(?P<{0}>.+?)<(?P<{0}_id>-?\d+)><(?P<{0}_sid>[^>]*)><(?P<{0}_team>[^>]*)>"'
RE_PREFIX = re.compile(r"^L \d\d/\d\d/\d{4} - \d\d:\d\d:\d\d: ")
RE_KILL = re.compile(P.format("k") + r" killed " + P.format("v") + r' with "(?P<w>[^"]*)"')
RE_SUICIDE = re.compile(P.format("p") + r" committed suicide with")
RE_JOIN = re.compile(P.format("p") + r' joined team "(?P<t>[^"]+)"')
RE_ENTER = re.compile(P.format("p") + r" entered the game")
RE_LEAVE = re.compile(P.format("p") + r" disconnected")
RE_NAME = re.compile(P.format("p") + r' changed name to "(?P<n>[^"]+)"')
RE_TEAMSCORE = re.compile(r'Team "(?P<t>[^"]+)" scored "(?P<s>-?\d+)"')
RE_MAP = re.compile(r'(?:Started map|Loading map) "(?P<m>[^"]+)"')
RE_RESTART = re.compile(r'World triggered "(?:Restart_Round_|Game_Commencing)')
# Kết thúc hiệp: Team "CT" triggered "CTs_Win" (CT "3") (T "5")  /  World triggered "Round_Draw"
RE_ROUNDWIN = re.compile(r'Team "(?P<t>[^"]+)" triggered "(?P<r>[^"]+)" \(CT "(?P<ct>\d+)"\) \(T "(?P<tt>\d+)"\)')
RE_ROUNDDRAW = re.compile(r'World triggered "Round_Draw"')
RE_ROUNDSTART = re.compile(r'World triggered "Round_Start"')

TEAM = {"CT": "CT", "TERRORIST": "T", "T": "T", "SPECTATOR": "SPEC"}


def team_of(raw):
    return TEAM.get(raw.upper(), "")


def parse(lines):
    players = {}  # userid -> dict
    score = {"CT": 0, "T": 0}
    current_map = ""
    # Kết quả hiệp gần nhất, id tăng dần: trang web hiện thông báo thắng/thua khi id đổi.
    last_round = {"id": 0, "winner": "", "reason": ""}

    def get(uid, name, raw_team="", sid=""):
        # alive: còn sống trong hiệp hiện tại (thanh 2 phe trên đỉnh màn hình). Mới vào: chờ hiệp sau.
        p = players.setdefault(uid, {"name": name, "team": "", "kills": 0, "deaths": 0, "frags": 0, "bot": False,
                                     "alive": False})
        p["name"] = name
        if "BOT" in sid:  # bot YaPB: steamid "BOT" / "ID_BOT"
            p["bot"] = True
        t = team_of(raw_team)
        if t:
            p["team"] = t
        return p

    for line in lines:
        line = RE_PREFIX.sub("", line.strip())
        if m := RE_MAP.search(line):
            current_map = m["m"]
            players.clear()
            score = {"CT": 0, "T": 0}
        elif RE_RESTART.search(line):
            for p in players.values():
                p.update(kills=0, deaths=0, frags=0)
            score = {"CT": 0, "T": 0}
        elif RE_ROUNDSTART.search(line):
            # Đầu hiệp: ai đã vào đội đều hồi sinh
            for p in players.values():
                p["alive"] = p["team"] in ("T", "CT")
        elif m := RE_KILL.search(line):
            k = get(m["k_id"], m["k"], m["k_team"], m["k_sid"])
            v = get(m["v_id"], m["v"], m["v_team"], m["v_sid"])
            v["deaths"] += 1
            v["alive"] = False
            if k is v:
                k["frags"] -= 1
            elif k["team"] and k["team"] == v["team"]:
                k["frags"] -= 1  # bắn đồng đội
            else:
                k["kills"] += 1
                k["frags"] += 1
        elif m := RE_SUICIDE.search(line):
            p = get(m["p_id"], m["p"], m["p_team"])
            p["deaths"] += 1
            p["frags"] -= 1
            p["alive"] = False
        elif m := RE_JOIN.search(line):
            p = get(m["p_id"], m["p"], "", m["p_sid"])
            p["team"] = team_of(m["t"])
            p["alive"] = False  # đổi / vào đội giữa hiệp: hồi sinh ở hiệp sau
        elif m := RE_ENTER.search(line):
            get(m["p_id"], m["p"], m["p_team"], m["p_sid"])
        elif m := RE_NAME.search(line):
            get(m["p_id"], m["n"], m["p_team"])
        elif m := RE_LEAVE.search(line):
            players.pop(m["p_id"], None)
        elif m := RE_ROUNDWIN.search(line):
            last_round = {"id": last_round["id"] + 1, "winner": team_of(m["t"]), "reason": m["r"]}
            score = {"CT": int(m["ct"]), "T": int(m["tt"])}
        elif RE_ROUNDDRAW.search(line):
            last_round = {"id": last_round["id"] + 1, "winner": "DRAW", "reason": "Round_Draw"}
        elif m := RE_TEAMSCORE.search(line):
            t = team_of(m["t"])
            if t in score:
                score[t] = int(m["s"])

    return {
        "map": current_map,
        "teams": score,
        "players": sorted(players.values(), key=lambda p: (-p["frags"], p["deaths"], p["name"])),
        "round": last_round,
        "updated": int(time.time()),
    }


STATUS = os.path.join(LOG_DIR, "status.txt")  # watchdog ghi kết quả lệnh `status` mỗi 10 giây


def read_pings():
    """{tên: (ping, slot)} từ status.txt. Dòng: " 0  <score> <ping> ...<TAB><tên><TAB><địa chỉ>" (bot: ping "Bot")."""
    out = {}
    try:
        with open(STATUS, encoding="utf-8", errors="replace") as f:
            for line in f:
                parts = line.rstrip("\n").split("\t")
                if len(parts) < 3:
                    continue
                head = re.sub(r"^.*?\]\s?", "", parts[0]).split()
                if len(head) >= 3 and head[0].isdigit():
                    # ping: số (bot: "Bot"); slot + 1 = số thứ tự người chơi trong game
                    out[parts[-2].strip()] = (int(head[2]) if head[2].isdigit() else None, int(head[0]))
    except OSError:
        pass
    return out


MODELS = os.path.join(LOG_DIR, "models.txt")  # watchdog ghi "tên<TAB>model" (lệnh clientinfo)


def read_models():
    out = {}
    try:
        with open(MODELS, encoding="utf-8", errors="replace") as f:
            for line in f:
                name, _, model = line.rstrip("\n").partition("\t")
                if name and model:
                    out[name] = model.strip()
    except OSError:
        pass
    return out


def latest_log():
    files = glob.glob(os.path.join(LOG_DIR, "*.log"))
    return max(files, key=os.path.getmtime) if files else None


def main():
    last = None
    while True:
        try:
            path = latest_log()
            if path:
                stat = os.stat(path)
                try:
                    ping_m = os.stat(STATUS).st_mtime
                except OSError:
                    ping_m = 0
                try:
                    ping_m = (ping_m, os.stat(MODELS).st_mtime)
                except OSError:
                    pass
                key = (path, stat.st_size, stat.st_mtime, ping_m)
                if key != last:
                    with open(path, encoding="utf-8", errors="replace") as f:
                        data = parse(f)
                    pings = read_pings()
                    models = read_models()
                    for p in data["players"]:
                        if p["name"] in pings:
                            ping, slot = pings[p["name"]]
                            p["slot"] = slot
                            if ping is not None:
                                p["ping"] = ping
                        if p["name"] in models:
                            p["model"] = models[p["name"]]
                    tmp = OUT + ".tmp"
                    with open(tmp, "w", encoding="utf-8") as f:
                        json.dump(data, f, ensure_ascii=False)
                    os.replace(tmp, OUT)  # ghi nguyên tử, trang web không đọc phải file dở
                    last = key
        except Exception as e:  # noqa: BLE001 - không để container chết vì 1 dòng log lạ
            print("score error:", e, flush=True)
        time.sleep(INTERVAL)


if __name__ == "__main__":
    main()
