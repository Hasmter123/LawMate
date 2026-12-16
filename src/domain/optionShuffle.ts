/**
 * 错题重刷防背答案：客观题选项乱序与索引双向映射（纯函数）。
 *
 * 设计要点：
 * - 同一会话 + 同一题用确定性伪随机种子打乱，刷新续答时选项顺序不变；
 * - 每次新开错题重刷会话（sessionId 不同）都会重新打乱顺序；
 * - 屏幕展示字母重新编号为 A/B/C/D…，提交判分与落库仍使用原始 `originalKey`，
 *   确保历史作答记录与原题解析完全一致。
 */
import type { Question, QuestionOption } from '@/schemas';

export interface DisplayOption {
  /** 屏幕上展示给用户的选项字母（A/B/C/D…） */
  displayKey: string;
  /** 题库中该选项的原始 key（用于判分与落库） */
  originalKey: string;
  text: string;
  explain: string;
}

const DISPLAY_KEYS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

function hashSeed(seed: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h || 1;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 构建展示用选项列表。
 * - `enabled = false` 或判断题（tf）保持原始顺序；
 * - `enabled = true` 时按 `seed` 打乱，并保证 ≥2 项时尽量不与原序完全相同。
 */
export function buildDisplayOptions(
  question: Pick<Question, 'type' | 'options'>,
  enabled: boolean,
  seed: string,
): DisplayOption[] {
  const raw: QuestionOption[] = question.options;
  if (!enabled || question.type === 'tf' || raw.length < 2) {
    return raw.map((o) => ({
      displayKey: o.key,
      originalKey: o.key,
      text: o.text,
      explain: o.explain,
    }));
  }

  const rng = mulberry32(hashSeed(seed));
  const arr = [...raw];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
  }

  // 若恰好洗回原序，做一次确定性循环左移，避免用户以为"没打乱"
  const unchanged = arr.every((item, idx) => item.key === raw[idx]?.key);
  if (unchanged && arr.length >= 2) {
    const first = arr.shift()!;
    arr.push(first);
  }

  return arr.map((o, idx) => ({
    displayKey: DISPLAY_KEYS[idx] ?? o.key,
    originalKey: o.key,
    text: o.text,
    explain: o.explain,
  }));
}

/** 将原始答案 key（如 ['B']）映射为当前屏幕展示字母（如 ['A']），按字母序排列。 */
export function mapOriginalKeysToDisplay(
  originalKeys: readonly string[],
  displayOptions: readonly DisplayOption[],
): string[] {
  const byOriginal = new Map(displayOptions.map((o) => [o.originalKey, o.displayKey]));
  return originalKeys
    .map((k) => byOriginal.get(k) ?? k)
    .sort((a, b) => a.localeCompare(b));
}
