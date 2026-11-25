/**
 * 知识中心（T2.1 的可用部分）。
 *
 * 知识点表还是空的，所以先用「学科 → 章」两级树顶上：骨架来自 @shared/constants（章 code
 * 是稳定坐标，题目直接引用），每章题数从 db.questions 现算——存一份冗余计数迟早和题目增删漂移。
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { Icon } from '@/components/Icon';
import { ReferenceView } from '@/components/knowledge/ReferencePanels';
import { PageHeader } from '@/components/PageHeader';
import { btn } from '@/components/ui';
import { countByChapter, countBySubject } from '@/db/repos/questions';
import { CHAPTERS, SUBJECTS } from '@shared/constants';

type Snapshot = {
  chapters: Record<string, number>;
  subjects: Record<string, number>;
  total: number;
};

const EMPTY: Snapshot = { chapters: {}, subjects: {}, total: 0 };

const ALL_CHAPTERS = Object.values(CHAPTERS).flat();

/** 知识中心的三种读法：知识点是骨架，法条与案例是它的两种引用面。 */
const TABS = [
  { id: 'tree', label: '知识点' },
  { id: 'statute', label: '法条' },
  { id: 'case', label: '案例' },
] as const;

type TabId = (typeof TABS)[number]['id'];

export default function Knowledge() {
  const [openSubjects, setOpenSubjects] = useState<string[]>([]);
  const [tab, setTab] = useState<TabId>('tree');

  const stats = useLiveQuery(
    async () => {
      const [chapters, subjects] = await Promise.all([countByChapter(), countBySubject()]);
      return {
        chapters,
        subjects,
        total: Object.values(subjects).reduce((n, c) => n + c, 0),
      };
    },
    [],
    EMPTY,
  );

  // 只统计常量里定义的章：题目上残留的未知章 code 不算「覆盖」，否则分子会超过章节总数。
  const covered = ALL_CHAPTERS.filter((c) => (stats.chapters[c.code] ?? 0) > 0).length;

  function toggle(code: string) {
    setOpenSubjects((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code],
    );
  }

  return (
    <section className="mx-auto max-w-[46rem]">
      <PageHeader
        title="知识中心"
        description={
          tab === 'tree'
            ? stats.total === 0
              ? '按「学科 → 章」浏览题库。章的骨架来自本科教材与法考大纲，题数从本机题库现算。'
              : `共 ${stats.total} 题，已覆盖 ${covered} / ${ALL_CHAPTERS.length} 章。展开学科，点章进入该章题目。`
            : tab === 'statute'
              ? '按条文逐款阅读，每条标注它能回答的争点。数据链路未接，当前为示例。'
              : '按案号与要旨阅读判例，每条挂到对应条文。数据链路未接，当前为示例。'
        }
        actions={
          <Link to="/bank" className={btn.outline}>
            题库
          </Link>
        }
      />

      <div className="mb-5 flex items-center gap-6 border-b border-line" role="tablist" aria-label="知识中心视图">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            onClick={() => setTab(item.id)}
            className={`-mb-px border-b-2 pb-2.5 font-display text-[15px] transition-colors ${
              tab === item.id
                ? 'border-accent text-ink'
                : 'border-transparent text-muted hover:text-ink'
            }`}
          >
            {item.label}
            {item.id === 'tree' ? null : (
              <span className="lm-mono ml-1.5 align-middle text-[10px] text-warn">示例</span>
            )}
          </button>
        ))}
      </div>

      {tab === 'tree' ? (
        stats.total === 0 ? (
        <div className="rounded-card border border-line bg-surface-2/50 px-5 py-10 text-center">
          <h2 className="text-base font-medium text-ink">题库里还没有题</h2>
          <p className="mx-auto mt-1.5 max-w-[48ch] text-sm leading-relaxed text-muted">
            这一页按章统计题目，题本身上存在题库里。先导入一份 JSON 题库，每章就会出现对应的题数。
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Link to="/bank" className={btn.primary}>
              去题库导入
            </Link>
            <Link to="/practice" className={btn.quiet}>
              先看看怎么组卷
            </Link>
          </div>
        </div>
      ) : (
        <ul className="overflow-hidden rounded-card border border-line bg-surface">
          {SUBJECTS.map((s) => {
            const chapters = CHAPTERS[s.code] ?? [];
            const subjectTotal = stats.subjects[s.code] ?? 0;
            const open = openSubjects.includes(s.code);
            const withQuestions = chapters.filter((c) => (stats.chapters[c.code] ?? 0) > 0);
            return (
              <li key={s.code} className="border-b border-line last:border-0">
                <button
                  type="button"
                  onClick={() => toggle(s.code)}
                  aria-expanded={open}
                  className="flex w-full items-center gap-2.5 px-4 py-3 text-left transition-colors hover:bg-surface-2/60"
                >
                  <Icon
                    name="arrowRight"
                    className={`h-3.5 w-3.5 shrink-0 text-muted transition-transform ${open ? 'rotate-90' : ''}`}
                  />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">
                    {s.name}
                  </span>
                  <span className="text-[11px] text-muted tabular-nums">
                    {subjectTotal > 0
                      ? `${withQuestions.length} / ${chapters.length} 章有题`
                      : '暂无题目'}
                  </span>
                  <span className="w-14 text-right text-sm text-ink-2 tabular-nums">
                    {subjectTotal} 题
                  </span>
                </button>

                {open ? (
                  chapters.length > 0 ? (
                    <ul className="border-t border-line bg-surface-2/40 py-1">
                      {chapters.map((c) => {
                        const n = stats.chapters[c.code] ?? 0;
                        return (
                          <li key={c.code}>
                            <Link
                              to={`/knowledge/${c.code}`}
                              className="flex items-center gap-3 px-4 py-2 pl-11 transition-colors hover:bg-surface-2/70"
                            >
                              <span className="min-w-0 flex-1 truncate text-sm text-ink-2">
                                {c.name}
                              </span>
                              <span
                                className={`w-14 text-right text-xs tabular-nums ${
                                  n > 0 ? 'text-muted' : 'text-muted/60'
                                }`}
                              >
                                {n > 0 ? `${n} 题` : '无题'}
                              </span>
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p className="border-t border-line bg-surface-2/40 px-4 py-2.5 pl-11 text-xs text-muted">
                      该学科尚未定义章节骨架。
                    </p>
                  )
                ) : null}
              </li>
            );
          })}
        </ul>
      )
      ) : tab === 'statute' ? (
        <ReferenceView tab="statute" />
      ) : (
        <ReferenceView tab="case" />
      )}
    </section>
  );
}
