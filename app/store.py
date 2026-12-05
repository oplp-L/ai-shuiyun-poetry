# -*- coding: utf-8 -*-
"""作品存储：SQLite 记作品元数据，文件存底图和卡片 PNG。"""
import json
import os
import sqlite3
import threading
import time

from . import settings

_DB_LOCK = threading.Lock()
_CONN = None


def _connect():
    global _CONN
    if _CONN is None:
        path = os.path.join(settings.DATA_DIR, "shuiyun.db")
        os.makedirs(settings.DATA_DIR, exist_ok=True)
        _CONN = sqlite3.connect(path, check_same_thread=False)
        _CONN.row_factory = sqlite3.Row
        _CONN.execute(
            """
            CREATE TABLE IF NOT EXISTS works (
                id TEXT PRIMARY KEY,
                serial INTEGER UNIQUE,
                keyword TEXT,
                name TEXT,
                style TEXT,
                mode TEXT,
                poem TEXT,
                bg_mode TEXT,
                image_file TEXT,
                card_file TEXT,
                card_serial INTEGER,
                created_at REAL,
                ip TEXT
            )
            """
        )
        _CONN.execute(
            "CREATE TABLE IF NOT EXISTS counters (name TEXT PRIMARY KEY, value INTEGER)"
        )
        _CONN.execute(
            "INSERT OR IGNORE INTO counters(name, value) VALUES('poem', 0)"
        )
        _CONN.commit()
    return _CONN


def next_serial():
    with _DB_LOCK:
        conn = _connect()
        conn.execute(
            "UPDATE counters SET value = value + 1 WHERE name = 'poem'"
        )
        row = conn.execute(
            "SELECT value FROM counters WHERE name = 'poem'"
        ).fetchone()
        conn.commit()
        return row["value"]


def current_serial():
    with _DB_LOCK:
        row = _connect().execute(
            "SELECT value FROM counters WHERE name = 'poem'"
        ).fetchone()
        return row["value"] if row else 0


def get_counter(name):
    with _DB_LOCK:
        row = _connect().execute(
            "SELECT value FROM counters WHERE name = ?", (name,)
        ).fetchone()
        return row["value"] if row else 0


def increment_counter(name):
    """通用计数器（生图张数等）。返回新值。"""
    with _DB_LOCK:
        conn = _connect()
        conn.execute(
            "INSERT OR IGNORE INTO counters(name, value) VALUES(?, 0)", (name,)
        )
        conn.execute(
            "UPDATE counters SET value = value + 1 WHERE name = ?", (name,)
        )
        row = conn.execute(
            "SELECT value FROM counters WHERE name = ?", (name,)
        ).fetchone()
        conn.commit()
        return row["value"]


def save_work(work):
    """写入/更新一条作品记录（dict）。poem 允许传 dict 或已编码的 JSON 字符串。"""
    poem_value = work.get("poem", {})
    if not isinstance(poem_value, str):
        poem_value = json.dumps(poem_value, ensure_ascii=False)
    with _DB_LOCK:
        conn = _connect()
        conn.execute(
            """
            INSERT INTO works (id, serial, keyword, name, style, mode, poem, bg_mode,
                               image_file, card_file, card_serial, created_at, ip)
            VALUES (:id, :serial, :keyword, :name, :style, :mode, :poem, :bg_mode,
                    :image_file, :card_file, :card_serial, :created_at, :ip)
            ON CONFLICT(id) DO UPDATE SET
                poem=excluded.poem, bg_mode=excluded.bg_mode,
                image_file=excluded.image_file, card_file=excluded.card_file,
                card_serial=excluded.card_serial
            """,
            {
                "id": work["id"],
                "serial": work["serial"],
                "keyword": work.get("keyword", ""),
                "name": work.get("name", ""),
                "style": work.get("style", ""),
                "mode": work.get("mode", "poem"),
                "poem": poem_value,
                "bg_mode": work.get("bg_mode", "code"),
                "image_file": work.get("image_file"),
                "card_file": work.get("card_file"),
                "card_serial": work.get("card_serial", 0),
                "created_at": work.get("created_at", time.time()),
                "ip": work.get("ip", ""),
            },
        )
        conn.commit()


def decode_poem(value):
    """兼容读取：正常是一次编码的 JSON；历史数据可能有二次编码。"""
    if isinstance(value, dict):
        return value
    if not value:
        return {}
    try:
        first = json.loads(value)
    except (json.JSONDecodeError, TypeError):
        return {}
    if isinstance(first, str):
        try:
            return json.loads(first)
        except json.JSONDecodeError:
            return {}
    return first


def get_work(work_id):
    with _DB_LOCK:
        row = _connect().execute(
            "SELECT * FROM works WHERE id = ?", (work_id,)
        ).fetchone()
    return dict(row) if row else None


def get_work_by_serial(serial):
    with _DB_LOCK:
        row = _connect().execute(
            "SELECT * FROM works WHERE serial = ?", (serial,)
        ).fetchone()
    return dict(row) if row else None


def list_works(limit=40, since_serial=0):
    with _DB_LOCK:
        rows = _connect().execute(
            "SELECT * FROM works WHERE serial > ? ORDER BY serial DESC LIMIT ?",
            (since_serial, limit),
        ).fetchall()
    return [dict(row) for row in rows]


def keyword_stats(limit=12):
    with _DB_LOCK:
        rows = _connect().execute(
            "SELECT keyword, COUNT(*) AS n FROM works "
            "WHERE keyword != '' GROUP BY keyword ORDER BY n DESC, MAX(serial) DESC LIMIT ?",
            (limit,),
        ).fetchall()
    return [{"keyword": row["keyword"], "count": row["n"]} for row in rows]


def paths_for(work_id):
    return {
        "image": os.path.join(settings.DATA_DIR, "images", "%s.png" % work_id),
        "card": os.path.join(settings.DATA_DIR, "cards", "%s.png" % work_id),
        "thumb": os.path.join(settings.DATA_DIR, "cards", "%s_thumb.jpg" % work_id),
    }
