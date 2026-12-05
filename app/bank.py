# -*- coding: utf-8 -*-
"""兜底内容：诗库加载、关键词归类、敏感词过滤。

在线接口失败或超时时，从这里取诗，保证观众 30 秒内一定拿到卡片。
"""
import json
import os
import random
import re

BANK_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "bank")

# 关键词命中同一类就取同一类；命不中都归入"水"
CATEGORY_WORDS = {
    "青春": ["青春", "少年", "毕业", "奔跑", "年华", "学生", "运动", "赛场", "追风", "逐梦"],
    "代码": ["代码", "程序", "编程", "算法", "键盘", "屏幕", "调试", "函数", "数据", "网络", "AI", "ai", "人工智能", "计算机", "比特", "字节", "码"],
    "星光": ["星", "星空", "银河", "夜空", "灯", "灯塔", "光"],
    "校园": ["校园", "教室", "课堂", "图书馆", "操场", "宿舍", "食堂", "讲台", "书", "学习", "晨读", "晚自习"],
    "四季": ["春", "夏", "秋", "冬", "季节", "花开", "落叶", "果实", "四季"],
    "雨雪": ["雨", "雪", "雷", "电", "风", "云", "雾", "霜", "虹", "晴天", "天气"],
    "明月": ["月", "明月", "月光", "月亮", "中秋", "团圆"],
    "豪情": ["凌云", "志向", "梦想", "远方", "山海", "攀登", "拼搏", "奋斗", "勇气", "扬帆", "起航", "逐浪", "击水"],
    "时光": ["时光", "岁月", "回忆", "纪念", "倒影", "日子", "光阴", "流年"],
    "水": ["水", "江", "河", "湖", "海", "浪", "波", "溪", "泉", "雨滴", "涟漪", "潮", "舟", "船", "帆", "渡", "岸", "长江"],
}

_FALLBACK_TITLES = ["水韵", "观澜", "听潮", "临流", "咏怀"]


def load_poems():
    path = os.path.join(BANK_DIR, "poems.json")
    with open(path, "r", encoding="utf-8") as handle:
        return json.load(handle)


def load_blocklist():
    path = os.path.join(BANK_DIR, "blocklist.txt")
    words = []
    with open(path, "r", encoding="utf-8") as handle:
        for line in handle:
            line = line.strip()
            if line and not line.startswith("#"):
                words.append(line)
    return words


POEMS = load_poems()
BLOCKLIST = load_blocklist()


def sanitize_text(text, max_len):
    """去掉控制字符和首尾空白，限制长度。"""
    if not text:
        return ""
    text = re.sub(r"[\r\n\t\x00-\x1f]", "", str(text))
    return text.strip()[:max_len]


def find_blocked(text):
    """返回命中的敏感词，没命中返回 None。"""
    if not text:
        return None
    for word in BLOCKLIST:
        if word.lower() in text.lower():
            return word
    return None


def classify(keyword):
    for category, words in CATEGORY_WORDS.items():
        for word in words:
            if word.lower() in (keyword or "").lower():
                return category
    return "水"


def pick_fallback_poem(keyword):
    """从诗库挑一首。藏头诗兜底没法保证，直接按关键词类别取。"""
    category = classify(keyword)
    pool = POEMS.get(category) or POEMS["水"]
    poem = random.choice(pool)
    result = {
        "title": poem["title"],
        "lines": list(poem["lines"]),
        "comment": None,
        "source": "bank",
        "category": category,
    }
    # 有机会就把关键词嵌进题跋，让兜底诗也显得"量身定做"
    if keyword and len(keyword) <= 6:
        result["comment"] = "// 以“%s”为题，赠予今晚的观澜人" % keyword
    return result


def pick_qiuqian_keyword():
    """求签模式：从签池里随机抽一个主题词。"""
    sigils = ["凌云", "观澜", "听雨", "望星", "逐浪", "拾光", "问渠", "行舟", "登峰", "沐风"]
    return random.choice(sigils)
