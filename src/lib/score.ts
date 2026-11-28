/** 分值展示：整数不带小数，半分保留一位（半对得 maxScore × 0.5）。 */
export function formatScore(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}
