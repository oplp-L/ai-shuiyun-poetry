# -*- coding: utf-8 -*-
"""模拟火山方舟接口，用于验证在线链路（不消耗真实额度）。

用法：python tools/mock_ark.py [--port 9999] [--mode ok|slow|error|badjson]
  ok      正常返回诗句和一张 PNG 底图
  slow    故意慢 40 秒（触发写诗/生图超时降级）
  error   返回 500
  badjson 返回无法解析的内容

把 config.json 的 ark.baseUrl 改为 http://127.0.0.1:9999/api/v3 即可对接。
"""
import argparse
import base64
import io
import json
import struct
import threading
import time
import zlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

MODE = "ok"


def make_png(width=600, height=400, color=(30, 70, 110)):
    """生成一张纯色渐变 PNG（不依赖 Pillow）。"""
    raw = bytearray()
    for y in range(height):
        raw.append(0)  # filter type 0
        for x in range(width):
            r = min(255, color[0] + int(40 * y / height))
            g = min(255, color[1] + int(50 * x / width))
            b = min(255, color[2] + int(60 * (x + y) / (width + height)))
            raw.extend((r, g, b))

    def chunk(tag, data):
        return (struct.pack(">I", len(data)) + tag + data
                + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF))

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return (b"\x89PNG\r\n\x1a\n"
            + chunk(b"IHDR", ihdr)
            + chunk(b"IDAT", zlib.compress(bytes(raw), 6))
            + chunk(b"IEND", b""))


PNG_BYTES = make_png()


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        print("[mock] " + (fmt % args))

    def _json(self, obj, status=200):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.startswith("/img/"):
            self.send_response(200)
            self.send_header("Content-Type", "image/png")
            self.send_header("Content-Length", str(len(PNG_BYTES)))
            self.end_headers()
            self.wfile.write(PNG_BYTES)
        else:
            self._json({"ok": True, "mode": MODE})

    def do_POST(self):
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length) if length else b"{}"
        try:
            payload = json.loads(raw.decode("utf-8"))
        except Exception:
            payload = {}

        if MODE == "slow":
            time.sleep(40)
        if MODE == "error":
            self._json({"error": {"message": "mock upstream error", "type": "server_error"}}, 500)
            return

        if self.path.endswith("/chat/completions"):
            if MODE == "badjson":
                content = "这不是 JSON，只是随口一说"
            else:
                # 支持藏头：从 user 消息里抓「“X、Y”」
                import re
                user_msg = ""
                for msg in payload.get("messages", []):
                    if msg.get("role") == "user":
                        user_msg = msg.get("content") or ""
                m = re.search(r"“(.*?)”这", user_msg)
                acrostic = m.group(1).split("、") if m else []
                lines = ["一江春水向东流", "两岸风烟入眼中", "少年心事如潮涌", "不肯低头过乱峰"]
                if acrostic:
                    lines = [acrostic[i] + lines[i][1:] if i < len(acrostic) else lines[i]
                             for i in range(len(lines))]
                content = json.dumps({
                    "title": "观澜",
                    "lines": lines,
                    "comment": "// 以“水”为题，mock 引擎所赠",
                    "tone": "清朗",
                    "note": "上上签" if "note" in user_msg else None,
                }, ensure_ascii=False)
            self._json({
                "id": "mock-chat-1",
                "model": payload.get("model", "mock"),
                "choices": [{"index": 0, "message": {"role": "assistant", "content": content},
                             "finish_reason": "stop"}],
                "usage": {"prompt_tokens": 120, "completion_tokens": 80, "total_tokens": 200},
            })
            return

        if self.path.endswith("/images/generations"):
            if MODE == "badjson":
                self._json({"data": []})
                return
            host = self.headers.get("Host") or "127.0.0.1:9999"
            self._json({
                "model": payload.get("model", "mock"),
                "created": int(time.time()),
                "data": [{
                    "url": "http://%s/img/mock-%d.png" % (host, int(time.time())),
                    "size": payload.get("size", "1872x1248"),
                }],
            })
            return

        self._json({"error": "unknown path " + self.path}, 404)


def main():
    global MODE
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=9999)
    parser.add_argument("--mode", default="ok", choices=["ok", "slow", "error", "badjson"])
    args = parser.parse_args()
    MODE = args.mode
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    server.daemon_threads = True
    print("mock 方舟已启动 http://127.0.0.1:%d/api/v3  模式=%s" % (args.port, MODE))
    server.serve_forever()


if __name__ == "__main__":
    main()
