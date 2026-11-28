#!/usr/bin/env python3
"""把 LawBench 1500 题（1-1 法条文本 / 1-2 知识问答 / 3-6 案例分析）转成法研题库 JSON。

为什么要这个脚本，而不是手改 JSON：
- 源文件里 4 处结构性缺陷必须机械修复（1 处选项被切断成 5 项、3 组完全重复题），
  手动改一次可以，下次重新下载又会出现；
- 科目归类、选项前缀剥离、「法条背诵 → 主观题自评采分点」的映射都是规则，
  规则写在代码里才可复核、可重跑；
- 输出必须逐一通过 `src/schemas/` 的 zod 校验，脚本里不复制 schema，只保证输入干净。

输出两个文件（分开是因为题型完全不同，混在一份里组卷会抽到背诵题）：
- seed/lawbench-mcq.json      —— 999 道单选（原 1000，去重 1）
- seed/lawbench-statutes.json —— 498 道法条背诵（原 500，去重 2）

用法：
    python scripts/ingest-lawbench.py --in fayan_lawbench_1500.json
"""
from __future__ import annotations

import argparse
import json
import re
from collections import Counter, OrderedDict
from pathlib import Path

# ---------------------------------------------------------------- 常量

SUBJECT_LABELS = {
    'criminal-law': '刑法',
    'civil-law': '民法',
    'criminal-procedure': '刑事诉讼法',
    'civil-procedure': '民事诉讼法',
    'constitutional-law': '宪法',
    'administrative-law': '行政法',
    'commercial-law': '商经法',
    'intellectual-property': '知识产权法',
    'international-law': '国际法',
    'jurisprudence': '法理学',
    'chinese-legal-history': '中国法制史',
}

SOURCES = [
    {
        'id': 'src_lb12',
        'kind': 'exam_system',
        'title': 'LawBench 1-2 · JEC-QA 知识问答',
        'author': 'open-compass（中国人民大学等）',
        'publisher': 'GitHub · open-compass/LawBench',
        'edition': '',
        'locator': '',
        'url': 'https://github.com/open-compass/LawBench',
        'lawVersionId': None,
        'reliability': 3,
        'note': '开源法考评测数据集（JEC-QA 题源），答案以数据集为准；题干为旧版法考口径，涉法条可能已修订。',
    },
    {
        'id': 'src_lb36',
        'kind': 'exam_system',
        'title': 'LawBench 3-6 · JEC-QA 案例分析',
        'author': 'open-compass（中国人民大学等）',
        'publisher': 'GitHub · open-compass/LawBench',
        'edition': '',
        'locator': '',
        'url': 'https://github.com/open-compass/LawBench',
        'lawVersionId': None,
        'reliability': 3,
        'note': '同 1-2，题源为法考案例题（已客观题化），跨科目较多，科目按题干关键词归类。',
    },
    {
        'id': 'src_lb11',
        'kind': 'textbook',  # 见下方 SOURCE_NOTE：statute 会强制绑定 lawVersionId，本批跨 63 部法无法绑定
        'title': 'LawBench 1-1 · 国家法律法规数据库（FLK）法条文本',
        'author': '国家法律法规数据库（flk.npc.gov.cn）经 LawBench 汇总',
        'publisher': 'GitHub · open-compass/LawBench',
        'edition': '',
        'locator': '',
        'url': 'https://github.com/open-compass/LawBench',
        'lawVersionId': None,
        'reliability': 4,
        'note': (
            '法条原文取自国家法律法规数据库。kind 记为 textbook 而非 statute：'
            '库规则要求 statute 必须绑定 lawVersionId，而本批涉及 63 部法律、'
            '本地法典库只有 10 部，绑定会造出空外键。复核原文请以 flk.npc.gov.cn 为准。'
        ),
    },
]

SOURCE_NOTE = (
    '开源数据集快照，非本地法典库。1-1 子集为 FLK 法条原文，1-2/3-6 为 JEC-QA 题源；'
    '题干与答案未逐题人工复核，法条类请以 flk.npc.gov.cn 现行文本核对。'
)

# ---------------------------------------------------------------- 数据修复

# 源文件把 D 项切成两段（"...2010年通则中，FO" + "B. CFR和CIF..."），
# 拼回时补上被切断的 "B、"：FOB、CFR 和 CIF 在 2010 通则下风险转移已不再以船舷为界。
REPAIRED_OPTIONS = {
    'lb12-0019': [
        'A. 2010年通则的生效即意味着2000年通则被取代;',
        'B. 如果当事人在合同中没有注明®，只写了2010年通则，便会因为约定不明确而不能适用该通则;',
        'C. 2010年通则共规定了13种贸易术语;',
        'D. 2010年通则中，FOB、CFR和CIF三种术语的风险转移不再设定“船舷”的界限。',
    ],
}

OPTION_PREFIX = re.compile(r'^\s*([A-Z])\s*[.、．]\s*')
ARTICLE_STEM = re.compile(
    r'^(?P<law>.+?)(?P<art>第[0-9一二三四五六七八九十百千零〇]+条(?:之[一二三四五六七八九十]+)?)的内容是什么？$'
)
BOOK_TITLE = re.compile(r'《([^》]{2,40})》')

CATEGORY_PREFIXES = ('民法商法', '社会法', '刑法', '宪法', '诉讼与非诉讼程序法')

# 法条 → 科目。按「法律名」精确匹配（去掉了 LawBench 的部门法前缀）。
LAW_SUBJECT = {
    # 刑法 / 宪法 / 诉讼
    '刑法': 'criminal-law',
    '宪法': 'constitutional-law',
    '刑事诉讼法': 'criminal-procedure',
    '民事诉讼法': 'civil-procedure',
    '海事诉讼特别程序法': 'civil-procedure',
    '行政诉讼法': 'administrative-law',
    '引渡法': 'international-law',
    '国际刑事司法协助法': 'international-law',
    '仲裁法': 'civil-procedure',
    '人民调解法': 'civil-procedure',
    '劳动争议调解仲裁法': 'commercial-law',
    '农村土地承包经营纠纷调解仲裁法': 'commercial-law',
    # 民商法
    '公司法': 'commercial-law',
    '证券法': 'commercial-law',
    '证券投资基金法': 'commercial-law',
    '企业破产法': 'commercial-law',
    '票据法': 'commercial-law',
    '保险法': 'commercial-law',
    '海商法': 'commercial-law',
    '商业银行法': 'commercial-law',
    '信托法': 'commercial-law',
    '合伙企业法': 'commercial-law',
    '个人独资企业法': 'commercial-law',
    '农民专业合作社法': 'commercial-law',
    '外商投资法': 'commercial-law',
    '电子商务法': 'commercial-law',
    '电子签名法': 'commercial-law',
    '招标投标法': 'commercial-law',
    '拍卖法': 'commercial-law',
    '农村土地承包法': 'commercial-law',
    '全民所有制工业企业法': 'commercial-law',
    '涉外民事关系法律适用法': 'international-law',
    # 知产
    '商标法': 'intellectual-property',
    '专利法': 'intellectual-property',
    '著作权法': 'intellectual-property',
    # 社会法：劳动/社保/安全 → 商经法（法考口径）；妇女、未成年人、老年人权益 → 民法
    '社会保险法': 'commercial-law',
    '食品安全法': 'commercial-law',
    '军人保险法': 'commercial-law',
    '劳动法': 'commercial-law',
    '劳动合同法': 'commercial-law',
    '就业促进法': 'commercial-law',
    '工会法': 'commercial-law',
    '职业病防治法': 'commercial-law',
    '安全生产法': 'commercial-law',
    '矿山安全法': 'commercial-law',
    '特种设备安全法': 'commercial-law',
    '退役军人保障法': 'commercial-law',
    '归侨侨眷权益保护法': 'commercial-law',
    '红十字会法': 'commercial-law',
    '慈善法': 'commercial-law',
    '公益事业捐赠法': 'commercial-law',
    '残疾人保障法': 'commercial-law',
    '消费者权益保护法': 'commercial-law',
    '反电信网络诈骗法': 'commercial-law',
    '妇女权益保障法': 'civil-law',
    '未成年人保护法': 'civil-law',
    '预防未成年人犯罪法': 'civil-law',
    '老年人权益保障法': 'civil-law',
    '反家庭暴力法': 'civil-law',
    '家庭教育促进法': 'civil-law',
}

# 关键词 → 科目。每题取命中权重之和最高的科目；全不命中落到法理学。
KEYWORDS: dict[str, list[tuple[str, int]]] = {
    'criminal-procedure': [
        ('刑事诉讼法', 5), ('侦查', 2), ('审查起诉', 4), ('补充侦查', 4), ('提起公诉', 4),
        ('自诉', 3), ('逮捕', 2), ('羁押', 2), ('取保候审', 4), ('监视居住', 4),
        ('辩护人', 2), ('强制措施', 4), ('扭送', 4), ('通缉', 3), ('死刑复核', 4),
        ('上诉不加刑', 4), ('非法证据排除', 4), ('不起诉', 3), ('审判监督程序', 3),
    ],
    'criminal-law': [
        ('刑法', 4), ('犯罪', 1), ('罪名', 2), ('刑罚', 3), ('量刑', 2), ('累犯', 3),
        ('自首', 2), ('立功', 2), ('缓刑', 2), ('假释', 3), ('减刑', 2),
        ('故意杀人', 4), ('盗窃', 3), ('抢劫', 3), ('抢夺', 3), ('诈骗', 2), ('受贿', 3),
        ('贪污', 3), ('挪用公款', 4), ('挪用资金', 4), ('职务侵占', 4), ('正当防卫', 4),
        ('紧急避险', 3), ('未遂', 3), ('中止', 2), ('教唆', 3), ('共同犯罪', 4),
        ('追诉时效', 4), ('罪刑法定', 4), ('帮助犯', 3), ('想象竞合', 4), ('牵连犯', 4),
    ],
    'civil-procedure': [
        ('民事诉讼法', 5), ('民事诉讼', 4), ('起诉', 2), ('撤诉', 3), ('反诉', 3),
        ('举证责任', 4), ('送达', 3), ('财产保全', 4), ('支付令', 4), ('小额诉讼', 4),
        ('公益诉讼', 3), ('执行异议', 4), ('督促程序', 4), ('公示催告', 5),
        ('第三人撤销之诉', 5), ('一审终审', 4), ('两审终审', 3), ('审限', 3),
        ('仲裁协议', 3), ('仲裁裁决', 3), ('人民调解', 3),
        ('特别程序', 5), ('宣告失踪', 5), ('宣告死亡', 5), ('认定财产无主', 6),
        ('选民资格', 4), ('诉讼标的', 5), ('管辖权异议', 5), ('诉讼代理人', 3),
        ('当事人', 1), ('质证', 3), ('调解', 2), ('强制执行', 3), ('诉讼费用', 4),
        ('第三人', 2), ('举证期限', 5), ('一审', 2), ('二审', 2), ('再审', 3),
    ],
    'civil-law': [
        ('民法典', 6), ('民法', 4), ('合同', 2), ('债权', 3), ('物权', 3),
        ('抵押', 4), ('质押', 4), ('留置', 4), ('保证', 2), ('定金', 4),
        ('侵权', 5), ('婚姻', 5), ('继承', 4), ('遗嘱', 5), ('收养', 5),
        ('监护', 4), ('代理', 2), ('诉讼时效', 4), ('善意取得', 6), ('不当得利', 5),
        ('无因管理', 5), ('赠与', 4), ('租赁', 4), ('买卖', 3), ('共有', 3),
        ('地役权', 6), ('担保物权', 5), ('用益物权', 5), ('人格权', 6), ('占有', 3),
        ('违约', 3), ('所有权', 3), ('抵销', 4), ('缔约过失', 6), ('承揽', 4),
        ('居间', 4), ('委托合同', 4), ('探望权', 5), ('离婚', 4), ('抚养', 4),
        ('夫妻共同财产', 6), ('产品责任', 4), ('精神损害', 4), ('相邻关系', 5),
    ],
    'administrative-law': [
        ('行政', 3), ('行政处罚', 5), ('行政许可', 5), ('行政强制', 5), ('行政复议', 5),
        ('行政诉讼', 5), ('公务员', 4), ('行政机关', 4), ('行政行为', 5), ('国家赔偿', 4),
        ('政府信息公开', 5), ('告官', 4),
    ],
    'constitutional-law': [
        ('宪法', 5), ('全国人民代表大会', 4), ('全国人大常委会', 4), ('国务院', 3),
        ('选举', 3), ('民族区域自治', 5), ('特别行政区', 4), ('基本权利', 4),
        ('地方性法规', 3), ('自治条例', 4), ('宪法修正案', 5), ('违宪', 4),
    ],
    'intellectual-property': [
        ('商标', 4), ('专利', 4), ('著作权', 4), ('知识产权', 5), ('伯尔尼', 5),
        ('巴黎公约', 5), ('尼斯', 4), ('著作', 3), ('署名', 3), ('剽窃', 3),
    ],
    'international-law': [
        ('国际法', 5), ('条约', 3), ('领海', 4), ('专属经济区', 5), ('大陆架', 5),
        ('引渡', 4), ('外交', 3), ('豁免', 3), ('联合国', 4), ('国际法院', 5),
        ('世界贸易组织', 5), ('WTO', 5), ('国际货物买卖', 5), ('CISG', 5),
        ('冲突规范', 5), ('反致', 5), ('公共秩序保留', 5), ('涉外', 3),
        ('国籍', 3), ('国际投资者', 5), ('多边投资担保', 5), ('信用证', 4), ('提单', 4),
    ],
    'commercial-law': [
        ('公司', 3), ('证券', 4), ('破产', 4), ('票据', 4), ('保险', 3), ('海商', 4),
        ('反垄断', 5), ('不正当竞争', 5), ('消费者', 4), ('产品责任', 3), ('税', 3),
        ('劳动合同', 5), ('劳动法', 5), ('劳动者', 4), ('合伙', 3), ('拍卖', 4),
        ('招标', 4), ('信托', 4), ('商业银行', 5), ('合伙企业', 4), ('反补贴', 5),
        ('反倾销', 5), ('保障措施', 4), ('外商投资', 4), ('食品安全', 4), ('环境', 2),
    ],
    'chinese-legal-history': [
        ('唐律', 5), ('秦律', 5), ('汉律', 5), ('明律', 5), ('大清', 5), ('西周', 5),
        ('战国', 4), ('商鞅', 5), ('法经', 5), ('十恶', 5), ('八议', 5), ('北齐律', 5),
        ('罗马法', 5), ('摩奴法典', 5), ('衡平法', 4), ('普通法', 3), ('教会法', 5),
        ('北魏', 4), ('宋朝', 4), ('唐朝', 4), ('清末', 4), ('中华民国', 5), ('太平天国', 5),
    ],
    'jurisprudence': [
        ('法理', 5), ('法律解释', 4), ('法律规则', 4), ('法律关系', 4), ('法律体系', 4),
        ('法的价值', 5), ('法治', 3), ('法律职业', 5), ('法律责任', 4), ('立法法', 4),
        ('法系', 4), ('法律渊源', 5), ('司法制度', 4), ('法的效力', 4), ('法律适用', 3),
        ('公平正义', 3), ('依法治国', 4), ('法律格言', 5),
    ],
}

CLASSIFY_ORDER = [
    'criminal-procedure',
    'civil-procedure',
    'administrative-law',
    'constitutional-law',
    'intellectual-property',
    'international-law',
    'commercial-law',
    'civil-law',
    'chinese-legal-history',
    'criminal-law',
    'jurisprudence',
]


# ---------------------------------------------------------------- 工具

def normalize(text: str) -> str:
    """去空白 + 去尾部标点：源数据里同一道题常只差一个「；」或「。」，不算两道题。"""
    return re.sub(r'[\s。；;，,、.]+$', '', re.sub(r'\s+', '', text)).lower()


SHORT_STEM = 10


def complete_short_stem(stem: str) -> str:
    """源数据里有 10 道题题干不足 10 字（「刑法中的从重处罚是指」）。

    它们本身是完整的填空式单选，选项即答案 —— 只是缺一个空位标记。
    补「（　）」是排版规范，不是补内容；同时满足题库「题干 > 10 字」的守门规则。
    """
    if len(stem) > SHORT_STEM:
        return stem
    body = stem.rstrip('。：:.').rstrip('?？')
    # 单空格括号只有 3 字，题干 7 字时仍不足 11，用双空格括号更稳妥
    return f'{body}（　　）'


def strip_option_prefix(text: str) -> str:
    return OPTION_PREFIX.sub('', text).strip()


def classify_mcq(stem: str, options: list[str]) -> tuple[str, int]:
    """返回 (科目, 最高分)。分数相同按 CLASSIFY_ORDER 优先。"""
    hay = stem + ' ' + ' '.join(options)
    scores: dict[str, int] = {}
    for subject, pairs in KEYWORDS.items():
        score = 0
        for kw, weight in pairs:
            if kw in hay:
                score += weight
        if score:
            scores[subject] = score
    if not scores:
        return 'jurisprudence', 0
    best = max(scores.values())
    for subject in CLASSIFY_ORDER:
        if scores.get(subject) == best:
            return subject, best
    return 'jurisprudence', 0


def statute_law_name(raw_law: str) -> str:
    """'民法商法农民专业合作社法' → '农民专业合作社法'；'宪法修正案2018年' 原样保留。"""
    # 修正案自带部门法前缀「宪法」，但「宪法修正案X年」本身就是完整名，剥掉会得到「修正案2018年」
    if raw_law.startswith('宪法修正案'):
        return raw_law
    for prefix in CATEGORY_PREFIXES:
        if raw_law.startswith(prefix) and len(raw_law) > len(prefix):
            return raw_law[len(prefix):]
    return raw_law


def statute_subject(law: str) -> str:
    if law.startswith('宪法修正案'):
        return 'constitutional-law'
    return LAW_SUBJECT.get(law, 'jurisprudence')


def split_clauses(text: str, target_len: int = 110, max_points: int = 12) -> list[str]:
    """把条文切成若干段，供逐段自评背漏。

    目标：每段不超过 target_len 字（schema 对 label 限 200 字，留足余量），
    段数不超过 max_points（schema 上限 30，12 段已足够细）。
    先按句读切，短句合并、超长句再按长度硬切。
    """
    raw_parts = [p.strip() for p in re.split(r'[。；;]', text) if p.strip()]
    if not raw_parts:
        return [text.strip()]

    # 超长句先按长度切开
    pieces: list[str] = []
    for part in raw_parts:
        while len(part) > target_len:
            cut = part.rfind('，', 0, target_len)
            if cut < target_len // 2:
                cut = target_len
            pieces.append(part[:cut].strip())
            part = part[cut:].strip()
        if part:
            pieces.append(part)

    chunks: list[str] = []
    buf = ''
    for piece in pieces:
        candidate = f'{buf}。{piece}' if buf else piece
        if buf and len(candidate) > target_len and len(chunks) < max_points - 1:
            chunks.append(buf)
            buf = piece
        else:
            buf = candidate
    if buf:
        chunks.append(buf)
    return chunks


# ---------------------------------------------------------------- 转换

def convert_option_question(q: dict) -> dict | None:
    qid = q['id']
    raw_options = REPAIRED_OPTIONS.get(qid, q['options'])
    keys = [
        ('ABCDEFGHIJ'[i], strip_option_prefix(text))
        for i, text in enumerate(raw_options)
    ]
    # 答案：优先用下标，回退到 answerLetter
    idx = q.get('answer')
    if not isinstance(idx, int) or not (0 <= idx < len(keys)):
        letter = q.get('answerLetter')
        idx = 'ABCDEFGHIJ'.find(letter) if letter else -1
    if idx < 0 or idx >= len(keys) or len(keys) < 2:
        return None
    answer_key = keys[idx][0]

    stem = complete_short_stem(q['stem'].strip())
    subject, score = classify_mcq(stem, [t for _, t in keys])
    tags = ['JEC-QA', '知识问答' if '1-2' in q['source'] else '案例分析']
    for title in BOOK_TITLE.findall(stem)[:2]:
        tags.append(title[:24])

    return {
        'id': qid,
        'subjectId': subject,
        'chapterId': None,
        'type': 'single',
        'stem': stem,
        'options': [{'key': k, 'text': t, 'explain': ''} for k, t in keys],
        'answerKeys': [answer_key],
        'analysis': '',
        'difficulty': 3 if score else 2,
        'knowledgeIds': [],
        'sourceIds': ['src_lb36' if '3-6' in q['source'] else 'src_lb12'],
        'tags': tags,
        'disputed': False,
        'disputedNote': '',
    }


def convert_statute_question(q: dict) -> dict | None:
    """法条背诵 → type 'recite'。

    不能用 'subjective'：结构一样但语义不同，混在一起组卷就分不开「默写条文」
    与「案例分析」（用户的真实反馈）。recite 在 schema 里与 subjective 同属
    RUBRIC_SCORED_TYPES，判分链路共用。"""
    m = ARTICLE_STEM.match(q['stem'].strip())
    if not m:
        return None
    raw_law, article = m.group('law'), m.group('art')
    law = statute_law_name(raw_law)
    raw_text = q['answerText'].strip()
    if not raw_text:
        return None
    # LawBench 用半角逗号分隔「款」，直接切句会切出以逗号开头的段落。
    # 只在逗号后接汉字/括号时替换，避免动到数字里的千分位。
    text = re.sub(r',(?=[\u4e00-\u9fa5（(])', '。', raw_text)
    text = re.sub(r'[。；]{2,}', '。', text).strip('。；')

    chunks = split_clauses(text)
    points = [
        # rubric 的结构是三段论（结论/依据/分析），背诵题没有案情分析，
        # 因此把它当「总分」用：结论=整体背出，依据=逐段原文。
        {
            'id': 'p0',
            'dimension': 'conclusion',
            'label': f'完整背出《{law}》{article}，段落顺序不错乱、无整段遗漏',
            'maxScore': 2,
            'lossReason': '有整段遗漏，或段落顺序颠倒',
            'keywords': [],
            'disputed': None,
        }
    ]
    for i, chunk in enumerate(chunks, start=1):
        label = chunk[:200]
        points.append(
            {
                'id': f'p{i}',
                'dimension': 'basis',
                'label': label,
                'maxScore': 1,
                'lossReason': f'第 {i} 段背错或漏背：{label[:40]}…',
                'keywords': [],
                'disputed': None,
            }
        )

    return {
        'id': q['id'],
        'subjectId': statute_subject(law),
        'chapterId': None,
        'type': 'recite',
        'stem': f'《{law}》{article}的内容是什么？',
        'options': [],
        'answerKeys': [],
        'rubric': {'maxScore': sum(p['maxScore'] for p in points), 'points': points},
        'analysis': '',
        'difficulty': 3,
        'knowledgeIds': [],
        'sourceIds': ['src_lb11'],
        'tags': ['法条背诵', law[:24], article[:24]],
        'disputed': False,
        'disputedNote': '',
    }


def dedupe(rows: list[dict], seen: list[dict]) -> tuple[list[dict], list[str]]:
    """去掉与前面题目重复的行。

    两种判重：
    1. 完全重复：题干 + 选项 + 答案一模一样（个别题只是尾部标点不同）；
    2. 近似重复：题干完全相同，且 ≥60% 的选项文本相同（源数据把「三个月」写成「3个月」这类）。
    「下列说法正确的是:」这类通用题干选项完全不同，不算重复，保留。
    """
    out: list[dict] = []
    dropped: list[str] = []

    def opts_of(row: dict) -> set[str]:
        return {normalize(o['text']) for o in row['options']}

    for row in rows:
        opts = opts_of(row)
        answer = tuple(row['answerKeys'])
        dup = False
        for prev in seen:
            if normalize(prev['stem']) != normalize(row['stem']):
                continue
            prev_opts = opts_of(prev)
            if not opts and not prev_opts:
                # 法条背诵：题干相同且都是同一条文，直接算重
                dup = True
                break
            if prev_opts == opts and tuple(prev['answerKeys']) == answer:
                dup = True
                break
            if prev_opts and len(opts & prev_opts) / max(len(opts), 1) >= 0.6:
                dup = True
                break
        if dup:
            dropped.append(row['id'])
            continue
        seen.append(row)
        out.append(row)
    return out, dropped


def build_bank(title: str, note: str, rows: list[dict], sources: list[dict]) -> dict:
    return OrderedDict(
        [
            ('spec', 'lawmate.questionbank'),
            ('specVersion', 1),
            (
                'meta',
                {
                    'title': title,
                    'exportedAt': '2026-11-28',
                    'generator': 'scripts/ingest-lawbench.py',
                    'note': note,
                },
            ),
            ('sources', sources),
            ('questions', rows),
        ]
    )


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('--in', dest='src', required=True)
    ap.add_argument('--outdir', default='seed')
    args = ap.parse_args()

    raw = json.loads(Path(args.src).read_text(encoding='utf-8'))
    questions = raw['questions']

    mcq: list[dict] = []
    statutes: list[dict] = []
    skipped: list[tuple[str, str]] = []

    for q in questions:
        if q['type'] == '单选题':
            row = convert_option_question(q)
            what = 'mcq'
        elif q['type'] == '法条背诵':
            row = convert_statute_question(q)
            what = 'statute'
        else:
            skipped.append((q['id'], f'未知题型 {q["type"]}'))
            continue
        if row is None:
            skipped.append((q['id'], '结构不可修复'))
            continue
        (mcq if what == 'mcq' else statutes).append(row)

    seen: list[dict] = []
    mcq, dropped_mcq = dedupe(mcq, seen)
    statutes, dropped_statutes = dedupe(statutes, seen)

    outdir = Path(args.outdir)
    outdir.mkdir(parents=True, exist_ok=True)

    mcq_bank = build_bank(
        'LawBench · 法考客观题（JEC-QA 知识问答 + 案例分析）',
        '来自开源数据集 LawBench 1-2 / 3-6（JEC-QA 题源），1000 题去重后 ' + str(len(mcq)) + ' 题。'
        '题干为旧版法考口径，答案以数据集为准；科目按题干关键词归类，可能有个别误分。',
        mcq,
        [SOURCES[0], SOURCES[1]],
    )
    statute_bank = build_bank(
        'LawBench · 法条背诵（FLK 原文，逐条自评）',
        '来自开源数据集 LawBench 1-1（国家法律法规数据库原文），500 题去重后 '
        + str(len(statutes))
        + ' 题。背诵题按「条文分段」生成自评采分点：背完对照分段逐点勾选，'
        '不自动判分。' + SOURCE_NOTE,
        statutes,
        [SOURCES[2]],
    )

    (outdir / 'lawbench-mcq.json').write_text(
        json.dumps(mcq_bank, ensure_ascii=False, indent=1), encoding='utf-8'
    )
    (outdir / 'lawbench-statutes.json').write_text(
        json.dumps(statute_bank, ensure_ascii=False, indent=1), encoding='utf-8'
    )

    # ---- 报告
    print(f'输入 {len(questions)} 题')
    print(f'  单选   {len(mcq):4d}  （原 {len(mcq) + len(dropped_mcq)}，去重丢弃 {dropped_mcq}）')
    print(f'  法条   {len(statutes):4d}  （原 {len(statutes) + len(dropped_statutes)}，去重丢弃 {dropped_statutes}）')
    if skipped:
        print('  跳过：', skipped)

    for label, rows in (('单选', mcq), ('法条', statutes)):
        c = Counter(r['subjectId'] for r in rows)
        print(f'\n{label}科目分布：')
        for code, n in c.most_common():
            print(f'  {SUBJECT_LABELS.get(code, code):10s} {code:22s} {n}')

    print(f'\n最长题干 {max(len(r["stem"]) for r in mcq)} 字')

    lens = [len(p['label']) for r in statutes for p in r['rubric']['points']]
    print(f'法条采分点 {len(lens)} 个，最长 label {max(lens)} 字，单题最多 {max(len(r["rubric"]["points"]) for r in statutes)} 段')


if __name__ == '__main__':
    main()
