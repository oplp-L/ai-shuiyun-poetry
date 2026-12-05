# -*- coding: utf-8 -*-
"""本地服务：任务引擎 + HTTP 接口 + 静态页面，全部标准库实现。

页面入口：
- /        操作台（笔记本）
- /wall    作品墙（15.6 寸屏）
- /m       观众端（手机）

启动：python -m app.server [--port 8080] [--mock]
"""
import argparse
import faulthandler
import collections
import concurrent.futures
import json
import os
import socket
import sys
import threading
import time
import uuid

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

from . import ark, bank, settings, store

APP_VERSION = "v3.0"

STYLES = [
    # —— 国风系 ——
    {"id": "shuimo", "name": "写意水墨", "en": "INK WASH", "tagline": "宣纸晕染，远山孤舟，疏影横斜"},
    {"id": "xinjian", "name": "复古信笺", "en": "VINTAGE LETTER", "tagline": "泛黄信纸，邮戳干花，从前车马很慢"},
    {"id": "jianji", "name": "新中式极简", "en": "ZEN MINIMAL", "tagline": "一轮明月一只鸟，计白当黑"},
    {"id": "qinglv", "name": "只此青绿", "en": "AZURE GREEN", "tagline": "青绿山水，千里江山一卷中"},
    {"id": "dunhuang", "name": "敦煌飞天", "en": "DUNHUANG", "tagline": "大漠鎏金，壁画里的飞天"},
    {"id": "changan", "name": "长安古意", "en": "CHANG'AN", "tagline": "红墙金瓦，一梦回长安"},
    {"id": "bingxue", "name": "冰雪清冷", "en": "ICE & SNOW", "tagline": "雪落江天，寒梅映白绸"},
    {"id": "sakura", "name": "樱落春信", "en": "SAKURA", "tagline": "落樱如雨，一封春天的信"},
    # —— 电影/插画系 ——
    {"id": "dianying", "name": "古风电影感", "en": "CINEMATIC", "tagline": "黄昏薄雾，故事感的人物背影"},
    {"id": "qiuri", "name": "秋日暖调", "en": "AUTUMN FILM", "tagline": "银杏梧桐，胶片里的暖橘色"},
    {"id": "mengjing", "name": "梦境插画", "en": "DREAMSCAPE", "tagline": "水彩云海浮岛，治愈系星月"},
    {"id": "dongman", "name": "二次元动漫", "en": "ANIME", "tagline": "饱和天空与光柱，动漫名场面"},
    {"id": "aurora", "name": "极光之海", "en": "AURORA", "tagline": "极光垂落，海面生辉"},
    {"id": "startrail", "name": "星轨长河", "en": "STAR TRAILS", "tagline": "星轨为笔，长河为卷"},
    {"id": "galaxy", "name": "星河入江", "en": "GALAXY RIVER", "tagline": "银河落进江水，星光照进晚场"},
    {"id": "sunset", "name": "落日熔金", "en": "GOLDEN DUSK", "tagline": "落日熔金，暮云合璧"},
    # —— 赛博系 ——
    {"id": "guochao", "name": "赛博国潮", "en": "CYBER CHINA", "tagline": "霓虹古建叠影，金红国潮夜"},
    {"id": "neonrain", "name": "雨夜霓虹", "en": "NEON RAIN", "tagline": "城市雨夜，霓虹淌进江面"},
    {"id": "bithai", "name": "比特海", "en": "BIT OCEAN", "tagline": "赛博水粒子，霓虹里的浪漫"},
    {"id": "terminal", "name": "终端", "en": "TERMINAL", "tagline": "用命令行，输出一首诗"},
    {"id": "pixel", "name": "像素水世界", "en": "PIXEL LAKE", "tagline": "8-bit 的夜，游戏机里的湖"},
]

STYLE_IDS = {s["id"] for s in STYLES}

# ---------------------------------------------------------------------------
# 任务引擎
# ---------------------------------------------------------------------------


class TaskRegistry:
    """生成任务的内存登记表：状态、阶段、排队位置。"""

    def __init__(self):
        self._lock = threading.Lock()
        self._tasks = {}

    def new(self, task_id, ip, params):
        task = {
            "id": task_id,
            "ip": ip,
            "params": params,
            "status": "queued",     # queued writing painting composing done failed
            "stage_no": 0,          # 0 排队 1 写诗 2 作画 3 装帧
            "queue_pos": 0,
            "created_at": time.time(),
            "updated_at": time.time(),
            "result": None,
            "error": None,
            # 流式写诗的现场字段（观众端逐句上屏用）
            "title": "",
            "lines": [],
            "comment": None,
        }
        with self._lock:
            self._tasks[task_id] = task
        return task

    def get(self, task_id):
        with self._lock:
            task = self._tasks.get(task_id)
            if task:
                task = dict(task)
            return task

    def update(self, task_id, **fields):
        with self._lock:
            task = self._tasks.get(task_id)
            if not task:
                return
            task.update(fields)
            task["updated_at"] = time.time()

    def queue_pos(self, task_id):
        with self._lock:
            waiting = [t for t in self._tasks.values() if t["status"] in ("queued",)]
            waiting.sort(key=lambda t: t["created_at"])
            for index, task in enumerate(waiting):
                if task["id"] == task_id:
                    return index + 1
            return 0

    def cleanup(self, max_age=3600):
        with self._lock:
            now = time.time()
            stale = [tid for tid, t in self._tasks.items()
                     if now - t["created_at"] > max_age]
            for tid in stale:
                self._tasks.pop(tid, None)


TASKS = TaskRegistry()


class RateLimiter:
    """同一来源 10 分钟内最多生成 N 次。"""

    def __init__(self, max_events, window_sec):
        self.max_events = max_events
        self.window = window_sec
        self._lock = threading.Lock()
        self._hits = collections.defaultdict(collections.deque)

    def allow(self, key):
        now = time.time()
        with self._lock:
            dq = self._hits[key]
            while dq and now - dq[0] > self.window:
                dq.popleft()
            if len(dq) >= self.max_events:
                retry_after = int(self.window - (now - dq[0])) + 1
                return False, retry_after
            dq.append(now)
            return True, 0


def acrostic_ok(poem, name):
    """校验藏头：诗的前 len(name) 句首字是否依次等于名字的每个字。"""
    if not name or not poem:
        return True
    lines = poem.get("lines") or []
    need = min(len(name), len(lines))
    if need < len(name):
        return False
    return all(lines[i].startswith(name[i]) for i in range(need))


def style_ok(poem, name, poem_style):
    """按诗式校验：head 查首字、tail 查末字、mid/free 不强校验。"""
    if not name or not poem:
        return True
    lines = poem.get("lines") or []
    need = min(len(name), len(lines))
    if need < len(name):
        return False
    if poem_style == "head":
        return all(lines[i].startswith(name[i]) for i in range(need))
    if poem_style == "tail":
        return all(lines[i].endswith(name[i]) for i in range(need))
    return True


def run_with_timeout(fn, seconds, default):
    """在守护线程里执行 fn，seconds 秒内没返回就用 default。

    防止上游接口偶发挂死把整个生成流程卡住——daemon 线程挂了就挂了，主流程照常降级。
    """
    box = {}

    def runner():
        try:
            box["value"] = fn()
        except Exception as err:
            box["error"] = err

    t = threading.Thread(target=runner, daemon=True)
    t.start()
    t.join(seconds)
    if t.is_alive():
        return False, default
    if "error" in box:
        raise box["error"]
    return True, box["value"]


def run_task(task_id, cfg):
    """任务主体：写诗 → 作画 → 落库。每任务独立守护线程执行。"""
    TASK_GATE.acquire()
    try:
        _run_task_inner(task_id, cfg)
    finally:
        TASK_GATE.release()


def _run_task_inner(task_id, cfg):
    task = TASKS.get(task_id)
    if not task:
        return
    params = task["params"]
    keyword = params["keyword"]
    name = params["name"]
    style = params["style"]
    mode = params.get("mode", "poem")
    duet_words = None

    if mode == "qiuqian":
        keyword = bank.pick_qiuqian_keyword()
        name = ""
    elif mode == "duet":
        # 入参格式：keyword="词1 词2"，name="名1 名2"（名字可缺省）
        parts = [w.strip() for w in (keyword or "").split() if w.strip()]
        if len(parts) >= 2:
            duet_words = parts[:2]
            keyword = "%s × %s" % (duet_words[0], duet_words[1])
        else:
            duet_words = None
            mode = "poem"
            keyword = parts[0] if parts else ""
        names = [w.strip() for w in (name or "").split() if w.strip()]
        if names:
            name = " × ".join(names[:2])
        else:
            name = ""

    result = {
        "id": task_id,
        "serial": 0,
        "keyword": keyword,
        "name": name,
        "style": style,
        "mode": mode,
        "poem": None,
        "bg_mode": "code",
        "image_url": None,
        "fallback": False,
        "created_at": time.time(),
        "ip": task["ip"],
    }

    # ---- 写诗（流式：诗句边生成边推给观众端逐句上屏）----
    TASKS.update(task_id, status="writing", stage_no=1)

    def emit_live(kind, text):
        """把流式生成的诗实时写进任务登记表，并广播给各端。"""
        if not text:
            return
        with TASKS._lock:
            live = TASKS._tasks.get(task_id)
            if not live:
                return
            if kind == "title":
                live["title"] = text
            elif kind == "line":
                if text not in live["lines"]:
                    live["lines"].append(text)
            elif kind == "comment":
                live["comment"] = text
        BROADCASTER.publish({"type": "poem_line", "task_id": task_id, "kind": kind, "text": text})

    def reset_live():
        """藏头重试前清空已上屏的句子（观众端同步重置）。"""
        TASKS.update(task_id, title="", lines=[], comment=None)
        BROADCASTER.publish({"type": "poem_reset", "task_id": task_id})

    def push_whole(p):
        """非流式拿到的诗，一次性补推（观众端瞬间铺满）。"""
        if not p:
            return
        emit_live("title", p.get("title") or "")
        for line in p.get("lines", []):
            emit_live("line", line)
        emit_live("comment", p.get("comment") or "")

    poem = None
    last_candidate = None
    if ark.is_mock(cfg):
        time.sleep(2.2)  # 演示模式拟真延迟
        poem = bank.pick_fallback_poem(keyword)
        result["fallback"] = True
        emit_live("title", poem.get("title") or "水韵")
        for line in poem.get("lines", []):
            time.sleep(0.7)  # 演示模式逐句缓出，保持现场感
            emit_live("line", line)
        emit_live("comment", poem.get("comment") or "")
    else:
        poem_style = params.get("poem_style") or "free"
        wish = params.get("wish") or ""
        need_check = bool(name) and poem_style in ("head", "tail") and mode == "poem"
        attempts = 3 if need_check else 1
        for attempt in range(attempts):
            if attempt:
                reset_live()
            candidate = None
            try:
                ok_p, res_p = run_with_timeout(
                    lambda: ark.request_poem_stream(
                        cfg, keyword, name,
                        want_note=(mode == "qiuqian"),
                        duet_words=duet_words,
                        poem_style=poem_style,
                        wish=wish,
                        on_event=emit_live,
                    ),
                    cfg["ark"].get("poemTimeoutSec", 20) + 10,
                    None,
                )
                candidate = res_p if ok_p else None
                if not ok_p:
                    print("[poem] 流式写诗挂死/超时（第 %d 次），转非流式兜底" % (attempt + 1))
            except Exception as error:
                print("[poem] 流式写诗异常（第 %d 次）：%r" % (attempt + 1, error))
            if candidate is None:
                # 流式失败 → 非流式兜底一次；再不行就交给本地诗库
                try:
                    ok_p, res_p = run_with_timeout(
                        lambda: ark.request_poem(
                            cfg, keyword, name,
                            want_note=(mode == "qiuqian"),
                            duet_words=duet_words,
                            poem_style=poem_style,
                            wish=wish,
                        ),
                        cfg["ark"].get("poemTimeoutSec", 20) + 5,
                        None,
                    )
                    candidate = res_p if ok_p else None
                except Exception as error:
                    candidate = None
                if candidate:
                    push_whole(candidate)
            if candidate is None:
                break
            if not need_check or style_ok(candidate, name, poem_style):
                poem = candidate
                break
            print("[poem] %s 未成（第 %d 次），重试：%s" % (poem_style, attempt + 1, "/".join(candidate["lines"])))
            last_candidate = candidate  # 留作最后备选
        if poem is None and last_candidate:
            poem = last_candidate
            print("[poem] 藏头三次都未成，采用最接近的一次")
    if poem is None:
        poem = bank.pick_fallback_poem(keyword)
        result["fallback"] = True
        if not ark.is_mock(cfg):
            poem["comment"] = poem.get("comment") or "// 网络颠簸，这首先赠你，别介意"
            push_whole(poem)
    result["poem"] = poem
    tone = poem.get("tone") or ""

    # ---- 作画 ----
    TASKS.update(task_id, status="painting", stage_no=2)
    image_ok = False
    image_note = "演示模式，代码作画"
    if ark.is_mock(cfg):
        time.sleep(1.6)
    if not ark.is_mock(cfg):
        ark_cfg = cfg["ark"]
        budget = int(ark_cfg.get("imageBudgetImages") or 0)
        used = store.get_counter("images")
        if not ark_cfg.get("imageEnabled", True):
            image_note = "已关闭 AI 生图（config: imageEnabled=false），使用代码作画"
        elif budget and used >= budget:
            image_note = "生图预算已用完（%d/%d 张），自动改用代码作画；可在 config.json 调整 imageBudgetImages" % (used, budget)
        if image_note == "演示模式，代码作画":
            paths = store.paths_for(task_id)
            started = time.time()
            imagery = (poem.get("lines") or [""])[0] or None

            def _gen():
                return ark.request_image(
                    cfg, style, keyword, tone, paths["image"], imagery=imagery
                )

            ok_i, res_i = run_with_timeout(
                _gen,
                cfg["ark"].get("imageTimeoutSec", 30) + 8,
                (False, "生图挂死/超时，自动改用代码作画"),
            )
            image_ok, image_note = (res_i if ok_i else (False, res_i))
            if image_ok:
                store.increment_counter("images")
            print("[image] %s ok=%s %.1fs %s" % (task_id, image_ok, time.time() - started, image_note))

    result["bg_mode"] = "ai" if image_ok else "code"
    result["image_url"] = "/image/%s.png?v=1" % task_id if image_ok else None
    if not image_ok and not ark.is_mock(cfg):
        result["image_note"] = image_note
        global LAST_IMAGE_NOTE
        LAST_IMAGE_NOTE = image_note

    # ---- 装帧收尾 ----
    TASKS.update(task_id, status="composing", stage_no=3)
    serial = store.next_serial()
    result["serial"] = serial
    result["counter_text"] = "你是今日第 %d 位诗人" % serial
    result["commit_label"] = cfg["event"]["commitLabel"]
    result["date"] = cfg["event"]["date"]
    result["title_line"] = cfg["event"]["title"]

    store.save_work({
        "id": task_id,
        "serial": serial,
        "keyword": keyword,
        "name": name,
        "style": style,
        "mode": mode,
        "poem": poem,
        "bg_mode": result["bg_mode"],
        "image_file": paths_for_image(task_id) if image_ok else None,
        "card_file": None,
        "card_serial": 0,
        "created_at": result["created_at"],
        "ip": task["ip"],
    })

    result["card_url"] = None
    TASKS.update(task_id, status="done", stage_no=4, result=result)
    BROADCASTER.publish({"type": "work_created", "work": public_work(result)})

    # 后台清理一小时前的任务记录
    TASKS.cleanup()


def paths_for_image(task_id):
    return "images/%s.png" % task_id


def _thumb_url(work_id):
    """展示小图存在就给地址（作品墙/作品页用它，省流量）。"""
    if os.path.isfile(store.paths_for(work_id)["thumb"]):
        return "/thumb/%s.jpg" % work_id
    return None


def public_work(work_or_row):
    """把内部记录转成给页面的字段。"""
    if isinstance(work_or_row, dict) and "poem" in work_or_row and isinstance(work_or_row["poem"], dict):
        poem = work_or_row["poem"]
        card = work_or_row.get("card_file")
        return {
            "id": work_or_row["id"],
            "serial": work_or_row["serial"],
            "keyword": work_or_row.get("keyword", ""),
            "name": work_or_row.get("name", ""),
            "style": work_or_row.get("style", ""),
            "mode": work_or_row.get("mode", "poem"),
            "bg_mode": work_or_row.get("bg_mode", "code"),
            "poem": poem,
            "card_url": ("/card/%s.png?v=%d" % (work_or_row["id"], work_or_row.get("card_serial") or 1)) if card else None,
            "thumb_url": _thumb_url(work_or_row["id"]),
            "image_url": work_or_row.get("image_url"),
            "created_at": work_or_row.get("created_at", 0),
        }
    # sqlite 行
    row = dict(work_or_row)
    serial = row["serial"]
    return {
        "id": row["id"],
        "serial": serial,
        "keyword": row.get("keyword", ""),
        "name": row.get("name", ""),
        "style": row.get("style", ""),
        "mode": row.get("mode", "poem"),
        "bg_mode": row.get("bg_mode", "code"),
        "poem": store.decode_poem(row.get("poem")),
        "card_url": ("/card/%s.png?v=%d" % (row["id"], row.get("card_serial") or 1)) if row.get("card_file") else None,
        "thumb_url": _thumb_url(row["id"]),
        "counter_text": "你是今日第 %d 位诗人" % serial,
        "commit_label": ((CFG or {}).get("event") or {}).get("commitLabel", ""),
        "date": ((CFG or {}).get("event") or {}).get("date", ""),
        "created_at": row.get("created_at", 0),
    }


# ---------------------------------------------------------------------------
# SSE 广播
# ---------------------------------------------------------------------------


class Broadcaster:
    """把事件实时推给所有连着的页面（操作台、作品墙）。"""

    def __init__(self):
        self._lock = threading.Lock()
        self._clients = []

    def register(self):
        queue = collections.deque(maxlen=64)
        event = threading.Event()
        handle = (queue, event)
        with self._lock:
            self._clients.append(handle)
        return handle

    def unregister(self, handle):
        with self._lock:
            if handle in self._clients:
                self._clients.remove(handle)

    def publish(self, payload):
        line = "data: %s\n\n" % json.dumps(payload, ensure_ascii=False)
        with self._lock:
            clients = list(self._clients)
        for queue, event in clients:
            queue.append(line)
            event.set()


BROADCASTER = Broadcaster()


# ---------------------------------------------------------------------------
# 局域网地址
# ---------------------------------------------------------------------------


def local_ips():
    ips = []
    try:
        infos = socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET)
        for info in infos:
            ip = info[4][0]
            if ip and not ip.startswith("127.") and ip not in ips:
                ips.append(ip)
    except OSError:
        pass
    # 主出口地址排前面
    try:
        probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        probe.settimeout(0.5)
        probe.connect(("223.5.5.5", 80))
        primary = probe.getsockname()[0]
        probe.close()
        if primary in ips:
            ips.remove(primary)
        ips.insert(0, primary)
    except OSError:
        pass
    return ips


# ---------------------------------------------------------------------------
# HTTP 处理
# ---------------------------------------------------------------------------

CONTENT_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".svg": "image/svg+xml",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf",
    ".ico": "image/x-icon",
    ".txt": "text/plain; charset=utf-8",
}

RATE_LIMITER = None
CFG = None
LAST_HEALTH = {"mode": None, "ok": None, "detail": "尚未自检", "checked_at": 0}
LAST_IMAGE_NOTE = None  # 最近一次生图失败的原因（供操作台提示）


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "ShuiyunPoetry/" + APP_VERSION

    # ---- 基础工具 ----
    def log_message(self, fmt, *args):
        sys.stdout.write("[http] " + (fmt % args) + "\n")

    def send_json(self, obj, status=200):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def send_error_json(self, code, message, extra=None):
        obj = {"ok": False, "error": message}
        if extra:
            obj.update(extra)
        self.send_json(obj, status=code)

    def read_body_json(self, max_len=64 * 1024):
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > max_len:
            return None
        raw = self.rfile.read(length)
        try:
            return json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            return None

    def serve_file(self, rel_path, cache_seconds=0):
        full = os.path.normpath(os.path.join(settings.WEB_DIR, rel_path))
        if not full.startswith(os.path.normpath(settings.WEB_DIR)):
            self.send_error_json(403, "非法路径")
            return
        if not os.path.isfile(full):
            self.send_error_json(404, "文件不存在：%s" % rel_path)
            return
        ext = os.path.splitext(full)[1].lower()
        ctype = CONTENT_TYPES.get(ext, "application/octet-stream")
        with open(full, "rb") as handle:
            blob = handle.read()
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(blob)))
        if cache_seconds:
            self.send_header("Cache-Control", "max-age=%d" % cache_seconds)
        else:
            self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(blob)

    def serve_data_file(self, subdir, filename, download_name=None, ctype=None):
        full = os.path.normpath(os.path.join(settings.DATA_DIR, subdir, os.path.basename(filename)))
        root = os.path.normpath(settings.DATA_DIR) + os.sep
        if not full.startswith(root) or not os.path.isfile(full):
            self.send_error_json(404, "文件不存在")
            return
        with open(full, "rb") as handle:
            blob = handle.read()
        if ctype is None:
            # 生图返回的其实是 JPEG，只是存成了 .png；按真实魔数标注，免得浏览器乱猜
            ctype = "image/jpeg" if blob[:3] == bytes([0xff, 0xd8, 0xff]) else "image/png"
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(blob)))
        self.send_header("Cache-Control", "max-age=3600")
        if download_name:
            self.send_header("Content-Disposition", 'attachment; filename="%s"' % download_name)
        self.end_headers()
        self.wfile.write(blob)

    # ---- GET ----
    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path
        query = parse_qs(parsed.query)

        try:
            if path == "/" or path == "/index.html":
                self.serve_file("console.html")
            elif path == "/wall":
                self.serve_file("wall.html")
            elif path == "/m" or path == "/m/":
                self.serve_file("mobile.html")
            elif path.startswith("/p/"):
                # 作品分享页：/p/<编号>，页面自己拉 /api/work/<编号>
                self.serve_file("poem.html")
            elif path == "/preview":
                self.serve_file("preview.html")
            elif path == "/selftest":
                self.serve_file("selftest.html")
            elif path == "/seed":
                self.serve_file("seed.html")
            elif path.endswith(".html"):
                # 通用工具页：web 目录下存在的任意 .html 直接可访问（qrtest/diag/jscheck/preview/seed/selftest…）
                cand = path.strip("/")
                if os.path.isfile(os.path.join(settings.WEB_DIR, cand)):
                    self.serve_file(cand)
                else:
                    self.send_error_json(404, "页面不存在：%s" % cand)

            elif path.startswith("/card/") and path.endswith(".png"):
                download = "download" in query
                self.serve_data_file("cards", path.split("/")[2],
                                     download_name="水韵诗笺.png" if download else None)
            elif path.startswith("/thumb/") and path.endswith(".jpg"):
                stem = os.path.splitext(path.split("/")[2])[0]
                self.serve_data_file("cards", stem + "_thumb.jpg", ctype="image/jpeg")
            elif path.startswith("/image/") and path.endswith(".png"):
                self.serve_data_file("images", path.split("/")[2])
            elif path.startswith("/css/") or path.startswith("/js/") or path.startswith("/fonts/") or path.startswith("/assets/"):
                # js/css 不缓存，改完代码刷新即生效；字体大文件缓存一天
                cache = 86400 if path.startswith("/fonts/") else 0
                self.serve_file(path.lstrip("/"), cache_seconds=cache)
            elif path == "/favicon.ico":
                self.serve_file("assets/favicon.svg")
            elif path == "/api/config":
                self.handle_api_config()
            elif path == "/api/task/":
                self.send_error_json(400, "缺少任务号")
            elif path.startswith("/api/task/"):
                self.handle_api_task(path.split("/")[3])
            elif path == "/api/works":
                self.handle_api_works(query)
            elif path.startswith("/api/work/"):
                try:
                    self.handle_api_work_by_serial(int(path.split("/")[3]))
                except ValueError:
                    self.send_error_json(400, "编号不合法")
            elif path == "/api/drift":
                self.handle_api_drift(query)
            elif path == "/api/stats":
                self.handle_api_stats()
            elif path == "/api/tasks":
                self.handle_api_tasks()
            elif path == "/api/events":
                self.handle_api_events()
            elif path == "/api/health":
                self.send_json({"ok": True, "health": LAST_HEALTH,
                                "mode": "mock" if ark.is_mock(CFG) else "online",
                                "image_note": LAST_IMAGE_NOTE})
            else:
                self.send_error_json(404, "未知路径：%s" % path)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as error:  # 兜底，保证线程不崩
            print("[http] GET %s 异常：%r" % (path, error))
            try:
                self.send_error_json(500, "服务器内部错误")
            except Exception:
                pass

    # ---- POST ----
    def do_POST(self):
        parsed = urlparse(self.path)
        path = parsed.path
        try:
            if path == "/api/create":
                self.handle_api_create()
            elif path == "/api/health" or path == "/api/health/test":
                self.handle_api_health_test()
            elif path.startswith("/api/upload-card/"):
                self.handle_api_upload_card(path.split("/")[3])
            elif path.startswith("/api/upload-thumb/"):
                self.handle_api_upload_thumb(path.split("/")[3])
            else:
                self.send_error_json(404, "未知接口：%s" % path)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as error:
            print("[http] POST %s 异常：%r" % (path, error))
            try:
                self.send_error_json(500, "服务器内部错误")
            except Exception:
                pass

    # ---- 各接口 ----
    def handle_api_config(self):
        self.send_json({
            "ok": True,
            "version": APP_VERSION,
            "mode": "mock" if ark.is_mock(CFG) else "online",
            "event": CFG["event"],
            "styles": STYLES,
            "ips": local_ips(),
            "publicAddr": (CFG.get("publicAddr") or "").strip(),
            "port": CFG["port"],
            "limits": {
                "keywordMax": CFG["limits"]["keywordMax"],
                "nameMax": CFG["limits"]["nameMax"],
            },
        })

    def handle_api_task(self, task_id):
        task = TASKS.get(task_id)
        if not task:
            self.send_error_json(404, "任务不存在或已过期")
            return
        payload = {
            "ok": True,
            "id": task["id"],
            "status": task["status"],
            "stage_no": task["stage_no"],
            "queue_pos": TASKS.queue_pos(task_id) if task["status"] == "queued" else 0,
            # 流式写诗的现场内容（观众端逐句上屏）
            "title": task.get("title") or "",
            "lines": list(task.get("lines") or []),
            "comment": task.get("comment"),
            "result": task["result"],
            "error": task["error"],
        }
        self.send_json(payload)

    def handle_api_work_by_serial(self, serial):
        row = store.get_work_by_serial(serial)
        if not row:
            self.send_error_json(404, "作品不存在")
            return
        self.send_json({"ok": True, "work": public_work(row)})

    def handle_api_works(self, query):
        limit = int((query.get("limit") or ["40"])[0])
        since = int((query.get("since") or ["0"])[0])
        rows = store.list_works(limit=limit, since_serial=since)
        works = [public_work(row) for row in rows]
        self.send_json({"ok": True, "works": works, "total": store.current_serial()})

    def handle_api_drift(self, query):
        """诗歌漂流瓶：随机捞起一首别人的诗（优先带卡片的）。"""
        exclude = (query.get("exclude") or [""])[0]
        rows = store.list_works(limit=200)
        pool = [row for row in rows if row["id"] != exclude]
        if not pool:
            self.send_json({"ok": True, "work": None})
            return
        with_card = [row for row in pool if row.get("card_file")]
        import random
        row = random.choice(with_card if with_card else pool)
        self.send_json({"ok": True, "work": public_work(row)})

    def handle_api_stats(self):
        self.send_json({
            "ok": True,
            "total": store.current_serial(),
            "keywords": store.keyword_stats(),
        })

    def handle_api_tasks(self):
        """活动任务计数（供操作台监视条）。"""
        counts = {"queued": 0, "writing": 0, "painting": 0, "composing": 0, "done": 0, "failed": 0}
        with TASKS._lock:
            for t in TASKS._tasks.values():
                if t["status"] in counts:
                    counts[t["status"]] += 1
        self.send_json({"ok": True, "counts": counts})

    def handle_api_events(self):
        self.close_connection = True
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Accel-Buffering", "no")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(b": hello\n\n")
        self.wfile.flush()
        handle = BROADCASTER.register()
        try:
            while True:
                queue, event = handle
                if not event.wait(timeout=15):
                    self.wfile.write(b": ping\n\n")
                    self.wfile.flush()
                    continue
                event.clear()
                while queue:
                    self.wfile.write(queue.popleft().encode("utf-8"))
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
            pass
        finally:
            BROADCASTER.unregister(handle)

    def handle_api_create(self):
        body = self.read_body_json()
        if body is None:
            self.send_error_json(400, "请求体不是合法 JSON")
            return

        mode = bank.sanitize_text(body.get("mode") or "poem", 12)
        if mode not in ("poem", "qiuqian", "duet"):
            mode = "poem"
        keyword = bank.sanitize_text(body.get("keyword") or "", CFG["limits"]["keywordMax"])
        name = bank.sanitize_text(body.get("name") or "", CFG["limits"]["nameMax"] + 9)  # 双人名最长 4+4+3
        style = bank.sanitize_text(body.get("style") or "moyun", 20)
        poem_style = bank.sanitize_text(body.get("poemStyle") or "free", 8)
        if poem_style not in ("free", "head", "tail", "mid"):
            poem_style = "free"
        wish = bank.sanitize_text(body.get("wish") or "", CFG["limits"].get("wishMax", 100))

        if mode == "poem" and not keyword:
            self.send_error_json(400, "写下一个词再开始")
            return
        if mode == "duet" and len([w for w in keyword.split() if w.strip()]) < 2:
            self.send_error_json(400, "双人合诗需要两个人各写一个词")
            return
        if style not in STYLE_IDS:
            self.send_error_json(400, "没有这个风格")
            return

        blocked = bank.find_blocked(keyword) or bank.find_blocked(name)
        if blocked:
            self.send_error_json(400, "换一个词试试？这个词我们不写")
            return

        ip = self.client_address[0]
        ok, retry_after = RATE_LIMITER.allow(ip)
        if not ok:
            self.send_error_json(429, "生成太频繁，%d 秒后再来" % retry_after)
            return

        task_id = uuid.uuid4().hex[:12]
        TASKS.new(task_id, ip, {
            "keyword": keyword, "name": name, "style": style, "mode": mode,
            "poem_style": poem_style, "wish": wish,
        })
        threading.Thread(target=run_task, args=(task_id, CFG), daemon=True).start()
        self.send_json({"ok": True, "id": task_id,
                        "queue_pos": TASKS.queue_pos(task_id)})

    def handle_api_health_test(self):
        global LAST_HEALTH
        result = ark.health(CFG)
        LAST_HEALTH = dict(result)
        LAST_HEALTH["checked_at"] = time.time()
        self.send_json({"ok": result["ok"], "health": LAST_HEALTH})

    def handle_api_upload_card(self, task_id):
        work = store.get_work(task_id)
        if not work:
            self.send_error_json(404, "作品不存在")
            return
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > 12 * 1024 * 1024:
            self.send_error_json(400, "图片大小异常")
            return
        signature = self.rfile.read(8)
        if signature[:4] != b"\x89PNG":
            self.send_error_json(400, "只接受 PNG")
            return
        rest = self.rfile.read(length - 8)
        paths = store.paths_for(task_id)
        os.makedirs(os.path.dirname(paths["card"]), exist_ok=True)
        with open(paths["card"], "wb") as handle:
            handle.write(signature + rest)
        row = store.get_work(task_id)
        new_card_serial = (row.get("card_serial") or 0) + 1
        row["card_file"] = "cards/%s.png" % task_id
        row["card_serial"] = new_card_serial
        store.save_work(row)
        public = public_work(store.get_work(task_id))
        BROADCASTER.publish({"type": "card_ready", "work": public})
        self.send_json({"ok": True, "card_url": public["card_url"]})

    def handle_api_upload_thumb(self, task_id):
        """展示用轻量图（JPEG）。作品墙/作品页/操作台显示它，PNG 只用于保存。"""
        work = store.get_work(task_id)
        if not work:
            self.send_error_json(404, "作品不存在")
            return
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > 2 * 1024 * 1024:
            self.send_error_json(400, "小图大小异常")
            return
        blob = self.rfile.read(length)
        if blob[:3] != b"\xff\xd8\xff":
            self.send_error_json(400, "只接受 JPEG")
            return
        paths = store.paths_for(task_id)
        os.makedirs(os.path.dirname(paths["thumb"]), exist_ok=True)
        with open(paths["thumb"], "wb") as handle:
            handle.write(blob)
        self.send_json({"ok": True, "thumb_url": "/thumb/%s.jpg" % task_id})


# ---------------------------------------------------------------------------
# 启动
# ---------------------------------------------------------------------------


def open_browser(url, cfg):
    path = (cfg.get("browser") or {}).get("path") or ""
    candidates = [path] if path else [
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        "/usr/bin/chromium", "/usr/bin/google-chrome",
    ]
    for candidate in candidates:
        if candidate and os.path.exists(candidate):
            try:
                os.system('start "" "%s" --new-window "%s"' % (candidate, url))
                return True
            except Exception:
                continue
    return False


class Server(ThreadingHTTPServer):
    daemon_threads = True

    def handle_error(self, request, client_address):
        # 手机锁屏、页面切走都会直接断连，这类不算错误，不打印堆栈
        error = sys.exc_info()[1]
        if isinstance(error, (ConnectionResetError, ConnectionAbortedError, BrokenPipeError)):
            return
        super().handle_error(request, client_address)


_DUMP_FILE = None

def _enable_stack_dump():
    """诊断：每 25 秒把所有线程堆栈写进 data/stack_dump.txt（排查卡死用）。"""
    global _DUMP_FILE
    import faulthandler as fh
    os.makedirs(settings.DATA_DIR, exist_ok=True)
    _DUMP_FILE = open(os.path.join(settings.DATA_DIR, "stack_dump.txt"), "a", encoding="utf-8")
    fh.dump_traceback_later(25, repeat=True, file=_DUMP_FILE)


def main():
    global CFG, RATE_LIMITER, TASK_GATE
    parser = argparse.ArgumentParser(description="AI 水韵诗笺 本地服务")
    parser.add_argument("--port", type=int, default=None)
    parser.add_argument("--mock", action="store_true", help="强制演示模式，不调用在线接口")
    parser.add_argument("--no-open", action="store_true", help="启动时不自动打开浏览器")
    args = parser.parse_args()

    try:
        if hasattr(sys.stdout, "reconfigure"):
            sys.stdout.reconfigure(errors="replace", line_buffering=True)
    except Exception:
        pass

    CFG = settings.load()
    _enable_stack_dump()
    if args.port:
        CFG["port"] = args.port
    if args.mock:
        CFG["mock"] = True

    RATE_LIMITER = RateLimiter(CFG["limits"]["perIpPer10Min"], 600)
    TASK_GATE = threading.BoundedSemaphore(CFG["limits"]["concurrency"])

    port = CFG["port"]
    try:
        httpd = Server(("0.0.0.0", port), Handler)
    except OSError as error:
        print("=" * 62)
        print("端口 %d 被占用（%s）。" % (port, error))
        print("如果服务已经在运行，直接打开浏览器访问即可，不用重复启动。")
        print("=" * 62)
        open_browser("http://localhost:%d/" % port, CFG)
        return

    ips = local_ips()
    mode = "演示模式" if ark.is_mock(CFG) else "在线模式"
    print("=" * 62)
    print("AI 水韵诗笺 %s · %s" % (APP_VERSION, mode))
    print("  操作台   http://localhost:%d/" % port)
    print("  作品墙   http://localhost:%d/wall" % port)
    print("  观众端   http://%s:%d/m   （手机连同一网络后访问）" % (ips[0] if ips else "本机IP", port))
    print("  数据目录 %s" % settings.DATA_DIR)
    print("  Ctrl+C 退出")
    print("=" * 62)

    if not args.no_open:
        open_browser("http://localhost:%d/" % port, CFG)

    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n收到退出信号，关闭服务")
        httpd.shutdown()


if __name__ == "__main__":
    main()
