#!/usr/bin/env python3
"""最高人民法院「指导性案例」→ seed/law/cases.json（带出处、可校验）。

来源：中华人民共和国最高人民法院官网 `court.gov.cn` 的「指导性案例」栏目。
只取页面上明确写出的字段（案例编号、标题、关键词、裁判要点、裁判结果、相关法条），
不补写、不改写；相关法条只在能对上本站法条库时才落 statuteIds，对不上就留空。

用法：
  python scripts/ingest-cases.py --out seed/law/cases.json --pages 8
"""
from __future__ import annotations

import argparse
import html as ihtml
import json
import re
import subprocess
import sys
from pathlib import Path

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"
LIST = "https://www.court.gov.cn/fabu/gengduo/151{page}.html"   # 第 1 页是 151.html，第 N 页是 151_N.html

DIGITS = {"零": 0, "〇": 0, "一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9}
UNITS = {"十": 10, "百": 100, "千": 1000}


def cn_to_int(text: str) -> int:
    total, section, num = 0, 0, 0
    for ch in text:
        if ch in DIGITS:
            num = DIGITS[ch]
        elif ch in UNITS:
            section += (num or 1) * UNITS[ch]
            num = 0
    return section + num


def fetch(url: str) -> str:
    out = subprocess.run(
        ["curl", "-sL", "-m", "30", "-A", UA, url], capture_output=True
    )
    return out.stdout.decode("utf-8", "replace")


def to_lines(raw: str) -> list[str]:
    raw = re.sub(r"(?is)<script.*?</script>|<style.*?</style>", " ", raw)
    raw = re.sub(r"(?i)<br\s*/?>|</p>|</div>|</h[1-6]>", "\n", raw)
    txt = ihtml.unescape(re.sub(r"(?s)<[^>]+>", "", raw))
    lines = [re.sub(r"[ \t\u3000\u00a0]+", " ", l).strip() for l in txt.split("\n")]
    return [l for l in lines if l]


def parse_case(url: str, lines: list[str]) -> dict | None:
    joined = "\n".join(lines)
    m = re.search(r"指导性案例(\d+)号", joined)
    if not m:
        return None
    no = int(m.group(1))

    def section(name: str, stops: list[str]) -> str:
        for i, line in enumerate(lines):
            if line == name:
                buf = []
                for nxt in lines[i + 1 :]:
                    if nxt in stops:
                        break
                    buf.append(nxt)
                return "\n".join(buf).strip()
        return ""

    # 官网两种排版都有：关键词单独一行 / 关键词和内容同一行
    kw_idx = next((i for i, l in enumerate(lines) if l.startswith("关键词")), None)
    keywords = ""
    if kw_idx is not None:
        first = re.sub(r"^关键词\s*", "", lines[kw_idx]).strip()
        keywords = first or (lines[kw_idx + 1] if kw_idx + 1 < len(lines) else "")
    holding = section("裁判要点", ["基本案情", "裁判结果"])
    result = section("裁判结果", ["裁判理由", "相关法条"])
    statutes = section("相关法条", ["（生效裁判审判人员", "责任编辑", "【关闭窗口】"])

    if not holding:
        return None

    title = ""
    for i, line in enumerate(lines):
        if re.search(rf"指导性案例{no}号：", line):
            title = re.sub(rf"^指导性案例{no}号：", "", line).strip()
            break
    if not title:
        return None

    case_no = ""
    cn = re.search(r"（\d{4}）[^\s，。]{2,30}号", result or joined)
    if cn:
        case_no = "(" + cn.group(0)[1:].replace("（", "").replace("）", ")")

    court = ""
    court_m = re.search(r"([\u4e00-\u9fa5]{2,20}人民法院)于", result or "")
    if court_m:
        court = court_m.group(1)

    year = 0
    ym = re.search(r"（(\d{4})）", result or "")
    if ym:
        year = int(ym.group(1))

    # 相关法条 → 本站法条 id。
    # 注意：官网引用用的是阿拉伯数字（《刑法》第133条之一），不是中文数字。
    statute_ids: list[str] = []
    for m_ref in re.finditer(
        r"《([^》]{2,40})》第([0-9一二三四五六七八九十百千零〇]+)条(?:之([0-9一二三四五六七八九十]+))?", statutes
    ):
        law_ref, num_raw, variant = m_ref.group(1), m_ref.group(2), m_ref.group(3)
        if num_raw.isdigit():
            num = int(num_raw)
        else:
            num = cn_to_int(num_raw)
        # 与 seed/law 的 slug 一一对应；引用到未收录的法律就跳过，避免案例→法条断链
        SLUG_BY_LAW = (
            ("刑法", "criminal-law"),
            ("民法典", "civil-code"),
            ("刑事诉讼法", "criminal-procedure"),
            ("民事诉讼法", "civil-procedure"),
            ("行政诉讼法", "admin-litigation"),
            ("行政复议法", "admin-review"),
            ("行政处罚法", "admin-penalty"),
            ("行政许可法", "admin-permit"),
            ("行政强制法", "admin-compulsion"),
            ("公务员法", "civil-servant"),
        )
        slug = None
        for key, value in SLUG_BY_LAW:
            if key in law_ref:
                slug = value
                break
        if not slug or num <= 0:
            continue
        ident = f"st-{slug}-{num:03d}"
        if variant:
            v = int(variant) if variant.isdigit() else cn_to_int(variant)
            ident += f"-{v}"
        statute_ids.append(ident)
    statute_ids = list(dict.fromkeys(statute_ids))

    issues = [k.strip() for k in keywords.split("/") if k.strip()][:6]

    return {
        "id": f"sp-{no:03d}",
        "title": title,
        "court": court,
        "caseNo": case_no,
        "year": year or 2000,
        "holding": re.sub(r"\s*\n\s*", "", holding),
        "statuteIds": statute_ids,
        "issues": issues,
        "sourceUrl": url,
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--pages", type=int, default=8, help="抓取列表页数（每页约 20 个案例）")
    ap.add_argument("--max", type=int, default=40, help="最多收录多少条（能对上法条库的）")
    ap.add_argument("--merge", default="", help="已有 cases.json，保留其中的手工条目")
    args = ap.parse_args()

    links: list[str] = []
    for page in range(1, args.pages + 1):
        suffix = "" if page == 1 else f"_{page}"
        html_text = fetch(LIST.format(page=suffix))
        found = re.findall(r'href="(/fabu/xiangqing/\d+\.html)">指导性案例(\d+)号', html_text)
        if not found:
            break
        for path, _no in found:
            link = "https://www.court.gov.cn" + path
            if link not in links:
                links.append(link)
    print(f"# 列表页拿到 {len(links)} 个案例链接", file=sys.stderr)

    keep = []
    for link in links:
        case = parse_case(link, to_lines(fetch(link)))
        if not case:
            continue
        if not case["statuteIds"]:
            continue  # 对不上本站法条库的先不收，免得案例→法条断链
        keep.append(case)
        if len(keep) >= args.max:
            break

    cases = list(keep)
    if args.merge and Path(args.merge).exists():
        old = json.loads(Path(args.merge).read_text(encoding="utf-8"))["cases"]
        manual = [c for c in old if not str(c.get("id", "")).startswith("sp-")]
        cases = manual + cases

    Path(args.out).write_text(json.dumps({"cases": cases}, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"# 写入 {len(cases)} 条（其中指导性案例 {len(keep)}）→ {args.out}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
