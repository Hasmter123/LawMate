/**
 * 旧法时效检测（纯函数，完全离线且确定性输出）。
 *
 * 用于题库 JSON 导入预检时扫描题干与解析，提示可能引用了已废止旧法的题目。
 */
export const LEGACY_LAW_KEYWORDS = [
  '合同法',
  '物权法',
  '担保法',
  '婚姻法',
  '继承法',
  '侵权责任法',
  '民法通则',
  '民法总则',
] as const;

export type LegacyLawKeyword = (typeof LEGACY_LAW_KEYWORDS)[number];

/**
 * 扫描题干与解析中是否包含已废止的旧法名称，按固定顺序返回命中的去重关键词。
 * 排除「劳动合同法」等现行有效法律，避免误报「合同法」。
 */
export function scanLegacyLaws(stem: string, analysis = ''): LegacyLawKeyword[] {
  const combined = `${stem}\n${analysis}`.replaceAll('劳动合同法', '');
  const matched: LegacyLawKeyword[] = [];
  for (const keyword of LEGACY_LAW_KEYWORDS) {
    if (combined.includes(keyword)) {
      matched.push(keyword);
    }
  }
  return matched;
}
