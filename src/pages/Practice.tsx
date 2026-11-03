import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { db } from '@/db/db';
import { getSettings } from '@/db/repos/settings';
import { startSession } from '@/useCases/practice';
import { SCORING_POLICY_LABELS, SUBJECTS } from '@shared/constants';

export default function Practice() {
  const navigate = useNavigate();
  const [subjectId, setSubjectId] = useState('');
  const [count, setCount] = useState(10);
  const [mode, setMode] = useState<'practice' | 'exam'>('practice');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const settings = useLiveQuery(() => getSettings(), []);
  const available = useLiveQuery(async () => {
    const rows = await db.questions.toArray();
    return rows.filter(
      (q) =>
        q.status === 'active' &&
        q.reviewStatus === 'reviewed' &&
        (subjectId ? q.subjectId === subjectId : true),
    ).length;
  }, [subjectId], 0);

  async function handleStart() {
    if (!settings) return;
    setBusy(true);
    setError(null);
    try {
      const { session } = await startSession({
        mode,
        ...(subjectId ? { subjectId: subjectId as (typeof SUBJECTS)[number]['code'] } : {}),
        count,
        policy: settings.scoringPolicy,
        instantFeedback: mode === 'practice',
      });
      navigate(`/practice/session/${session.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mx-auto max-w-2xl">
      <header className="mb-6">
        <p className="text-xs tracking-widest text-accent uppercase">练习</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">开始一组题</h1>
        <p className="mt-2 text-sm text-muted">
          只抽「已审核」的题目。练习模式答完立即看解析，考试模式交卷后统一看结果。
        </p>
      </header>

      <div className="space-y-4">
        <label className="block">
          <span className="text-sm text-muted">科目</span>
          <select
            value={subjectId}
            onChange={(e) => setSubjectId(e.target.value)}
            className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm"
          >
            <option value="">全部科目</option>
            {SUBJECTS.map((s) => (
              <option key={s.code} value={s.code}>
                {s.name}
              </option>
            ))}
          </select>
        </label>

        <label className="block">
          <span className="text-sm text-muted">题量</span>
          <input
            type="number"
            min={1}
            max={100}
            value={count}
            onChange={(e) => setCount(Math.max(1, Math.min(100, Number(e.target.value) || 1)))}
            className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm tabular-nums"
          />
          <span className="mt-1 block text-xs text-muted">当前条件下可用 {available} 题</span>
        </label>

        <fieldset>
          <legend className="text-sm text-muted">模式</legend>
          <div className="mt-1 grid grid-cols-2 gap-2">
            {(
              [
                ['practice', '练习模式', '每题提交后立即看对错与解析'],
                ['exam', '考试模式', '只记录答案，交卷后才看结果'],
              ] as const
            ).map(([value, label, desc]) => (
              <label
                key={value}
                className={`cursor-pointer rounded-lg border px-3 py-2.5 text-sm ${
                  mode === value ? 'border-accent bg-accent-soft' : 'border-line'
                }`}
              >
                <input
                  type="radio"
                  name="mode"
                  className="sr-only"
                  checked={mode === value}
                  onChange={() => setMode(value)}
                />
                <span className="block font-medium">{label}</span>
                <span className="mt-0.5 block text-xs text-muted">{desc}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <div className="rounded-lg border border-line px-3 py-2 text-xs text-muted">
          评分口径：{settings ? SCORING_POLICY_LABELS[settings.scoringPolicy] : '读取中…'}
          <span className="ml-1">（在设置中修改，会话开始后不可更改）</span>
        </div>

        {error ? <p className="text-sm text-bad">{error}</p> : null}

        {available === 0 ? (
          <p className="text-sm text-bad">
            没有可练的题。请先到「题库」导入 JSON，并把题目标记为已核对。
          </p>
        ) : null}

        <button
          type="button"
          disabled={busy || available === 0}
          onClick={() => void handleStart()}
          className="w-full rounded-lg bg-accent px-4 py-2.5 text-sm font-medium text-white disabled:opacity-40"
        >
          {busy ? '创建会话…' : '开始'}
        </button>
      </div>
    </section>
  );
}
