# -*- coding: utf-8 -*-
"""填写火山方舟 API Key 并当场测试连通。

双击「设置APIKey.bat」运行即可，不用手工改 JSON。
"""
import json
import os
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from app import settings  # noqa: E402

def main():
    cfg = settings.load()
    current = (cfg["ark"].get("apiKey") or "").strip()
    print("=" * 60)
    print("  AI 水韵诗笺 · 接口配置")
    print("=" * 60)
    print()
    if current:
        print("当前已配置 Key：%s…%s" % (current[:4], current[-4:]))
    else:
        print("当前还没有配置 Key（服务会以演示模式运行）")
    print()
    print("请到火山方舟控制台 → API Key 管理 创建并复制 Key：")
    print("  https://ark.volcengine.com/region:cn-beijing/apiKey")
    print()
    print("把 Key 粘贴到下面后回车（直接回车表示不改动）：")
    try:
        key = input("API Key: ").strip()
    except (EOFError, KeyboardInterrupt):
        print("\n已取消")
        return
    if not key:
        print("未改动，退出。")
        return
    if len(key) < 20:
        print("这个 Key 看起来太短（一般 30 位以上），请确认后重试。")
        return
    cfg["ark"]["apiKey"] = key
    settings.save(cfg)
    print()
    print("已写入 config.json，正在测试连通…")
    print()

    # 用最小请求试探三个模型
    from app import ark
    health = ark.health(cfg)
    if health["ok"]:
        print("[文本模型] %s" % health["detail"])
    else:
        print("[文本模型] 失败：%s" % health["detail"])
        print("  排查：Key 是否复制完整、是否已开通 doubao-seed-2-1-lite-260915、账户是否实名与有余量")
    print()
    print("接下来可以在操作台点「接口自检」复核，或直接生成一首试试。")
    print("按回车关闭窗口…")
    try:
        input()
    except (EOFError, KeyboardInterrupt):
        pass


if __name__ == "__main__":
    main()
