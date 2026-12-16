/**
 * 刷题页阅读偏好（三档阅读密度 + 人物代号微高亮开关），持久化到 localStorage。
 *
 * 规范：
 * - 紧凑模式：题干 14px / 选项 13.5px / 解析 13.5px / 行高 1.6
 * - 标准模式（默认）：题干 15px / 选项 14px / 解析 14px / 行高 1.72
 * - 宽松模式：题干 16.5px / 选项 15px / 解析 15px / 行高 1.8
 */
export type ReadingDensity = 'compact' | 'standard' | 'relaxed';

export const READING_DENSITY_KEY = 'lawmate.readingDensity';
export const HIGHLIGHT_ACTORS_KEY = 'lawmate.highlightActors';

export interface ReadingScale {
  density: ReadingDensity;
  label: string;
  desc: string;
  stemFontPx: number;
  stemLineHeight: number;
  optionFontPx: number;
  optionLineHeight: number;
  analysisFontPx: number;
  analysisLineHeight: number;
}

export const READING_SCALES: Record<ReadingDensity, ReadingScale> = {
  compact: {
    density: 'compact',
    label: '紧凑',
    desc: '题干 14px · 选项 13.5px',
    stemFontPx: 14,
    stemLineHeight: 1.6,
    optionFontPx: 13.5,
    optionLineHeight: 1.55,
    analysisFontPx: 13.5,
    analysisLineHeight: 1.6,
  },
  standard: {
    density: 'standard',
    label: '标准',
    desc: '题干 15px · 选项 14px',
    stemFontPx: 15,
    stemLineHeight: 1.72,
    optionFontPx: 14,
    optionLineHeight: 1.6,
    analysisFontPx: 14,
    analysisLineHeight: 1.65,
  },
  relaxed: {
    density: 'relaxed',
    label: '宽松',
    desc: '题干 16.5px · 选项 15px',
    stemFontPx: 16.5,
    stemLineHeight: 1.8,
    optionFontPx: 15,
    optionLineHeight: 1.68,
    analysisFontPx: 15,
    analysisLineHeight: 1.75,
  },
};

export const READING_DENSITY_LIST: readonly ReadingDensity[] = ['compact', 'standard', 'relaxed'];

export function loadReadingDensity(): ReadingDensity {
  try {
    const raw = localStorage.getItem(READING_DENSITY_KEY);
    if (raw === 'compact' || raw === 'standard' || raw === 'relaxed') return raw;
  } catch {
    /* ignore storage error */
  }
  return 'standard';
}

export function saveReadingDensity(density: ReadingDensity): void {
  try {
    localStorage.setItem(READING_DENSITY_KEY, density);
  } catch {
    /* ignore storage error */
  }
}

export function loadHighlightActors(): boolean {
  try {
    const raw = localStorage.getItem(HIGHLIGHT_ACTORS_KEY);
    if (raw === '0') return false;
  } catch {
    /* ignore storage error */
  }
  return true;
}

export function saveHighlightActors(enabled: boolean): void {
  try {
    localStorage.setItem(HIGHLIGHT_ACTORS_KEY, enabled ? '1' : '0');
  } catch {
    /* ignore storage error */
  }
}
