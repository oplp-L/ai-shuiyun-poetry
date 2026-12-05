# -*- coding: utf-8 -*-
"""打包云部署 zip：
- 排除本地数据/截图/样张/脚本补丁
- config.json 写入公网地址 publicAddr
- 思源宋体/黑体做字符子集（全量 VF 42MB 对 3Mbps 带宽是灾难；子集覆盖
  GB2312 全部 6763 字 + 项目全部静态文案，约 4MB/个），并改写包内 fonts.css
- 霞鹜文楷切片（按 unicode-range 按需加载）原样携带

用法：python deploy/make_package.py [公网IP:端口]
"""
import io
import json
import os
import zipfile

import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "deploy", "shuiyun-cloud.zip")
PUBLIC_ADDR = sys.argv[1] if len(sys.argv) > 1 else ""

TOP_INCLUDE = {"启动.bat", "设置APIKey.bat", "README.md", "使用说明.md"}
DIR_RULES = {
    "app": True,            # 整目录（自动滤 __pycache__）
    "web": True,            # 整目录（滤大字体，见下）
    "tools": False,         # 只带 mock_ark.py / set_key.py
    "deploy": False,        # 只带 cloud-deploy.sh / 部署步骤.md
}
TOOLS_INCLUDE = {"mock_ark.py", "set_key.py"}
DEPLOY_INCLUDE = {"cloud-deploy.sh", "部署步骤.md"}
FONT_SKIP = {"NotoSerifSC-VF.ttf", "NotoSansSC-VF.ttf", "NotoSerifSC-subset.ttf", "NotoSansSC-subset.ttf"}  # 子集单独写入
SKIP_NAMES = {"__pycache__", "stack_dump.txt", "make_package.py", "shuiyun-cloud.zip"}
SKIP_EXT = {".pyc", ".ps1", ".bak"}


def want(rel):
    rel = rel.replace("\\", "/")
    parts = rel.split("/")
    head = parts[0]
    name = parts[-1]
    if head == "config.json" and len(parts) == 1:
        return "patched"  # 由调用方单独写入
    if head in TOP_INCLUDE and len(parts) == 1:
        return True
    if head in DIR_RULES:
        if name in SKIP_NAMES or os.path.splitext(name)[1] in SKIP_EXT:
            return False
        if any(p in SKIP_NAMES for p in parts):
            return False
        if head == "tools":
            return len(parts) == 2 and name in TOOLS_INCLUDE
        if head == "deploy":
            return len(parts) == 2 and name in DEPLOY_INCLUDE
        if head == "web" and len(parts) == 3 and parts[1] == "fonts" and name in FONT_SKIP:
            return False
        return True
    return False


# ---------- 字体子集 ----------
def collect_chars():
    """GB2312 全集 + 项目所有静态文本里出现过的字符。"""
    chars = set()
    # ASCII 可见字符
    chars.update(chr(c) for c in range(0x20, 0x7F))
    # GB2312 一二级全部汉字
    for hi in range(0xB0, 0xF8):
        for lo in range(0xA1, 0xFF):
            try:
                chars.add(bytes([hi, lo]).decode("gb2312"))
            except Exception:
                pass
    # 常用全角标点/符号
    chars.update("，。、！？：；“”‘’（）《》〈〉【】—…·～￥％＋－＝×÷°①②③④⑤⑥⑦⑧⑨⑩◆■▲●★☆✓✗▸►▚▞♪")
    # 项目静态文案（兜底诗库/把关词/界面字符串）
    for rel in ["app/bank/poems.json", "app/bank/blocklist.txt", "config.json"]:
        p = os.path.join(ROOT, rel)
        if os.path.exists(p):
            try:
                chars.update(io.open(p, encoding="utf-8").read())
            except Exception:
                pass
    for sub in ["web/js", "web/css"]:
        base = os.path.join(ROOT, sub)
        for fn in os.listdir(base):
            if fn.endswith((".js", ".css")):
                chars.update(io.open(os.path.join(base, fn), encoding="utf-8").read())
    chars.discard("\n"); chars.discard("\r"); chars.discard("\t")
    return "".join(sorted(chars))


def build_subset(src_ttf, out_ttf, text):
    from fontTools import subset
    opts = subset.Options()
    opts.flavor = None           # 无 brotli → ttf
    opts.layout_features = ["*"]
    opts.name_IDs = [1, 2, 3, 4, 6]
    opts.notdef_outline = True
    opts.recalc_bounds = True
    opts.drop_tables += ["DSIG"]
    font = subset.load_font(src_ttf, opts)
    ss = subset.Subsetter(options=opts)
    ss.populate(text=text)
    ss.subset(font)
    subset.save_font(font, out_ttf, opts)
    return os.path.getsize(out_ttf)


FONTS_SUBSET = [
    ("web/fonts/NotoSerifSC-VF.ttf", "NotoSerifSC-subset.ttf"),
    ("web/fonts/NotoSansSC-VF.ttf", "NotoSansSC-subset.ttf"),
]

FONTS_CSS_PATCH = """/* 字体声明：霞鹜文楷（切片加载）、思源宋体/黑体（云端子集版）、缝合像素字体。
   版权信息见 web/fonts/OFL-*.txt，全部为开源许可。
   云部署包用子集字体（GB2312 全覆盖 + 项目文案，约 4MB/个）；
   本地完整版 NotoSerifSC-VF.ttf / NotoSansSC-VF.ttf 未打进包，局域网跑完整版。 */

@import url("../fonts/lxgw-regular/result.css");
@import url("../fonts/lxgw-medium/result.css");
@import url("../fonts/lxgwmono-regular/result.css");



@font-face {
  font-family: "Fusion Pixel";
  src: url("../fonts/fusion-pixel-12px-proportional-zh_hans.woff2") format("woff2");
  font-weight: 400;
  font-display: swap;
}

@font-face {
  font-family: "Noto Serif SC";
  src: url("../fonts/NotoSerifSC-subset.ttf") format("truetype-variations");
  font-weight: 200 900;
  font-display: swap;
}

@font-face {
  font-family: "Noto Sans SC";
  src: url("../fonts/NotoSansSC-subset.ttf") format("truetype-variations");
  font-weight: 100 900;
  font-display: swap;
}

:root {
  --font-kai: "LXGW WenKai", "Noto Serif SC", serif;
  --font-kai-medium: "LXGW WenKai Medium", "Noto Serif SC", serif;
  --font-kai-mono: "LXGW WenKai Mono", Consolas, monospace;
  --font-serif: "Noto Serif SC", serif;
  --font-sans: "Noto Sans SC", sans-serif;
  --font-mono: "LXGW WenKai Mono", Consolas, "Courier New", monospace;
  --font-pixel: "Fusion Pixel", "Noto Sans SC", sans-serif;
}
"""


def main():
    text = collect_chars()
    print("子集字符数: %d" % len(text))
    tmp = os.path.join(ROOT, "deploy", "_subset_tmp")
    os.makedirs(tmp, exist_ok=True)
    subsets = []
    for src_rel, out_name in FONTS_SUBSET:
        src = os.path.join(ROOT, src_rel)
        out = os.path.join(tmp, out_name)
        size = build_subset(src, out, text)
        subsets.append(("web/fonts/" + out_name, out))
        print("子集字体 %s -> %.2f MB" % (out_name, size / 1048576))

    config_path = os.path.join(ROOT, "config.json")
    cfg = json.load(io.open(config_path, encoding="utf-8-sig"))
    cfg["publicAddr"] = PUBLIC_ADDR
    patched = json.dumps(cfg, ensure_ascii=False, indent=2)

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    count = 0
    with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("shuiyun/config.json", patched)
        z.writestr("shuiyun/web/css/fonts.css", FONTS_CSS_PATCH)
        for out_rel, full in subsets:
            z.write(full, "shuiyun/" + out_rel)
        count += 4
        for base, dirs, files in os.walk(ROOT):
            dirs[:] = [d for d in dirs if d not in SKIP_NAMES]
            for name in files:
                full = os.path.join(base, name)
                rel = os.path.relpath(full, ROOT).replace("\\", "/")
                if rel == "config.json" or rel == "web/css/fonts.css":
                    continue
                if not want(rel):
                    continue
                z.write(full, "shuiyun/" + rel)
                count += 1
        z.writestr("shuiyun/data/.keep", "")
        count += 1
    import shutil
    shutil.rmtree(tmp, ignore_errors=True)
    size = os.path.getsize(OUT)
    print("打包完成: %s (%.1f MB, %d 个文件)  publicAddr=%r" % (OUT, size / 1048576, count, PUBLIC_ADDR))


if __name__ == "__main__":
    main()
