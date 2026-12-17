#!/usr/bin/env python3
"""权威法律 DOCX → seed/law/*.json（逐字、带版本、可校验）。

数据来源：国家法律法规数据库（flk.npc.gov.cn）批量下载的 Word 原件。
只做三件事：解 docx 取文字、按「第X条」切块、写 JSON。条文一个字都不改，
可选 --normalize 只把半角分号/括号归一成全角。

用法：
  python scripts/ingest-laws.py --out seed/law G:/下载/*.docx
"""
from __future__ import annotations

import argparse
import html as ihtml
import json
import re
import sys
import zipfile
from pathlib import Path

ART = re.compile(r"^第([一二三四五六七八九十百千零〇]+)条(?:之([一二三四五六七八九十]))?")
CHAPTER = re.compile(r"^第[一二三四五六七八九十百千]+[编章节]")
HEAD = re.compile(r"^[【\[](.+?)[】\]]")
# 目录行：第一章　总则 / 第一节 一般规定 —— 这些不是正文
TOC = re.compile(r"^第[一二三四五六七八九十百千]+[编章节]\s*\S{0,20}$")
DATE_CN = re.compile(r"(\d{4})年(\d{1,2})月(\d{1,2})日")
EFFECTIVE = re.compile(r"自(\d{4})年(\d{1,2})月(\d{1,2})日起施行")

SLUG = {
    "中华人民共和国刑法": "criminal-law",
    "中华人民共和国刑法修正案（十二）": "criminal-law-amend12",
    "中华人民共和国刑事诉讼法": "criminal-procedure",
    "中华人民共和国民法典": "civil-code",
    "中华人民共和国民事诉讼法": "civil-procedure",
    "中华人民共和国公务员法": "civil-servant",
    "中华人民共和国行政强制法": "admin-compulsion",
    "中华人民共和国行政复议法": "admin-review",
    "中华人民共和国行政许可法": "admin-permit",
    "中华人民共和国行政处罚法": "admin-penalty",
    "中华人民共和国行政诉讼法": "admin-litigation",
    "中华人民共和国公职人员政务处分法": "public-official-sanction",
    "中华人民共和国海商法": "maritime-law",
    "中华人民共和国立法法": "legislation-law",
    "中华人民共和国人民法院组织法": "peoples-court-org",
    "中华人民共和国民族区域自治法": "ethnic-regional-autonomy",
    "中华人民共和国治安管理处罚法": "public-security-admin-penalty",
}


def docx_lines(path: Path) -> list[str]:
    with zipfile.ZipFile(path) as z:
        xml = z.read("word/document.xml").decode("utf-8", "replace")
    # 段落 → 行；<w:br/> 也是换行
    xml = re.sub(r"(?i)<w:br\s*/?>", "\n", xml)
    xml = re.sub(r"(?i)</w:p>", "\n", xml)
    txt = re.sub(r"(?s)<[^>]+>", "", xml)
    txt = ihtml.unescape(txt).replace("\u00a0", " ").replace("\ufeff", "")
    out = []
    for line in txt.split("\n"):
        line = re.sub(r"[ \t]+", " ", line).strip()
        line = line.replace("\u3000", " ").strip()
        if line:
            out.append(line)
    return out


def split_title(lines: list[str]) -> tuple[str, str, int]:
    """返回 (法名, 版本说明, 正文起始行号)。正文起点 = 目录之后第一个「第一章/第一条」。"""
    law_name = ""
    for line in lines[:6]:
        if line.startswith("中华人民共和国"):
            law_name = line
            break
    preamble = "  ".join(lines[:12])
    start = 0
    for i, line in enumerate(lines):
        if ART.match(line):
            start = i
            break
        if CHAPTER.match(line) and i > 3 and not TOC.match(line):
            start = i
            break
    return law_name, preamble, start


CUT = re.compile(r"^(附件|附录|附：|全国人民代表大会常务委员会关于)")


def parse(lines: list[str], start: int) -> dict[str, dict]:
    out: dict[str, dict] = {}
    cur = None
    for line in lines[start:]:
        # 正文之后常跟「有关法律问题的决定/附件」清单，里面也会出现「第X条」，一律不进正文
        if CUT.match(line):
            break
        m = ART.match(line)
        if m:
            no = f"第{m.group(1)}条" + (f"之{m.group(2)}" if m.group(2) else "")
            if no in out:
                # 重复条号（正文里偶有引用式复述）：保留第一次出现的正文
                cur = None
                continue
            rest = line[m.end():].strip()
            heading = ""
            hm = HEAD.match(rest)
            if hm:
                heading = hm.group(1).strip()
                rest = rest[hm.end():].strip()
            cur = {"heading": heading, "paragraphs": [rest] if rest else []}
            out[no] = cur
        elif cur is not None and not CHAPTER.match(line) and not line.startswith("附则"):
            cur["paragraphs"].append(line)
    return out


def normalize(text: str) -> str:
    text = text.replace(";", "；")
    text = re.sub(r"\(([一二三四五六七八九十]+)\)", r"（\1）", text)
    return text.strip()


DIGITS = {"零": 0, "〇": 0, "一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9}
UNITS = {"十": 10, "百": 100, "千": 1000}


def cn_to_int(text: str) -> int:
    """中文数字 → 整数。必须支持「千」，否则民法典 1000 条以上会算错并与低条号撞 id。"""
    total, section, num = 0, 0, 0
    for ch in text:
        if ch in DIGITS:
            num = DIGITS[ch]
        elif ch in UNITS:
            unit = UNITS[ch]
            section += (num or 1) * unit
            num = 0
    return section + num


def article_id(slug: str, no: str) -> str:
    """条号 → 稳定 id。`之一`/`之二` 这类增补条必须带后缀，否则与主条撞 id。"""
    m = re.match(r"第([一二三四五六七八九十百千零〇]+)条(?:之([一二三四五六七八九十]))?", no)
    if not m:
        return f"st-{slug}-x"
    base = cn_to_int(m.group(1))
    suffix = m.group(2)
    ident = f"st-{slug}-{base:03d}"
    if suffix:
        ident += f"-{cn_to_int(suffix)}"
    return ident


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--normalize", action="store_true", default=True)
    ap.add_argument("docs", nargs="+")
    args = ap.parse_args()

    outdir = Path(args.out)
    outdir.mkdir(parents=True, exist_ok=True)
    manifest_path = outdir / "manifest.json"
    existing_manifest: list[dict] = []
    if manifest_path.exists():
        try:
            existing_manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        except Exception:
            existing_manifest = []
    manifest_by_file: dict[str, dict] = {m["file"]: m for m in existing_manifest if "file" in m}
    manifest_order: list[str] = [m["file"] for m in existing_manifest if "file" in m]

    for doc in args.docs:
        path = Path(doc)
        lines = docx_lines(path)
        law_name, preamble, start = split_title(lines)
        stem = path.stem  # 中华人民共和国刑法_20201226
        name_part, _, date_part = stem.rpartition("_")
        law_name = law_name or name_part
        slug = SLUG.get(law_name) or SLUG.get(name_part)
        if not slug:
            print(f"# 跳过（未登记 slug）：{path.name}", file=sys.stderr)
            continue

        arts = parse(lines, start)
        # 施行日取全文最后一次「自…起施行」：法的末条通常就是它；
        # 前言里的日期多是前身法/旧版的施行日，取第一个会错。
        all_eff = EFFECTIVE.findall("  ".join(lines))
        if all_eff:
            y, m, dd = all_eff[-1]
            eff_date = f"{y}-{int(m):02d}-{int(dd):02d}"
        else:
            d = DATE_CN.search(preamble)
            eff_date = f"{d.group(1)}-{int(d.group(2)):02d}-{int(d.group(3)):02d}" if d else ""

        payload = {
            "lawVersion": {
                "id": f"lv-{slug}",
                "lawName": law_name,
                "versionLabel": f"{date_part[:4]}-{date_part[4:6]}-{date_part[6:]} 文本",
                "promulgatedAt": f"{date_part[:4]}-{date_part[4:6]}-{date_part[6:]}" if len(date_part) == 8 else "",
                "effectiveFrom": eff_date,
                "status": "in_force",
                "sourceNote": f"国家法律法规数据库（flk.npc.gov.cn）批量下载原件：{path.name}",
            },
            "statutes": [
                {
                    "id": article_id(slug, no),
                    "articleNo": no,
                    "heading": rec["heading"],
                    "paragraphs": [normalize(p) for p in rec["paragraphs"] if p.strip()],
                }
                for no, rec in arts.items()
                if rec["paragraphs"]
            ],
        }
        if not payload["statutes"]:
            print(f"# 解析为空，跳过：{path.name}", file=sys.stderr)
            continue

        fname = f"{slug}.json"
        (outdir / fname).write_text(json.dumps(payload, ensure_ascii=False, indent=1), encoding="utf-8")
        entry = {"file": fname, "lawId": f"lv-{slug}", "lawName": law_name, "count": len(payload["statutes"])}
        if fname not in manifest_by_file:
            manifest_order.append(fname)
        manifest_by_file[fname] = entry
        print(f"{law_name:<28} {len(payload['statutes']):>4} 条 → {fname}  (施行 {eff_date or '未识别'})")

    manifest = [manifest_by_file[f] for f in manifest_order]
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8")
    total = sum(m["count"] for m in manifest)
    print(f"\n合计 {len(manifest)} 部 / {total} 条")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
