/**
 * 存量记忆卡结构识别（纯函数）：
 * 判断一张旧版卡片是否仍为“长题干 + 选项”粗放结构，供 v5 迁移与备份恢复标记 `needsRefactor`。
 */
import type { Card } from '@/schemas';

const OPTION_LINE_RE = /(?:^|[\n\r\s])[A-D][.、．]\s*\S/;

export function detectCardNeedsRefactor(
  card: Pick<Card, 'cardType' | 'front' | 'back' | 'frontTitle'>,
): boolean {
  if (card.cardType === 'cloze') return false;
  // 已经有结构化精炼设问且篇幅短的原子卡不需要清洗
  if (card.frontTitle && card.frontTitle.trim().length > 0 && card.frontTitle.trim().length <= 60) {
    return false;
  }
  const front = (card.front ?? '').trim();
  const back = (card.back ?? '').trim();
  if (front.length > 80) return true;
  if (OPTION_LINE_RE.test(front) || OPTION_LINE_RE.test(back)) return true;
  return false;
}
