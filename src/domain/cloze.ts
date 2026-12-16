/**
 * 法定期间 / 易混数字遮字挖空（Cloze）语法解析工具。
 *
 * 语法约定：使用 `{{...}}` 包裹核心数字、法定期间或关键构成要件，例如：
 * `民事诉讼中，当事人不服第一审判决的，有权在判决书送达之日起 {{15日}} 内提起上诉。`
 */
import type { Card } from '@/schemas';

export type CardType = 'standard' | 'cloze';

export type ClozeSegment =
  | { kind: 'text'; text: string }
  | { kind: 'blank'; index: number; answer: string };

const CLOZE_RE = /\{\{([^{}]+?)\}\}/g;

/** 将包含 `{{...}}` 的文本拆分为普通文本段与按序编号的遮挡挖空段。 */
export function parseClozeSegments(text: string): ClozeSegment[] {
  if (!text) return [];
  const segments: ClozeSegment[] = [];
  let lastIndex = 0;
  let blankIndex = 0;
  CLOZE_RE.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = CLOZE_RE.exec(text)) !== null) {
    const answer = (match[1] ?? '').trim();
    if (!answer) continue;
    if (match.index > lastIndex) {
      segments.push({ kind: 'text', text: text.slice(lastIndex, match.index) });
    }
    segments.push({ kind: 'blank', index: blankIndex, answer });
    blankIndex += 1;
    lastIndex = CLOZE_RE.lastIndex;
  }

  if (lastIndex < text.length) {
    segments.push({ kind: 'text', text: text.slice(lastIndex) });
  }
  return segments;
}

export function hasClozeSyntax(text: string): boolean {
  CLOZE_RE.lastIndex = 0;
  return CLOZE_RE.test(text);
}

export function countClozeBlanks(text: string): number {
  return parseClozeSegments(text).filter((s) => s.kind === 'blank').length;
}

/** 将 `{{15日}}` 渲染为纯文本预览（用于卡片库列表摘要，保留语义不露原始花括号）。 */
export function stripClozeMarkers(text: string): string {
  return text.replace(CLOZE_RE, (_, inner: string) => `【${inner.trim()}】`);
}

/** 兼容旧数据：缺省 cardType 视为 standard；显式为 cloze 时返回 cloze。 */
export function resolveCardType(card: Pick<Card, 'cardType'>): CardType {
  return card.cardType === 'cloze' ? 'cloze' : 'standard';
}
