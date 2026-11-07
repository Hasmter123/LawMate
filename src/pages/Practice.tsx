import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { db } from '@/db/db';
import { getSettings } from '@/db/repos/settings';
import { startSession } from '@/useCases/practice';
import { SCORING_POLICY_LABELS, SUBJECTS, CHAPTERS } from '@shared/constants';

export default function Practice() {
  const navigate = useNavigate();
  const [subjectId, setSubjectId] = useState('');
  const [chapterId, setChapterId] = useState('');
  const [count, setCount] = useState(10);
  const [mode, setMode] = useState<'practice' | 'exam'>('practice');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const settings = useLiveQuery(() => getSettings(), []);

  // 一次读出各科、各章存量：卡片上直接显示"这科/这章有多少题"，不用先点进去试。
  const counts = useLiveQuery(async () => {
    const rows = await db.questions.toArray();
    const bySubject: Record<string, number> = {};
    const byChapter: Record<string, number> = {};
    let all = 0;
    for (const q of rows) {
      if (q.status === 'retired') continue;
      bySubject[q.subjectId] = (bySubject[q.subjectId] ?? 0) + 1;
      if (q.chapterId) byChapter[q.chapterId] = (byChapter[q.chapterId] ?? 0) + 1;
      all += 1;
    }
    return { all, bySubject, byChapter };
  }, [], { all: 0, bySubject: {} as Record<string, number>, byChapter: {} as Record<string, number> });

  const chapters = subjectId ? (CHAPTERS[subjectId] ?? []) : [];
  const available = chapterId
    ? (counts.byChapter[chapterId] ?? 0)
    : subjectId
      ? (counts.bySubject[subjectId] ?? 0)
      : counts.all;

  async function handleStart() {
    if (!settings) return;
    setBusy(true);
    setError(null);
    try {
      const { session } = await startSession({
        mode,
        ...(subjectId ? { subjectId: subjectId as (typeof SUBJECTS)[number]['code'] } : {}),
        ...(chapterId ? { chapterId } : {}),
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
      <header className="mb-5">
        <p className="text-xs tracking-widest text-accent uppercase">练习</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">开始一组题</h1>
        <p className="mt-2 text-sm text-muted">
          练习模式每题提交后立即看对错与解析；考试模式交卷后统一看结果。
        </p>
      </header>

      <div className="space-y-5">
        <div>
          <div className="mb-2 flex items-baseline justify-between">
            <span className="text-sm text-muted">科目</span>
            <span className="text-xs text-muted tabular-nums">可用 {available} 题</span>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <button
              type="button"
              onClick={() => {
                setSubjectId('');
                setChapterId('');
              }}
              className={`rounded-xl border px-3 py-2.5 text-left text-sm transition-colors ${
                subjectId === '' ? 'border-accent bg-accent-soft' : 'border-line hover:bg-surface-2/60'
              }`}
            >
              <span className="block font-medium">全部</span>
              <span className="mt-0.5 block text-[11px] text-muted tabular-nums">
                {counts.all} 题
              </span>
            </button>
            {SUBJECTS.map((s) => {
              const n = counts.bySubject[s.code] ?? 0;
              return (
                <button
                  key={s.code}
                  type="button"
                  onClick={() => {
                    setSubjectId(s.code);
                    setChapterId('');
                  }}
                  className={`rounded-xl border px-3 py-2.5 text-left text-sm transition-colors ${
                    subjectId === s.code
                      ? 'border-accent bg-accent-soft'
                      : 'border-line hover:bg-surface-2/60'
                  } ${n === 0 ? 'opacity-55' : ''}`}
                >
                  <span className="block font-medium">{s.name}</span>
                  <span className="mt-0.5 block text-[11px] text-muted tabular-nums">{n} 题</span>
                </button>
              );
            })}
          </div>
        </div>

        {chapters.length > 0 ? (
          <div>
            <div className="mb-2 flex items-baseline justify-between">
              <span className="text-sm text-muted">章节</span>
              <span className="text-xs text-muted">不选则练整科</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setChapterId('')}
                className={`rounded-lg border px-2.5 py-1 text-xs ${
                  chapterId === '' ? 'border-accent bg-accent-soft font-medium' : 'border-line'
                }`}
              >
                全部章节
                <span className="ml-1 text-muted tabular-nums">
                  {counts.bySubject[subjectId] ?? 0}
                </span>
              </button>
              {chapters.map((c) => {
                const n = counts.byChapter[c.code] ?? 0;
                return (
                  <button
                    key={c.code}
                    type="button"
                    onClick={() => setChapterId(c.code)}
                    className={`rounded-lg border px-2.5 py-1 text-xs ${
                      chapterId === c.code
                        ? 'border-accent bg-accent-soft font-medium'
                        : 'border-line'
                    } ${n === 0 ? 'opacity-50' : ''}`}
                  >
                    {c.name}
                    <span className="ml-1 text-muted tabular-nums">{n}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        <div>
          <span className="text-sm text-muted">题量</span>
          <div className="mt-1 flex flex-wrap gap-2">
            {[10, 20, 30, 50].map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => setCount(n)}
                className={`rounded-lg border px-3.5 py-1.5 text-sm tabular-nums ${
                  count === n ? 'border-accent bg-accent-soft font-medium' : 'border-line'
                }`}
              >
                {n} 题
              </button>
            ))}
            <input
              type="number"
              min={1}
              max={100}
              value={count}
              onChange={(e) => setCount(Math.max(1, Math.min(100, Number(e.target.value) || 1)))}
              className="w-20 rounded-lg border border-line bg-surface px-2 py-1.5 text-sm tabular-nums"
              aria-label="自定义题量"
            />
          </div>
          {available > 0 && available < count ? (
            <p className="mt-1.5 text-xs text-muted">
              当前条件下只有 {available} 题，会全部给出，不足部分如实提示。
            </p>
          ) : null}
        </div>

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
                className={`cursor-pointer rounded-xl border px-3 py-2.5 text-sm ${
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
          <p className="text-sm text-bad">没有可练的题。请先到「题库」导入 JSON 文件。</p>
        ) : null}

        <button
          type="button"
          disabled={busy || available === 0}
          onClick={() => void handleStart()}
          className="w-full rounded-xl bg-accent px-4 py-3 text-sm font-medium text-white disabled:opacity-40"
        >
          {busy ? '创建会话…' : `开始 · ${Math.min(count, available) || 0} 题`}
        </button>
      </div>
    </section>
  );
}
