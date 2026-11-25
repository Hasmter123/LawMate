/**
 * 资料中心：把 Markdown 讲义解析成知识点草稿 + 预检报告。
 *
 * 纯函数、只读——写库由调用方（导入面板）在用户确认后执行，本文件不碰 db。
 * 约定：
 * - `#` 一级标题 = 科目名，仅用于在前置块缺省时猜科目；
 * - `##` 二级标题 = 一个知识点，其下正文段落合成 summary（一段，≤500 字）；
 * - 无序列表项转成 elements（order 从 0 递增，去掉项目符号）；
 * - 文件开头可用 `key: value` 前置块声明 subject / chapter 代码。
 */
import { SUBJECTS } from '@shared/constants';

import { knowledgePointImportSchema } from '@/schemas';
import type { KnowledgeElement, KnowledgePointImport } from '@/schemas';

export interface ImportMarkdownError {
  title: string;
  reason: string;
}

export interface ImportMarkdownReport {
  total: number;
  newCount: number;
  dupCount: number;
  errors: ImportMarkdownError[];
}

export interface ImportMarkdownResult {
  drafts: KnowledgePointImport[];
  report: ImportMarkdownReport;
}

/** 与 idSchema 同规则，用于校验 chapter 等直取字段。 */
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const SUMMARY_MAX = 500;

/**
 * 稳定派生 id：同一份文件重复导入得到同一批 id。
 * 源串按约定 `kp:<subject>:<标题>`，标题多为中文不能直接当 id，故哈希成合法字符。
 */
function deriveId(subject: string, title: string): string {
  const src = `kp:${subject}:${title}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < src.length; i += 1) {
    h ^= src.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  const id = `kp-${subject}-${h.toString(16).padStart(8, '0')}`;
  return id.length > 64 ? id.slice(0, 64) : id;
}

/** 从一级标题猜科目：命中科目全名（含被标题包含 / 包含标题）或代码本身。 */
function guessSubject(h1: string | null): string | null {
  if (!h1) return null;
  const t = h1.trim();
  if (!t) return null;
  for (const s of SUBJECTS) {
    if (t === s.name || t.includes(s.name) || s.name.includes(t)) return s.code;
  }
  const lower = t.toLowerCase();
  for (const s of SUBJECTS) {
    if (lower === s.code) return s.code;
  }
  return null;
}

function headingLevel(line: string): number | null {
  const m = /^(#{1,6})[ \t]+/.exec(line);
  return m && m[1] ? m[1].length : null;
}

interface RawSection {
  title: string;
  paragraphs: string[];
  bullets: string[];
}

/**
 * 解析文件开头的前置块。支持两种写法：
 * 1. YAML 式 `---` 围栏；2. 首个 `#` 标题之前的裸 `key: value` 行。
 * 只认 ASCII 开头的键名，中文正文不会被误吞。
 */
function parseFrontMatter(lines: string[]): { values: Record<string, string>; start: number } {
  const values: Record<string, string> = {};
  let i = 0;
  if ((lines[0] ?? '').trim() === '---') {
    for (i = 1; i < lines.length; i += 1) {
      if ((lines[i] ?? '').trim() === '---') {
        i += 1;
        break;
      }
      const m = /^\s*([A-Za-z_][A-Za-z0-9_-]*)\s*:\s*(.*)$/.exec(lines[i] ?? '');
      if (m && m[1]) values[m[1]] = (m[2] ?? '').trim();
    }
    return { values, start: i };
  }
  while (i < lines.length) {
    const line = lines[i] ?? '';
    const t = line.trim();
    if (t.startsWith('#')) break;
    if (t === '') {
      i += 1;
      continue;
    }
    const m = /^\s*([A-Za-z_][A-Za-z0-9_-]*)\s*:\s*(.+)$/.exec(line);
    if (m && m[1]) {
      values[m[1]] = (m[2] ?? '').trim();
      i += 1;
      continue;
    }
    break;
  }
  return { values, start: i };
}

export function parseMarkdown(text: string): ImportMarkdownResult {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const { values: fm, start } = parseFrontMatter(lines);

  let h1: string | null = null;
  const sections: RawSection[] = [];
  let current: RawSection | null = null;

  for (let i = start; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    const level = headingLevel(line);
    if (level === 1) {
      if (!h1) h1 = line.replace(/^#[ \t]+/, '').trim();
      current = null;
      continue;
    }
    if (level === 2) {
      current = { title: line.replace(/^##[ \t]+/, '').trim(), paragraphs: [], bullets: [] };
      sections.push(current);
      continue;
    }
    if (!current) continue;
    const bullet = /^[ \t]*[-*+][ \t]+(.+)$/.exec(line);
    if (bullet && bullet[1]) {
      current.bullets.push(bullet[1].trim());
      continue;
    }
    const t = line.trim();
    if (t !== '') current.paragraphs.push(level ? t.replace(/^#+[ \t]*/, '') : t);
  }

  const report: ImportMarkdownReport = {
    total: sections.length,
    newCount: 0,
    dupCount: 0,
    errors: [],
  };

  if (sections.length === 0) {
    report.errors.push({ title: '(文件)', reason: '未找到任何 ## 二级标题知识点' });
    return { drafts: [], report };
  }

  const fmSubject = (fm.subject ?? '').trim();
  let subject: string;
  if (fmSubject) {
    if (!SUBJECTS.some((s) => s.code === fmSubject)) {
      report.errors.push({ title: '(科目)', reason: `subject 代码「${fmSubject}」不在科目表中` });
      return { drafts: [], report };
    }
    subject = fmSubject;
  } else {
    const guessed = guessSubject(h1);
    if (!guessed) {
      report.errors.push({
        title: '(科目)',
        reason: '无法从一级标题确定科目，请在文件开头声明 subject: <科目代码>',
      });
      return { drafts: [], report };
    }
    subject = guessed;
  }

  const fmChapter = (fm.chapter ?? '').trim();
  const chapterId = ID_PATTERN.test(fmChapter) ? fmChapter : null;

  const seen = new Set<string>();
  const drafts: KnowledgePointImport[] = [];

  for (const sec of sections) {
    if (!sec.title) {
      report.errors.push({ title: '(空标题)', reason: '## 后缺少知识点标题' });
      continue;
    }
    const id = deriveId(subject, sec.title);
    if (seen.has(id)) {
      report.dupCount += 1;
      continue;
    }
    const summary = sec.paragraphs.join('').slice(0, SUMMARY_MAX);
    // sourceIds 是必填输出字段（schema 用 default([]) 只补输入侧），每条显式给空数组
    const elements: KnowledgeElement[] = sec.bullets.map((content, order) => ({
      order,
      text: content,
      sourceIds: [],
    }));

    const parsed = knowledgePointImportSchema.safeParse({
      id,
      subjectId: subject,
      chapterId,
      parentId: null,
      type: 'concept',
      title: sec.title,
      summary,
      elements,
      status: 'draft',
      reviewStatus: 'draft',
    });
    if (!parsed.success) {
      const reason =
        parsed.error.issues
          .map((it) => `${it.path.join('.') || '字段'}: ${it.message}`)
          .join('；') || '校验失败';
      report.errors.push({ title: sec.title, reason });
      continue;
    }
    seen.add(id);
    drafts.push(parsed.data);
    report.newCount += 1;
  }

  return { drafts, report };
}
