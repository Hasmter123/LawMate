/**
 * 章详情（T2.2 的可用部分）：路由参数 knowledgeId 在这里就是 chapterId。
 *
 * 题目清单走 repos 的 listQuestions，不在页面里拼 Dexie 查询；
 * 章名与所属科目都从 @shared/constants 反查，库里没有的 code 直接判「未找到」而不是显示空白。
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { Link, useParams } from 'react-router-dom';

import { PageHeader } from '@/components/PageHeader';
import { QuestionMeta } from '@/components/question/QuestionMeta';
import { btn, sectionTitle } from '@/components/ui';
import { listQuestions } from '@/db/repos/questions';
import type { Question } from '@/schemas';
import { CHAPTERS, CHAPTER_LABELS, SUBJECTS } from '@shared/constants';

/** 单章题量在数百以内，一次取完不分页；真超出这个量级再改成滚动加载。 */
const CHAPTER_PAGE_SIZE = 500;

const EMPTY = { rows: [] as Question[], total: 0 };

function findSubject(chapterCode: string) {
  return SUBJECTS.find((s) => (CHAPTERS[s.code] ?? []).some((c) => c.code === chapterCode));
}

export default function KnowledgeDetail() {
  const { knowledgeId } = useParams();
  const chapterId = knowledgeId ?? '';

  const data = useLiveQuery(
    () =>
      chapterId ? listQuestions({ chapterId }, 0, CHAPTER_PAGE_SIZE) : Promise.resolve(EMPTY),
    [chapterId],
    EMPTY,
  );

  const chapterName = chapterId ? CHAPTER_LABELS[chapterId] : undefined;
  const subject = chapterId ? findSubject(chapterId) : undefined;

  if (!chapterId || !chapterName || !subject) {
    return (
      <section className="mx-auto max-w-3xl">
        <p className="text-sm text-muted">
          未找到该章节：链接不完整，或这个章 code 已不在章节骨架里。
        </p>
        <Link to="/knowledge" className={`${btn.quiet} mt-3`}>
          返回知识中心
        </Link>
      </section>
    );
  }

  return (
    <section className="mx-auto max-w-[46rem]">
      <nav className="mb-4 text-xs text-muted">
        <Link to="/knowledge" className="hover:text-ink">
          知识中心
        </Link>
        <span className="mx-1">/</span>
        <span>{subject.name}</span>
      </nav>

      <PageHeader
        title={chapterName}
        description={`${subject.name} · 本章共 ${data.total} 题，点开任意一题看选项、解析与来源。`}
      />

      {data.total === 0 ? (
        <div className="rounded-card border border-line bg-surface-2/50 px-5 py-10 text-center">
          <h2 className="text-base font-medium text-ink">这一章还没有题</h2>
          <p className="mx-auto mt-1.5 max-w-[48ch] text-sm leading-relaxed text-muted">
            去题库导入带本章 chapterId 的题目，或者换一个已经有题的章节浏览。
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Link to="/bank" className={btn.primary}>
              去题库导入
            </Link>
            <Link to="/knowledge" className={btn.quiet}>
              换一个章节
            </Link>
          </div>
        </div>
      ) : (
        <>
          <p className={sectionTitle}>本章题目</p>
          <ul className="mt-3 overflow-hidden rounded-card border border-line bg-surface">
            {data.rows.map((q) => (
              <li key={q.id} className="border-b border-line last:border-0">
                <Link
                  to={`/bank/q/${q.id}`}
                  className="block px-4 py-3.5 transition-colors hover:bg-surface-2/60"
                >
                  <QuestionMeta question={q} />
                  <p className="mt-1.5 line-clamp-2 text-sm leading-relaxed text-ink">{q.stem}</p>
                  <p className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-muted">
                    <span className="tabular-nums">作答 {q.stats.attempts} 次</span>
                    <span className="tabular-nums">正确 {q.stats.correct} 次</span>
                  </p>
                </Link>
              </li>
            ))}
          </ul>
          {data.total > data.rows.length ? (
            <p className="mt-3 text-xs leading-relaxed text-muted">
              本章共 {data.total} 题，列表只展示前 {data.rows.length} 题；要翻更多请到题库按本章筛选。
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}
