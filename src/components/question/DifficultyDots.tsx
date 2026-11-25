/**
 * 难度点阵：五个点，实心表示级数。
 *
 * 原来是一枚写着"难度 3"的小标签，和题型、科目并列——三枚同形状、同字号的小方块，
 * 扫一行列表时眼睛要靠读字才能分辨，等于白占位。点阵是形状差异，一眼就能比。
 * 无障碍上用 role="img" + aria-label 给出数值，不依赖颜色。
 */
const MAX = 5;

export function DifficultyDots({ value, className = '' }: { value: number; className?: string }) {
  const level = Math.min(MAX, Math.max(1, Math.round(value)));
  return (
    <span
      role="img"
      aria-label={`难度 ${level} / ${MAX}`}
      title={`难度 ${level} / ${MAX}`}
      className={`inline-flex items-center gap-[3.5px] ${className}`}
    >
      {Array.from({ length: MAX }, (_, i) => (
        <span
          key={i}
          aria-hidden="true"
          className={`h-[6px] w-[6px] rounded-full ${
            i < level ? 'bg-ink-2' : 'border border-line-strong'
          }`}
        />
      ))}
    </span>
  );
}
