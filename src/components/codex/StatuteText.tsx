/**
 * 法条正文：限定词高亮与挖空背诵。
 *
 * 条文逐字入库，这里只做切分渲染，绝不 trim、改写或拼接原文；
 * 挖空只遮关键词，非关键词永远按原样输出。
 */
import { useState, type ReactNode } from 'react';

const KEYWORDS = ['应当', '不得', '但是', '除外', '无效', '善意', '可以', '推定', '视为'] as const;
const KEYWORD_SET: ReadonlySet<string> = new Set(KEYWORDS);
const KEYWORD_SPLIT = new RegExp(`(${KEYWORDS.join('|')})`, 'g');

export function StatuteText({ paragraphs, cloze }: { paragraphs: readonly string[]; cloze: boolean }) {
  const [revealed, setRevealed] = useState<ReadonlySet<string>>(() => new Set());

  function reveal(key: string) {
    setRevealed((prev) => (prev.has(key) ? prev : new Set(prev).add(key)));
  }

  return (
    <div className="space-y-1">
      {paragraphs.map((text, paragraphIndex) => {
        const nodes: ReactNode[] = [];
        let offset = 0;
        for (const part of text.split(KEYWORD_SPLIT)) {
          const start = offset;
          offset += part.length;
          if (!KEYWORD_SET.has(part)) {
            nodes.push(part);
            continue;
          }
          const key = `${paragraphIndex}:${start}`;
          nodes.push(
            cloze && !revealed.has(key) ? (
              <button
                key={key}
                type="button"
                aria-label="点击揭晓挖空"
                onClick={() => reveal(key)}
                className="inline-block cursor-pointer rounded-sm bg-surface-2 p-0 whitespace-nowrap select-none hover:bg-surface-3"
              >
                {/* 占位撑起等宽遮罩，但整词对读屏与高对比模式都不可见（text-transparent 在强制配色下会被还原成可见） */}
                <span aria-hidden="true" className="invisible">
                  {part}
                </span>
              </button>
            ) : (
              <mark
                key={key}
                className="lm-cloze-reveal rounded-[3px] bg-accent-soft px-0.5 font-medium text-accent underline decoration-accent/45 decoration-1 underline-offset-2"
              >
                {part}
              </mark>
            ),
          );
        }
        return (
          <p
            key={paragraphIndex}
            className="lm-prose text-[12.5px] leading-relaxed whitespace-pre-line text-ink-2"
          >
            {nodes}
          </p>
        );
      })}
    </div>
  );
}