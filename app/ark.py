# -*- coding: utf-8 -*-
"""火山方舟（豆包）接口客户端：写诗 + 生图 + 连通自检。

只用标准库 urllib。两种工作方式：
- 在线：apiKey 非空且 mock 为假，真实调用方舟接口；
- 演示：mock 为真（或 apiKey 为空），写诗走本地诗库、生图直接返回"代码作画"。
"""
import base64
import json
import os
import re
import time
import urllib.error
import urllib.request

from . import bank

CHAT_PATH = "/chat/completions"
IMAGE_PATH = "/images/generations"


class ArkError(Exception):
    """方舟接口错误，message 是给人看的中文说明。"""


def _post_json(url, payload, api_key, timeout):
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    request = urllib.request.Request(
        url,
        data=body,
        headers={
            "Content-Type": "application/json",
            "Authorization": "Bearer " + api_key,
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as error:
        detail = ""
        try:
            detail = error.read().decode("utf-8", "ignore")[:300]
        except Exception:
            pass
        raise ArkError("接口返回 %s：%s" % (error.code, detail or "无详情"))
    except urllib.error.URLError as error:
        raise ArkError("网络异常：%s" % getattr(error, "reason", error))
    except TimeoutError:
        raise ArkError("请求超时")
    except Exception as error:  # 其他意外都归为接口错误
        raise ArkError("请求失败：%s" % error)


def _strip_marked_json(text):
    """剥掉 ```json ``` 包装，容忍模型偶尔的偷懒。"""
    text = text.strip()
    match = re.match(r"^```(?:json)?\s*(.*?)\s*```$", text, re.S)
    if match:
        text = match.group(1)
    start = text.find("{")
    end = text.rfind("}")
    if start >= 0 and end > start:
        text = text[start:end + 1]
    return text


def build_poem_prompt(keyword, name, want_note, duet_words=None, poem_style="free", wish=""):
    """写诗提示词：一次拿全标题、四句、代码题跋、备注。

    poem_style: free 自由 | head 藏头 | tail 藏尾 | mid 藏句中
    wish: 观众的自由心愿（主题/情绪/想藏的话），AI 自行判断怎么融入。
    duet_words 非空时为双人合诗：两个词都要进诗。
    JSON 字段顺序固定为 title → lines → comment → tone（→ note），
    流式输出时前端可按此顺序逐字段实时提取。
    """
    system = (
        "你是“AI 水韵诗笺”的写诗引擎，为校园文化活动的观众写诗。"
        "观众给你一个词或一段话，你以“水”的意象为核心写一首四句诗，"
        "句式用五言或七言（四句同一句式），意境清朗向上，适合印在明信片上赠予他人。"
        "你同时给出一句程序员风格的题跋，以 // 开头，不超过 18 个字，把观众的词自然融进去。"
        "只输出 JSON，字段按顺序输出："
        '{"title":"不超过6字的诗题","lines":["第1句","第2句","第3句","第4句"],'
        '"comment":"// 题跋","tone":"豪迈|温婉|清朗|深情 中选一个"}'
        + ("（求签再加最后一个字段 " + '"note":"8字吉语"' + "）。" if want_note else "。") +
        "注意：lines 必须是恰好 4 个字符串组成的数组，不能用单个字符串。"
        "禁止在 JSON 之外输出任何内容，诗句里不要出现逗号句号。"
    )
    user_parts = []
    if duet_words:
        user_parts.append(
            "主题词：%s 与 %s。这是两位观众现场合写的缘分诗，两个词都要自然嵌进诗里，写成两条水流交汇的意境。"
            % (duet_words[0], duet_words[1])
        )
        if name:
            user_parts.append("两位观众的名字分别是“%s”和“%s”，可在题跋里点到。" % (name[0], name[1]))
        if poem_style == "head" and name:
            user_parts.append(
                "藏头要求：第 1 句的第一个字是“%s”，第 2 句的第一个字是“%s”，要通顺自然。"
                % (name[0][0], name[1][0])
            )
    else:
        user_parts.append("主题词：%s" % keyword)
        if name:
            if poem_style == "head":
                user_parts.append(
                    "这是藏头诗：诗的前 %d 句，每句的第一个字依次要是“%s”这 %d 个字，顺序不能变，"
                    "其余字句照常成诗，要通顺自然。" % (len(name), "、".join(name), len(name))
                )
            elif poem_style == "tail":
                user_parts.append(
                    "这是藏尾诗：诗的前 %d 句，每句的最后一个字依次要是“%s”这 %d 个字，"
                    "顺序不能变，要通顺自然。" % (len(name), "、".join(name), len(name))
                )
            elif poem_style == "mid":
                user_parts.append(
                    "这是藏字诗：“%s”这 %d 个字要依次藏在诗的前 %d 句里（每句藏一个字，"
                    "位置在第 2 或第 3 字最佳），要自然不生硬。" % ("、".join(name), len(name), len(name))
                )
    if wish:
        user_parts.append("观众还写了一段心愿：「%s」。请自行判断如何把它融进诗与题跋，这是最高优先级的要求。" % wish)
    if want_note:
        user_parts.append("这是“求签”玩法，额外在 JSON 里加一个字段 note：8 字以内的吉语，像上上签的签文。")
    if not name and not wish and not duet_words:
        user_parts.append("观众没有额外要求，请你自由发挥，给他们一个惊喜。")
    user_parts.append("现在请写。")
    return system, "\n".join(user_parts)


def _clean_poem(parsed):
    """把模型返回的 JSON 清洗成内部诗结构。句数不足抛 ArkError。"""
    lines = parsed.get("lines") or []
    cleaned = []
    for line in lines:
        if isinstance(line, str):
            line = re.sub(r"[，。、！？：；,.!?~—…\s]+", "", line)
            # 诗句至少 3 个字：拦住模型偶尔输出的单字/破碎行
            if len(line) >= 3:
                cleaned.append(line[:12])
    if len(cleaned) < 4:
        raise ArkError("诗句句数不足或存在破碎行")
    result = {
        "title": (parsed.get("title") or "水韵").strip()[:8],
        "lines": cleaned[:4],
        "comment": (parsed.get("comment") or "").strip()[:30] or None,
        "tone": (parsed.get("tone") or "").strip()[:4] or None,
        "note": (parsed.get("note") or "").strip()[:8] or None,
        "source": "ark",
    }
    if result["comment"] and not result["comment"].startswith("//"):
        result["comment"] = "// " + result["comment"].lstrip("/")
    return result


def request_poem(cfg, keyword, name="", want_note=False, duet_words=None, poem_style="free", wish=""):
    """在线写诗（非流式，作流式的兜底）。返回 dict。失败抛 ArkError。"""
    ark = cfg["ark"]
    system, user = build_poem_prompt(keyword, name, want_note, duet_words, poem_style, wish)
    payload = {
        "model": ark["textModel"],
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": user},
        ],
        "thinking": {"type": "disabled"},
        "response_format": {"type": "json_object"},
        "temperature": 1.0,
        "max_tokens": 400,
    }
    data = _post_json(
        ark["baseUrl"].rstrip("/") + CHAT_PATH,
        payload,
        ark["apiKey"],
        ark["poemTimeoutSec"],
    )
    try:
        content = data["choices"][0]["message"]["content"]
    except (KeyError, IndexError):
        raise ArkError("接口返回缺少内容：%s" % json.dumps(data, ensure_ascii=False)[:200])
    try:
        parsed = json.loads(_strip_marked_json(content))
    except json.JSONDecodeError:
        raise ArkError("诗句 JSON 解析失败：%s" % content[:120])
    return _clean_poem(parsed)


# 流式增量提取：JSON 按提示词固定顺序输出（title → lines → comment → tone），
# 在半截文本里提取"已完整闭合"的字段值。只用于现场展示，最终仍以整体解析为准。
_TITLE_RE = re.compile(r'"title"\s*:\s*"((?:[^"\\]|\\.)*)"')
_COMMENT_RE = re.compile(r'"comment"\s*:\s*"((?:[^"\\]|\\.)*)"')
_LINES_HEAD_RE = re.compile(r'"lines"\s*:\s*\[')
_LINES_DRIFT_RE = re.compile(r'"lines"\s*:\s*"')
_STRING_RE = re.compile(r'"((?:[^"\\]|\\.)*)"')

def _repair_loose_json(text):
    """碎 JSON 抢救：模型偶发输出散架的引号串时，把里面完整的字符串捞出来重建诗。

    顺序按提示词固定：第 1 个有效串是诗题，接下来 4 个是诗句，可能再跟 // 题跋。
    键名（title/lines/…）和一两个字的碎片不算有效串；捞不够就放弃（返回 None）。
    """
    keys = {"title", "lines", "comment", "tone", "note", "json"}
    strings = [s for s in _STRING_RE.findall(text)
               if s not in keys and len(s.strip()) >= 2]
    if len(strings) >= 5:
        parsed = {"title": strings[0], "lines": strings[1:5]}
        for s in strings[5:]:
            if s.startswith("//"):
                parsed["comment"] = s
                break
        return parsed
    return None


def _unescape(text):
    try:
        return json.loads('"' + text + '"')
    except Exception:
        return text


def _stream_progress(buffer, state, on_event):
    """从半截 JSON 文本里提取新完成的 title / lines / comment，回调 on_event(kind, text)。

    state 是 dict：title/comment 已发标记 + lines_done 已发行数。
    lines 数组在 JSON 里位于 title 之后、comment 之前（提示词固定了顺序），
    所以在遇到闭合 ] 之前，段内所有完整字符串都是诗句行。
    """
    if not state.get("title"):
        m = _TITLE_RE.search(buffer)
        if m:
            state["title"] = True
            on_event("title", _unescape(m.group(1)))
    m = _LINES_HEAD_RE.search(buffer)
    if m:
        tail = buffer[m.end():]
        seg = tail.split("]")[0] if "]" in tail else tail
        done = _STRING_RE.findall(seg)
        while state.get("lines_done", 0) < len(done) and state.get("lines_done", 0) < 4:
            idx = state.get("lines_done", 0)
            state["lines_done"] = idx + 1
            on_event("line", _unescape(done[idx]))
    if not state.get("comment"):
        m = _COMMENT_RE.search(buffer)
        if m:
            state["comment"] = True
            on_event("comment", _unescape(m.group(1)))


def request_poem_stream(cfg, keyword, name="", want_note=False, duet_words=None,
                        poem_style="free", wish="", on_event=None):
    """流式在线写诗：诗句边生成边回调 on_event(kind, text)（kind: title|line|comment）。

    返回最终 dict（同 request_poem）。失败抛 ArkError。
    内部自带总时长看门狗（poemTimeoutSec），流挂死会主动中断。
    注意：流式下不能带 response_format——实测该模型 stream+json_object 会把
    lines 写成单个字符串（格式漂移），纯靠提示词约束反而稳定。
    """
    ark = cfg["ark"]
    system, user = build_poem_prompt(keyword, name, want_note, duet_words, poem_style, wish)
    payload = {
        "model": ark["textModel"],
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": user},
        ],
        "thinking": {"type": "disabled"},
        "temperature": 1.0,
        "max_tokens": 500,
        "stream": True,
    }
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    request = urllib.request.Request(
        ark["baseUrl"].rstrip("/") + CHAT_PATH,
        data=body,
        headers={
            "Content-Type": "application/json",
            "Authorization": "Bearer " + ark["apiKey"],
        },
        method="POST",
    )
    deadline = time.time() + ark.get("poemTimeoutSec", 20) + 8
    buffer = ""
    state = {"title": False, "comment": False, "lines_done": 0}

    def emit(kind, text):
        if on_event and text:
            try:
                on_event(kind, text)
            except Exception:
                pass

    try:
        with urllib.request.urlopen(request, timeout=ark.get("poemTimeoutSec", 20)) as response:
            for raw in response:
                if time.time() > deadline:
                    raise ArkError("流式写诗超时（看门狗中断）")
                row = raw.decode("utf-8", "ignore").strip()
                if not row.startswith("data:"):
                    continue
                chunk = row[5:].strip()
                if chunk == "[DONE]":
                    break
                try:
                    item = json.loads(chunk)
                    delta = (item.get("choices") or [{}])[0].get("delta") or {}
                    buffer += delta.get("content") or ""
                except Exception:
                    continue
                if buffer:
                    # 格式漂移早停：lines 被写成字符串（而非数组）时，流注定出不来
                    # 合法 JSON，立刻抛错转非流式兜底，省下干等的时间
                    if _LINES_DRIFT_RE.search(buffer):
                        raise ArkError("流式格式漂移：lines 不是数组")
                    _stream_progress(buffer, state, emit)
        if time.time() > deadline:
            raise ArkError("流式写诗超时")
    except ArkError:
        raise
    except urllib.error.HTTPError as error:
        detail = ""
        try:
            detail = error.read().decode("utf-8", "ignore")[:300]
        except Exception:
            pass
        raise ArkError("接口返回 %s：%s" % (error.code, detail or "无详情"))
    except Exception as error:
        raise ArkError("流式写诗失败：%r" % error)
    try:
        parsed = json.loads(_strip_marked_json(buffer))
    except json.JSONDecodeError:
        parsed = _repair_loose_json(_strip_marked_json(buffer))
        if parsed is None:
            raise ArkError("流式诗句 JSON 解析失败：%s" % buffer[:120])
    return _clean_poem(parsed)


def build_image_prompt(style_id, keyword, tone, imagery=None):
    """按风格生成底图提示词。要求画面留白、不出现文字，3:2 横版。

    imagery 传诗句首行，让每张底图跟着诗的意象走。
    每次调用随机叠加视角/时段/天气变化，保证同风格每张底图都不重样。
    """
    import random
    base = "为一张明信片绘制背景插画，宽高比 3:2 横版。"
    if imagery:
        base += "画面核心意象围绕诗句「%s」展开。" % imagery
    # 随机构图变化：视角 × 时段氛围 × 天气，三次随机组合
    views = ["低角度仰视的宏大构图", "高处俯瞰的辽阔视角", "平视的开阔远景", "贴近水面的低机位特写", "侧逆光的剪影构图", "纵深感强的对角线构图"]
    times = ["清晨的薄雾", "正午的通透光线", "黄昏的金色斜阳", "深夜的静谧", "月色朦胧的夜晚", "雨后初晴的水汽"]
    weathers = ["微风拂面的动感", "云层流动的天空", "薄雾弥漫的朦胧感", "雨丝斜织的湿润", "雪霁初晴的清冽", "星光点点的深邃"]
    base += "构图要求：%s，时段氛围：%s，天气质感：%s。" % (
        random.choice(views), random.choice(times), random.choice(weathers))
    if keyword:
        base += "主题关键词：%s。" % keyword
    if tone:
        base += "情绪基调：%s。" % tone
    base += (
        "画面中部和下半区保持干净、留出大量空白用于排版诗句，"
        "绝对不要出现任何文字、字母、数字、水印、边框。"
    )
    per_style = {
        "shuimo": "风格：中国写意水墨，宣纸底，淡墨远山孤舟，墨迹晕染，留白疏朗，竹梅剪影。",
        "xinjian": "风格：复古质感信纸，泛黄旧纸纹理，斑驳边缘，邮戳干花压痕，深褐色调，怀旧氛围。",
        "jianji": "风格：新中式极简留白，米白纯色底，单个意象（一轮月或一枝花），大面积留白，一角小红章。",
        "qinglv": "风格：宋代青绿山水（千里江山），石青石绿色彩，绢本质感，山峦叠嶂精致工笔，江面留白。",
        "dunhuang": "风格：敦煌壁画风，暖金土红底色，飞天飘带与藻井纹样意象，鎏金质感，庄重华美。",
        "changan": "风格：唐风长安，红墙金瓦剪影，宫灯暖光，古意恢弘。",
        "bingxue": "风格：冰雪清冷国风，雪落屋檐，寒梅点缀，灰蓝冷调，白绸与薄雾。",
        "sakura": "风格：春日樱落，粉色渐变天空，樱花花瓣飘落水面，柔光，唯美日系。",
        "dianying": "风格：古风电影感画面，黄昏或雨夜的朦胧薄雾，暖色光，人物背影或侧影剪影，写实又有故事感。",
        "qiuri": "风格：秋日暖调文艺，银杏落叶、老街梧桐、夕阳逆光，暖棕橘色调，胶片颗粒感。",
        "mengjing": "风格：梦境插画风，水彩质感，云海与漂浮岛屿，圆月与柔粉蓝紫渐变，治愈系。",
        "dongman": "风格：日系二次元动漫插画，饱和天空与云层光柱，动漫风格的人物剪影或场景，明快鲜艳的色彩，新海诚式光影。",
        "aurora": "风格：极光垂落海面，绿紫光带舞动，星空璀璨，梦幻大气。",
        "startrail": "风格：星轨摄影，同心圆弧星轨悬于夜空，江面如镜，长曝光质感。",
        "galaxy": "风格：梦幻星空银河横跨夜空，江面倒映星河，紫蓝色渐变，星光点点，浪漫唯美。",
        "sunset": "风格：落日熔金，橙紫渐变海天，夕阳金光洒在水面，云霞绚烂。",
        "guochao": "风格：赛博国潮，霓虹夜色中古代建筑与赛博城市叠影，金红配色，粒子光效，云雾与灯牌。",
        "neonrain": "风格：城市雨夜，霓虹灯牌倒映在湿漉漉的江面，雨丝斜织，赛博朋克都市浪漫。",
        "bithai": "风格：赛博数字海洋，深空黑蓝底色，蓝紫色霓虹水粒子与光点流动，科技浪漫，边缘暗中部亮。",
        "terminal": "风格：极简深色几何背景，接近纯黑，微弱的青绿色网格与细线波纹，冷静克制，几乎纯色。",
        "pixel": "风格：8-bit 像素风游戏场景，夜色水边，像素波浪与像素星星，色彩明快，像老游戏机画面。",
    }
    return base + per_style.get(style_id, per_style["shuimo"])


def request_image(cfg, style_id, keyword, tone, out_path, imagery=None):
    """在线生图并下载到 out_path。返回 (成功?, 说明)。任何异常都不外抛。"""
    try:
        return _request_image_impl(cfg, style_id, keyword, tone, out_path, imagery)
    except ark.ArkError as error:
        msg = str(error)
        if "SetLimitExceeded" in msg or "usage limit" in msg or "安全体验" in msg:
            return False, ("生图额度受限：新账号的「安全体验模式」限制了生图用量。"
                           "请登录火山方舟控制台 → 开通管理 → 找到 %s → 调整用量上限或关闭限制"
                           % cfg["ark"]["imageModel"])
        return False, msg
    except Exception as error:
        return False, "生图异常：%r" % error


def _request_image_impl(cfg, style_id, keyword, tone, out_path, imagery):
    ark = cfg["ark"]
    width, height = ark["imageWidth"], ark["imageHeight"]
    payload = {
        "model": ark["imageModel"],
        "prompt": build_image_prompt(style_id, keyword, tone, imagery=imagery),
        "size": "%dx%d" % (width, height),
        "response_format": "url",
        "watermark": False,
    }
    try:
        data = _post_json(
            ark["baseUrl"].rstrip("/") + IMAGE_PATH,
            payload,
            ark["apiKey"],
            ark["imageTimeoutSec"],
        )
    except ArkError as error:
        msg = str(error)
        if "SetLimitExceeded" in msg or "usage limit" in msg or "安全体验" in msg:
            return False, ("生图额度受限：新账号的「安全体验模式」限制了生图用量。"
                           "请登录火山方舟控制台 → 开通管理 → 找到 %s → 调整用量上限或关闭限制"
                           % ark["imageModel"])
        return False, msg
    try:
        item = data["data"][0]
    except (KeyError, IndexError):
        return False, "生图返回缺少数据"
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    try:
        if item.get("b64_json"):
            with open(out_path, "wb") as handle:
                handle.write(base64.b64decode(item["b64_json"]))
        elif item.get("url"):
            request = urllib.request.Request(item["url"], method="GET")
            with urllib.request.urlopen(request, timeout=ark["imageTimeoutSec"]) as response:
                blob = response.read()
            with open(out_path, "wb") as handle:
                handle.write(blob)
        else:
            return False, "生图返回既无 url 也无 b64"
    except Exception as error:
        return False, "下载底图失败：%s" % error
    if not os.path.exists(out_path) or os.path.getsize(out_path) < 5000:
        return False, "底图文件异常"
    return True, "ok"


def health(cfg):
    """连通自检：mock 或未配置返回 mock；在线时用一次最小文本调用试探。"""
    ark = cfg["ark"]
    if is_mock(cfg):
        return {"mode": "mock", "ok": True, "detail": "演示模式（未配置 API Key）"}
    payload = {
        "model": ark["textModel"],
        "messages": [{"role": "user", "content": "回复一个字：好"}],
        "thinking": {"type": "disabled"},
        "max_tokens": 8,
    }
    started = time.time()
    try:
        data = _post_json(
            ark["baseUrl"].rstrip("/") + CHAT_PATH,
            payload,
            ark["apiKey"],
            12,
        )
        text = (data["choices"][0]["message"]["content"] or "").strip()
        return {
            "mode": "online",
            "ok": True,
            "detail": "连通正常，%.1f 秒，回复：%s" % (time.time() - started, text[:8]),
        }
    except ArkError as error:
        return {"mode": "online", "ok": False, "detail": str(error)}


def is_mock(cfg):
    if cfg.get("mock"):
        return True
    return not (cfg["ark"].get("apiKey") or "").strip()
