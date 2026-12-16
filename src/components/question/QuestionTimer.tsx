import { useEffect, useState } from 'react';

/** 超过这个秒数，用时文字转琥珀色提醒（不弹窗、不打断心流）。 */
const WARN_AFTER_SECONDS = 90;

/**
 * 本题计时徽章。
 *
 * 由父组件用 key={question.id} 控制重置：切题就重挂载，不用在 effect 里手动清零
 * （那样漏一个依赖就会把上一题的时间带过来）。
 */
export function QuestionTimer({ compact = false }: { compact?: boolean }) {
  const [seconds, setSeconds] = useState(0);

  useEffect(() => {
    const id = window.setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, []);

  if (compact) {
    return (
      <span
        title="本题用时"
        className={`text-[10.5px] leading-none tabular-nums ${
          seconds >= WARN_AFTER_SECONDS ? 'font-medium text-warn' : 'text-faint'
        }`}
      >
        {seconds}s
      </span>
    );
  }

  return (
    <span
      title="本题用时"
      className={`inline-flex items-center rounded-full border border-line bg-surface-2 px-2.5 py-0.5 text-xs tabular-nums ${
        seconds >= WARN_AFTER_SECONDS ? 'text-warn' : 'text-muted'
      }`}
    >
      本题 {seconds} 秒
    </span>
  );
}
