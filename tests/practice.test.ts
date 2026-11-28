import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { db } from '@/db/db';
import { finishSession, getSessionDetail, recordAnswer, startSession } from '@/useCases/practice';
import { questionSchema } from '@/schemas';

function row(id: string, over: Record<string, unknown> = {}) {
  return questionSchema.parse({
    id,
    subjectId: 'criminal-law',
    type: 'single',
    stem: `题干 ${id}`,
    options: [
      { key: 'A', text: '甲' },
      { key: 'B', text: '乙' },
    ],
    answerKeys: ['A'],
    status: 'active',
    reviewStatus: 'reviewed',
    sourceIds: ['src_x'],
    createdAt: 1,
    updatedAt: 1,
    ...over,
  });
}

async function seed() {
  await db.questions.bulkPut([row('q1'), row('q2'), row('q3', { answerKeys: ['B'] })]);
}

beforeEach(async () => {
  await db.open();
  await Promise.all([
    db.questions.clear(),
    db.sessions.clear(),
    db.attempts.clear(),
    db.wrongItems.clear(),
    db.settings.clear(),
  ]);
  await seed();
});

afterEach(async () => {
  await Promise.all([
    db.questions.clear(),
    db.sessions.clear(),
    db.attempts.clear(),
    db.wrongItems.clear(),
    db.settings.clear(),
  ]);
});

describe('开会话', () => {
  it('按题型组卷只抽该题型（不传 type 时维持旧行为）', async () => {
    await db.questions.clear();
    await db.questions.bulkPut([
      row('s1'),
      row('s2'),
      row('m1', {
        type: 'multi',
        options: [
          { key: 'A', text: '甲' },
          { key: 'B', text: '乙' },
          { key: 'C', text: '丙' },
        ],
        answerKeys: ['A', 'B'],
      }),
    ]);

    const onlySingle = await startSession({
      mode: 'practice',
      type: 'single',
      count: 10,
      policy: 'all-or-nothing',
      instantFeedback: true,
    });
    expect(onlySingle.session.questionIds.sort()).toEqual(['s1', 's2']);

    const onlyMulti = await startSession({
      mode: 'practice',
      type: 'multi',
      count: 10,
      policy: 'all-or-nothing',
      instantFeedback: true,
    });
    expect(onlyMulti.session.questionIds).toEqual(['m1']);

    const noFilter = await startSession({
      mode: 'practice',
      count: 10,
      policy: 'all-or-nothing',
      instantFeedback: true,
    });
    expect(noFilter.session.questionIds).toHaveLength(3);
  });

  it('没有任何可练题目时给出明确错误，而不是开一个空会话', async () => {
    await db.questions.clear();
    await expect(
      startSession({ mode: 'practice', count: 5, policy: 'all-or-nothing', instantFeedback: true }),
    ).rejects.toThrow(/没有符合条件的题目/);
  });

  it('审核状态不再限制抽题，只有退役题被排除', async () => {
    await db.questions.put(row('q4', { reviewStatus: 'draft' }));
    const { session, shortfall } = await startSession({
      mode: 'practice',
      count: 10,
      policy: 'all-or-nothing',
      instantFeedback: true,
    });
    expect(session.questionIds).toHaveLength(4);
    expect(shortfall).toBe(6);
  });

  it('会话锁定当时的口径', async () => {
    const { session } = await startSession({
      mode: 'exam',
      count: 2,
      policy: 'per-correct-option',
      instantFeedback: false,
    });
    const stored = await db.sessions.get(session.id);
    expect(stored?.scoringPolicy).toBe('per-correct-option');
  });
});

describe('作答与错题', () => {
  it('答错写入错题本，重复答错只累计次数不新增记录', async () => {
    const { session } = await startSession({
      mode: 'practice',
      count: 3,
      policy: 'all-or-nothing',
      instantFeedback: true,
    });
    await recordAnswer({ sessionId: session.id, questionId: 'q1', selectedKeys: ['B'] });
    await recordAnswer({ sessionId: session.id, questionId: 'q1', selectedKeys: ['B'] });

    const wrong = await db.wrongItems.toArray();
    expect(wrong).toHaveLength(1);
    expect(wrong[0]?.wrongCount).toBe(2);
    expect(wrong[0]?.status).toBe('open');
  });

  it('同一题重复作答只保留一条 attempt（幂等覆盖），并记录改答案次数', async () => {
    const { session } = await startSession({
      mode: 'practice',
      count: 2,
      policy: 'all-or-nothing',
      instantFeedback: true,
    });
    await recordAnswer({ sessionId: session.id, questionId: 'q1', selectedKeys: ['B'] });
    await recordAnswer({ sessionId: session.id, questionId: 'q1', selectedKeys: ['A'] });

    const attempts = await db.attempts.toArray();
    expect(attempts).toHaveLength(1);
    expect(attempts[0]?.verdict).toBe('correct');
    expect(attempts[0]?.answerChanges).toBe(1);
  });

  it('连续答对达到阈值后错题标记为已掌握，但不删除', async () => {
    const { session } = await startSession({
      mode: 'practice',
      count: 2,
      policy: 'all-or-nothing',
      instantFeedback: true,
    });
    await recordAnswer({ sessionId: session.id, questionId: 'q1', selectedKeys: ['B'] });
    await recordAnswer({ sessionId: session.id, questionId: 'q1', selectedKeys: ['A'] });
    await recordAnswer({ sessionId: session.id, questionId: 'q1', selectedKeys: ['A'] });

    const wrong = await db.wrongItems.get('wi_q1');
    expect(wrong?.status).toBe('mastered');
    expect(wrong?.wrongCount).toBe(1);
    expect(await db.wrongItems.count()).toBe(1);
  });

  it('未作答不计错题', async () => {
    const { session } = await startSession({
      mode: 'practice',
      count: 2,
      policy: 'all-or-nothing',
      instantFeedback: true,
    });
    const r = await recordAnswer({ sessionId: session.id, questionId: 'q1', selectedKeys: [] });
    expect(r.grade.verdict).toBe('unanswered');
    expect(await db.wrongItems.count()).toBe(0);
  });

  it('坏题判为 invalid，不写错题、不污染题目统计', async () => {
    // 故意绕过 zod 直接写入坏数据，模拟"库里已经存在一道坏题"（schema 会在导入时拦下，但历史数据可能残留）
    const bad = {
      ...row('qgood'),
      id: 'qbad',
      answerKeys: ['Z'],
    } as unknown as Parameters<typeof db.questions.put>[0];
    await db.questions.put(bad);
    const { session } = await startSession({
      mode: 'practice',
      count: 5,
      policy: 'all-or-nothing',
      instantFeedback: true,
    });
    const r = await recordAnswer({ sessionId: session.id, questionId: 'qbad', selectedKeys: ['A'] });
    expect(r.grade.verdict).toBe('invalid');
    expect(await db.wrongItems.count()).toBe(0);
    const q = await db.questions.get('qbad');
    expect(q?.stats.attempts).toBe(0);
  });

  it('题目统计随作答累计', async () => {
    const { session } = await startSession({
      mode: 'practice',
      count: 2,
      policy: 'all-or-nothing',
      instantFeedback: true,
    });
    await recordAnswer({ sessionId: session.id, questionId: 'q1', selectedKeys: ['A'] });
    const q = await db.questions.get('q1');
    expect(q?.stats.attempts).toBe(1);
    expect(q?.stats.correct).toBe(1);
    expect(q?.stats.lastAnsweredAt).not.toBeNull();
  });

  it('已交卷的会话不能再作答', async () => {
    const { session } = await startSession({
      mode: 'practice',
      count: 2,
      policy: 'all-or-nothing',
      instantFeedback: true,
    });
    await finishSession(session.id);
    await expect(
      recordAnswer({ sessionId: session.id, questionId: 'q1', selectedKeys: ['A'] }),
    ).rejects.toThrow(/已交卷/);
  });
});

describe('交卷', () => {
  it('汇总正确率并记录跳过的题数', async () => {
    const { session } = await startSession({
      mode: 'exam',
      count: 3,
      policy: 'all-or-nothing',
      instantFeedback: false,
    });
    const [firstId, secondId] = session.questionIds;
    const [first, second] = await db.questions.bulkGet([firstId!, secondId!]);
    // 第一题按正确答案作答，第二题故意选错，第三题不答
    await recordAnswer({ sessionId: session.id, questionId: firstId!, selectedKeys: first!.answerKeys });
    const wrongKey = second!.options.find((o) => !second!.answerKeys.includes(o.key))!.key;
    await recordAnswer({ sessionId: session.id, questionId: secondId!, selectedKeys: [wrongKey] });

    const { summary, session: finished } = await finishSession(session.id);
    expect(summary.total).toBe(2);
    expect(summary.correct).toBe(1);
    expect(summary.wrong).toBe(1);
    expect(finished.stats.skipped).toBe(1);
    expect(finished.finishedAt).not.toBeNull();
  });

  it('重复交卷是幂等的', async () => {
    const { session } = await startSession({
      mode: 'exam',
      count: 2,
      policy: 'all-or-nothing',
      instantFeedback: false,
    });
    const a = await finishSession(session.id);
    const b = await finishSession(session.id);
    expect(b.session.finishedAt).toBe(a.session.finishedAt);
  });

  it('会话详情能还原题目顺序与已答记录（刷新续答的基础）', async () => {
    const { session } = await startSession({
      mode: 'practice',
      count: 3,
      policy: 'all-or-nothing',
      instantFeedback: true,
    });
    await recordAnswer({ sessionId: session.id, questionId: session.questionIds[1]!, selectedKeys: ['A'] });
    const detail = await getSessionDetail(session.id);
    expect(detail.questions).toHaveLength(3);
    expect(detail.attempts).toHaveLength(1);
    expect(detail.attempts[0]?.questionId).toBe(session.questionIds[1]);
  });
});
