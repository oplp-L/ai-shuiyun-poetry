# -*- coding: utf-8 -*-
"""配置：读取项目根目录的 config.json，缺的项用默认值补齐。"""
import copy
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB_DIR = os.path.join(ROOT, "web")
DATA_DIR = os.path.join(ROOT, "data")
CONFIG_PATH = os.path.join(ROOT, "config.json")

DEFAULTS = {
    "port": 8080,
    # 云服务器公网地址（如 "your-domain.com:8080"）。留空则二维码走局域网 IP（本机热点模式）。
    # 部署到轻量云后填公网 IP:端口，操作台/作品墙二维码会自动指向公网入口。
    "publicAddr": "",
    "ark": {
        "apiKey": "",
        "baseUrl": "https://ark.cn-beijing.volces.com/api/v3",
        "textModel": "doubao-seed-2-1-lite-260915",
        "imageModel": "doubao-seedream-5-0-flash-260915",
        # 3:2，总像素约 234 万，符合 6 寸明信片规格（约314dpi）
        "imageWidth": 1872,
        "imageHeight": 1248,
        "poemTimeoutSec": 20,
        "imageTimeoutSec": 30,
        # 写诗超过这个秒数还没回来，就先用关键词起跑生图，不再等诗
        "poemWaitSec": 8,
        # 生图开关与预算：imageEnabled=false 时全部用代码作画（零成本）；
        # imageBudgetImages 是本场生图张数上限（0 = 不限），超过自动换代码作画
        "imageEnabled": True,
        "imageBudgetImages": 240,
    },
    "event": {
        "title": "AI 水韵诗笺",
        "subtitle": "写下一个词，AI 替你写成一首关于水的诗",
        # 活动与主办信息：首页徽标、卡片邮票/邮戳/出品行、作品页落款都从这里取。
        # 留空的项目会自动不显示，所以什么都不填也能直接跑。
        "series": "校园主题活动",              # 活动名
        "school": "",                          # 学校名
        "schoolEn": "",                        # 学校英文名（邮戳第二行），留空显示 CAMPUS POST
        "college": "",                         # 学院名
        "date": "",                            # 活动日期，如 "2026.05.20"
        "commitLabel": "commit · AI 水韵诗笺",   # 卡片左下角落款标签
    },
    "limits": {
        "concurrency": 4,       # 同时进行的生成任务数
        "perIpPer10Min": 12,    # 同一部手机 10 分钟内最多生成几次
        "keywordMax": 12,
        "wishMax": 100,
        "nameMax": 20,          # 署名不限（中英文均可）；藏头建议 4 字内效果最佳
    },
    "browser": {
        # 留空则自动找 Edge，找不到再用 Chrome
        "path": "",
        # 作品墙窗口出现在哪个位置，例如副屏在右边且是 1920 宽就填 "1920,0"；留空则不指定
        "wallWindowPosition": "",
    },
}


def _merge(base, over):
    for key, value in over.items():
        if isinstance(value, dict) and isinstance(base.get(key), dict):
            _merge(base[key], value)
        else:
            base[key] = value
    return base


def load(path=CONFIG_PATH):
    """返回合并后的配置。文件不存在时按默认值生成一份。"""
    cfg = copy.deepcopy(DEFAULTS)
    if os.path.exists(path):
        with open(path, "r", encoding="utf-8-sig") as handle:
            user = json.load(handle)
        _merge(cfg, user)
    else:
        save(cfg, path)
    return cfg


def save(cfg, path=CONFIG_PATH):
    with open(path, "w", encoding="utf-8") as handle:
        json.dump(cfg, handle, ensure_ascii=False, indent=2)
