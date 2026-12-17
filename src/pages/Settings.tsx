import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import { BackupReminderBanner } from '@/components/BackupReminderBanner';
import { Segmented } from '@/components/kit';
import { btn } from '@/components/ui';
import { getSettings, updateSettings } from '@/db/repos/settings';
import { formatBytes, requestPersistentStorage, type StorageStatus } from '@/lib/storage';
import {
  applySurfaceMode,
  applyTheme,
  getSurfaceMode,
  SURFACE_CHANGE_EVENT,
  type SurfaceMode,
  type ThemeMode,
} from '@/lib/theme';
import { APP_VERSION, SCORING_POLICY_LABELS } from '@shared/constants';
import type { AppSettings, ScoringPolicy } from '@/schemas';

const DECISIONS = [
  ['运行时', 'Hermes 内置 Node 22，依赖只装项目本地'],
  ['代码组织', '单包 + @shared 别名，不上 workspace'],
  ['多选评分', '法考口径：少选、多选、错选均不得分'],
  ['复习算法', 'SM-2 起步，接口按 FSRS 形状预留'],
  ['设备同步', '仅手动快照导出/导入'],
  ['Obsidian', '单向导入，只读源目录'],
  ['移动端', 'Capacitor 打包 Android APK / iOS IPA；PWA 保留为桌面与临时入口'],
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
  const [surface, setSurface] = useState<SurfaceMode>(() => getSurfaceMode());
  const mode: ThemeMode = settings?.theme ?? 'system';

  useEffect(() => {
    const onSurface = (e: Event) => {
      const next = (e as CustomEvent<SurfaceMode>).detail;
      if (next === 'glass' || next === 'paper') setSurface(next);
    };
    window.addEventListener(SURFACE_CHANGE_EVENT, onSurface);
    return () => window.removeEventListener(SURFACE_CHANGE_EVENT, onSurface);
  }, []);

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

  function pickSurface(next: SurfaceMode) {
    if (next === surface) return;
    setSurface(applySurfaceMode(next));
  }

  return (
    <div className="space-y-3 rounded-xl border border-line bg-card/70 px-5 py-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-sm font-medium">主题</p>
        </div>
        <Segmented<ThemeMode>
          label="主题"
          value={mode}
          onChange={(next) => void pick(next)}
          options={[
            { value: 'system', label: '系统' },
            { value: 'light', label: '日间' },
            { value: 'dark', label: '夜间' },
          ]}
        />
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-line pt-3">
        <div>
          <p className="text-sm font-medium">界面质感</p>
          <p className="text-xs text-muted">液态玻璃为桌面端推荐磨砂光感材质</p>
        </div>
        <Segmented<SurfaceMode>
          label="界面质感"
          value={surface}
          onChange={pickSurface}
          options={[
            { value: 'glass', label: '液态玻璃' },
            { value: 'paper', label: '经典宣纸' },
          ]}
        />
      </div>
    </div>
  );
}

function StorageProtectionRow() {
  const [status, setStatus] = useState<StorageStatus | null>(null);

  useEffect(() => {
    let cancelled = false;
    requestPersistentStorage()
      .then((s) => {
        if (!cancelled) setStatus(s);
      })
      .catch(() => {
        if (!cancelled) setStatus({ supported: false, persisted: false, usageBytes: 0, quotaBytes: 0 });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const label =
    status === null
      ? '正在读取存储保护状态…'
      : !status.supported
        ? '当前浏览器不支持持久化存储接口，建议定期手动备份'
        : status.persisted
          ? `已开启持久化存储保护（已用 ${formatBytes(status.usageBytes)} / ${formatBytes(status.quotaBytes)}）`
          : `未授予持久化存储保护（已用 ${formatBytes(status.usageBytes)}），清缓存可能丢数据`;

  return (
    <div className="px-5 py-3.5 text-xs">
      <p className="font-medium text-ink-2">存储保护状态（只读）</p>
      <p
        className={`mt-0.5 ${
          status?.persisted ? 'text-good' : status === null ? 'text-muted' : 'text-warn'
        }`}
      >
        {label}
      </p>
    </div>
  );
}

export default function Settings() {
  return (
    <section className="mx-auto max-w-3xl">
      <header className="mb-6">
        <h1 className="text-2xl font-semibold tracking-[-0.015em] text-ink">系统</h1>
      </header>

      <div className="mb-6">
        <BackupReminderBanner />
      </div>

      <h2 className="mb-2 text-sm font-medium">练习与复习</h2>
      <SettingsForm />

      <h2 className="mt-8 mb-2 text-sm font-medium">外观</h2>
      <ThemePicker />

      <h2 className="mt-8 mb-2 text-sm font-medium">数据与服务</h2>
      <div className="divide-y divide-line rounded-xl border border-line">
        <StorageProtectionRow />
        <Link to="/settings/data" className="block px-5 py-4 hover:bg-surface-2/60">
          <p className="text-sm font-medium">数据与备份</p>
          <p className="mt-0.5 text-xs text-muted">存储占用、持久化状态、导出与恢复</p>
        </Link>
      </div>

      <details className="mt-8 rounded-xl border border-line px-5 py-4">
        <summary className="cursor-pointer list-none text-sm font-medium text-ink-2">
          技术决策（{DECISIONS.length} 条）
        </summary>
        <dl className="mt-3 divide-y divide-line text-sm">
          {DECISIONS.map(([k, v]) => (
            <div key={k} className="flex gap-4 px-5 py-2.5">
              <dt className="w-24 shrink-0 text-muted">{k}</dt>
              <dd className="flex-1">{v}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-xs text-muted">
          详见 <code className="font-mono">docs/adr/</code>
        </p>
      </details>

      <p className="mt-8 text-xs text-muted">法研 v{APP_VERSION} · 本地优先 · 数据不出本机</p>
    </section>
  );
}
