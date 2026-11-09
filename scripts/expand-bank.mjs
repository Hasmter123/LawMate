#!/usr/bin/env node
/**
 * 批量补题展开器。
 *
 * 为什么要这个脚本：一题一份完整 JSON 太啰嗦（缩进、字段名占了 60% 的体积），
 * 手写也容易漏字段。这里用"一行一题"的紧凑格式书写，脚本负责展开成符合
 * questionBankSchema 的结构，并合并进 seed/simulated/<科目>.json。
 *
 * 行格式（以 | 分隔，选项之间用 ; 分隔）：
 *   章节code|题干|选项A;选项B;选项C;选项D|答案|解析|标签1,标签2
 *
 * 用法：node scripts/expand-bank.mjs <subjectCode> <txtFile> [sourceId]
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';

const [, , subjectCode, txtFile, sourceIdArg] = process.argv;
if (!subjectCode || !txtFile) {
  console.error('用法：node scripts/expand-bank.mjs <subjectCode> <txtFile> [sourceId]');
  process.exit(1);
}

const ROOT = process.cwd();
const TARGET = path.join(ROOT, 'seed', 'simulated', `${subjectCode}.json`);
const KEYS = ['A', 'B', 'C', 'D', 'E', 'F'];

const lines = readFileSync(txtFile, 'utf8')
  .split(/\r?\n/)
  .map((l) => l.trim())
  .filter((l) => l && !l.startsWith('#'));

const existing = existsSync(TARGET)
  ? JSON.parse(readFileSync(TARGET, 'utf8'))
  : { spec: 'lawmate.questionbank', specVersion: 1, meta: { title: `$ {subjectCode}` }, sources: [], questions: [] };

const sourceId = sourceIdArg || `src_ai_bulk_${subjectCode.replace(/-/g, '_')}`;
if (!existing.sources.some((s) => s.id === sourceId)) {
  existing.sources.push({
    id: sourceId,
    kind: 'ai_generated',
    title: `${subjectCode} · 按章节批量补题（AI 生成）`,
    author: 'LawMate AI',
    publisher: '',
    edition: '',
    locator: '批量补题',
    url: '',
    lawVersionId: null,
    reliability: 1,
    note: 'AI 依据现行法与教材通说生成，非真题、非官方答案。',
  });
}

// 已有题目的内容指纹，避免重复补同一道题
const seen = new Set(
  existing.questions.map((q) => `${q.chapterId}|${q.stem.replace(/\s+/g, '')}`),
);
// id 里保留完整科目码：早期用「取前两个字母」，结果 criminal-law 和 criminal-procedure
// 都变成 cr，两科的题合并时按 id 去重，会静默丢掉一半。科目码是唯一的，直接用。
const idPrefix = `q_${subjectCode.replace(/-/g, '_')}_bulk_`;
let nextId = 1;
for (const q of existing.questions) {
  if (q.id.startsWith(idPrefix)) {
    const n = Number(q.id.slice(idPrefix.length));
    if (Number.isFinite(n) && n >= nextId) nextId = n + 1;
  }
}
let added = 0;
let skipped = 0;

for (const line of lines) {
  const [chapterId, stem, rawOptions, answer, analysis = '', tags = ''] = line.split('|');
  if (!chapterId || !stem || !rawOptions || !answer) {
    console.error('格式错误，跳过：', line.slice(0, 40));
    continue;
  }
  const fp = `${chapterId}|${stem.replace(/\s+/g, '')}`;
  if (seen.has(fp)) {
    skipped += 1;
    continue;
  }
  seen.add(fp);

  const texts = rawOptions.split(';').map((t) => t.trim()).filter(Boolean);
  if (texts.length < 2) {
    console.error('选项不足，跳过：', stem.slice(0, 20));
    continue;
  }
  const keys = answer.trim().toUpperCase().split('');
  if (keys.some((k) => !KEYS.slice(0, texts.length).includes(k))) {
    console.error('答案不在选项内，跳过：', stem.slice(0, 20), answer);
    continue;
  }

  const id = `${idPrefix}${String(nextId).padStart(3, '0')}`;
  nextId += 1;

  existing.questions.push({
    id,
    subjectId: subjectCode,
    chapterId,
    type: keys.length > 1 ? 'multi' : 'single',
    stem,
    options: texts.map((t, i) => ({ key: KEYS[i], text: t, explain: '' })),
    answerKeys: keys,
    // 统一在解析末尾署明来源：界面与导出都靠这一句提醒"这是 AI 生成、需自行核对"
    analysis: analysis ? `${analysis}（AI 生成，需核对）` : '（AI 生成，需核对）',
    difficulty: 3,
    knowledgeIds: [],
    sourceIds: [sourceId],
    tags: tags ? tags.split(',').map((t) => t.trim()).filter(Boolean) : [],
    disputed: false,
    disputedNote: '',
    status: 'draft',
    reviewStatus: 'draft',
    reviewedAt: null,
    reviewedBy: null,
    examProfile: 'fakao',
    note: 'AI 模拟题｜按章节补题｜未经核对',
  });
  added += 1;
}

writeFileSync(TARGET, JSON.stringify(existing, null, 2), 'utf8');
console.log(`${subjectCode}: 新增 ${added} 题，跳过重复 ${skipped} 题，现共 ${existing.questions.length} 题`);
