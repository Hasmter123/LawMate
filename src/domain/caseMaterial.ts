import type { QuestionType } from '@/schemas';

/** 超过该字数的题干自动启用「案情材料」独立折叠对照区，避免手机端长距离来回滑动。 */
export const LONG_MATERIAL_THRESHOLD = 160;

export interface CaseMaterialSplit {
  /** 是否需要渲染独立的「案情材料」折叠对照区 */
  hasLongMaterial: boolean;
  /** 置于折叠滚动区内的案情/材料正文 */
  material: string;
  /** 独立展示在材料下方的设问；若整题无法拆出独立设问则为空字符串 */
  prompt: string;
}

const EXPLICIT_PROMPT_RE = /(【(?:问题|设问)】)/;
const LEADING_MATERIAL_TAG_RE = /^【(?:案情|材料|案情材料)】\s*/;

/**
 * 纯函数：按显式分段标记（【案情】/【问题】）或长题干阈值拆分案情材料与设问。
 * 保持完全确定性、无副作用，供 PracticeSession 渲染折叠对照区使用。
 */
export function splitCaseMaterial(stem: string, type: QuestionType): CaseMaterialSplit {
  const trimmed = stem.trim();
  if (!trimmed) {
    return { hasLongMaterial: false, material: '', prompt: '' };
  }

  // 1. 显式标记拆分：如「【案情】... \n\n【问题】...」
  const explicitMatch = EXPLICIT_PROMPT_RE.exec(trimmed);
  if (explicitMatch && explicitMatch.index > 0) {
    const rawMaterial = trimmed.slice(0, explicitMatch.index).trim();
    const prompt = trimmed.slice(explicitMatch.index).trim();
    if (rawMaterial.length > 0 && prompt.length > 0) {
      return {
        hasLongMaterial: true,
        material: rawMaterial.replace(LEADING_MATERIAL_TAG_RE, ''),
        prompt,
      };
    }
  }

  // 2. 主观题或达到长材料阈值：优先按段落拆分出末尾设问，拆不出则整段进入可折叠材料区
  const shouldUsePanel = type === 'subjective' || trimmed.length >= LONG_MATERIAL_THRESHOLD;
  if (!shouldUsePanel) {
    return { hasLongMaterial: false, material: '', prompt: trimmed };
  }

  const paragraphs = trimmed
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);

  if (paragraphs.length >= 2) {
    const last = paragraphs[paragraphs.length - 1]!;
    const head = paragraphs.slice(0, -1).join('\n\n');
    const looksLikePrompt = /[？?]|^(?:请|试|下列|关于|根据)/.test(last);
    if (looksLikePrompt && last.length <= 140 && head.length >= 60) {
      return {
        hasLongMaterial: true,
        material: head.replace(LEADING_MATERIAL_TAG_RE, ''),
        prompt: last,
      };
    }
  }

  return {
    hasLongMaterial: true,
    material: trimmed.replace(LEADING_MATERIAL_TAG_RE, ''),
    prompt: '',
  };
}
