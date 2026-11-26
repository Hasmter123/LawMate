import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import { Segmented } from '@/components/kit';
import { btn } from '@/components/ui';
import { getSettings, updateSettings } from '@/db/repos/settings';
import { applyTheme, type ThemeMode } from '@/lib/theme';
import { APP_VERSION, SCORING_POLICY_LABELS } from '@shared/constants';
import type { AppSettings, ScoringPolicy } from '@/schemas';

const DECISIONS = [
  ['运行时', 'Hermes 内置 Node 22，依赖只装项目本地'],
  ['代码组织', '单包 + @shared 别名，不上 workspace'],
  ['多选评分', '法考口径：少选、多选、错选均不得分'],
  ['复习算法', 'SM-2 起步，接口按 FSRS 形状预留'],
  ['设备同步', '仅手动快照导出/导入'],
  ['Obsidian', '单向导入，只读源目录'],
  ['Android', 'Capacitor 打包 APK；PWA 保留为桌面与临时入口'],
  ['题库来源', '公开法考真题 + 逐题来源链接，人工核对后启用'],
  ['AI 功能', '不做 AI 助教（2026-11-25 决定），题库中的 AI 模拟题按来源打徽章'],
] as const;

function SettingsForm() {
  const settings = useLiveQuery(() => getSettings(), []);
  const [draft, setDraft] = useState<AppSettings | null>(null);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (settings && !draft) setDraft(settings);
  }, [settings, draft]);

  if (!draft) return <p className="text-sm text-muted">读取设置…</p>;

  async function save() {
    if (!draft) return;
    try {
      await updateSettings(draft);
      setSaved(true);
      setError(null);
      window.setTimeout(() => setSaved(false), 2000);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <div className="space-y-4 rounded-xl border border-line p-5">
      <label className="block text-sm">
        <span className="text-muted">多选 / 不定项评分口径</span>
        <select
          value={draft.scoringPolicy}
          onChange={(e) => setDraft({ ...draft, scoringPolicy: e.target.value as ScoringPolicy })}
          className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2"
        >
          {Object.entries(SCORING_POLICY_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <span className="mt-1 block text-xs text-muted">
          只影响新开的会话；已有成绩按当时的口径保留，不会被改写。
        </span>
      </label>

      <div className="grid grid-cols-2 gap-3">
        <label className="block text-sm">
          <span className="text-muted">每日新卡上限</span>
          <input
            type="number"
            min={0}
            max={500}
            value={draft.dailyNewCards}
            onChange={(e) => setDraft({ ...draft, dailyNewCards: Number(e.target.value) || 0 })}
            className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 tabular-nums"
          />
        </label>
        <label className="block text-sm">
          <span className="text-muted">每日复习上限</span>
          <input
            type="number"
            min={0}
            max={2000}
            value={draft.dailyReviewLimit}
            onChange={(e) => setDraft({ ...draft, dailyReviewLimit: Number(e.target.value) || 0 })}
            className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 tabular-nums"
          />
        </label>
        <label className="col-span-2 block text-sm">
          <span className="text-muted">错题「已掌握」判定（连续答对次数）</span>
          <input
            type="number"
            min={1}
            max={10}
            value={draft.masteryConsecutiveCorrect}
            onChange={(e) =>
              setDraft({ ...draft, masteryConsecutiveCorrect: Number(e.target.value) || 1 })
            }
            className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 tabular-nums"
          />
        </label>
      </div>

      <div className="flex items-center gap-3">
        <button type="button" onClick={() => void save()} className={btn.primary}>
          保存设置
        </button>
        {saved ? <span className="text-xs text-good">已保存</span> : null}
        {error ? <span className="text-xs text-bad">{error}</span> : null}
      </div>
    </div>
  );
}

/** 外观：三态主题。选完立刻生效（不必等"保存设置"），同时写回设置。 */
function ThemePicker() {
  const settings = useLiveQuery(() => getSettings(), []);
  const [busy, setBusy] = useState(false);
  const mode: ThemeMode = settings?.theme ?? 'system';

  async function pick(next: ThemeMode) {
    if (busy || next === mode) return;
    setBusy(true);
    try {
      applyTheme(next);
      await updateSettings({ theme: next });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border border-line px-5 py-4">
      <div>
        <p className="text-sm font-medium">主题</p>
        <p className="mt-0.5 text-xs text-muted">夜间模式为暖灰护眼底，不纯黑</p>
      </div>
      <Segmented<ThemeMode>
        label="主题"
        value={mode}
        onChange={(next) => void pick(next)}
        options={[
          { value: 'system', label: '跟随系统' },
          { value: 'light', label: '日间' },
          { value: 'dark', label: '夜间' },
        ]}
      />
    </div>
  );
}

export default function Settings() {
  return (
    <section className="mx-auto max-w-3xl">
      <header className="mb-6">
        <h1 className="text-2xl font-semibold tracking-[-0.015em] text-ink">系统</h1>
        <p className="mt-1.5 max-w-[58ch] text-sm leading-relaxed text-muted">
          评分口径、复习上限与本地数据。改动只影响之后新开的会话。
        </p>
      </header>

      <h2 className="mb-2 text-sm font-medium">练习与复习</h2>
      <SettingsForm />

      <h2 className="mt-8 mb-2 text-sm font-medium">外观</h2>
      <ThemePicker />

      <h2 className="mt-8 mb-2 text-sm font-medium">数据与服务</h2>
      <div className="divide-y divide-line rounded-xl border border-line">
        <Link to="/settings/data" className="block px-5 py-4 hover:bg-surface-2/60">
          <p className="text-sm font-medium">数据与备份</p>
          <p className="mt-0.5 text-xs text-muted">存储占用、持久化状态、导出与恢复</p>
        </Link>
      </div>

      <div className="mt-8">
        <h2 className="text-sm font-medium">已锁定的技术决策</h2>
        <dl className="mt-3 divide-y divide-line rounded-xl border border-line text-sm">
          {DECISIONS.map(([k, v]) => (
            <div key={k} className="flex gap-4 px-5 py-2.5">
              <dt className="w-24 shrink-0 text-muted">{k}</dt>
              <dd className="flex-1">{v}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-xs text-muted">
          决策记录见 <code className="font-mono">docs/adr/</code>，每条含选项、利弊与结论。
        </p>
      </div>

      <p className="mt-8 text-xs text-muted">法研 v{APP_VERSION} · 本地优先 · 数据不出本机</p>
    </section>
  );
}
