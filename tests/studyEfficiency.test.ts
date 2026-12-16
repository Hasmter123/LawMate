import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { db } from '@/db/db';
import { parseArticleNumber, parseLegalTextSegments } from '@/domain/statuteRef';
import { buildStudyPulse, pickNextAction } from '@/domain/studyPulse';
import type { CaseEntry, Statute } from '@/schemas';
import { createCardFromCase, createCardFromStatute } from '@/useCases/review';

beforeEach(async () => {
  await db.open();
  await db.cards.clear();
});

afterEach(async () => {
  await db.cards.clear();
});

describe('法条引用识别与中文条号解析', () => {
  it('正确解析阿拉伯数字与中文数字条号', () => {
    expect(parseArticleNumber('172')).toBe('172');
    expect(parseArticleNumber('二十')).toBe('20');
    expect(parseArticleNumber('一百七十二')).toBe('172');
    expect(parseArticleNumber('一千零五十二')).toBe('1052');
    expect(parseArticleNumber('十')).toBe('10');
  });

  it('从解析文本中拆分可点击的法条引用并映射快捷法域', () => {
    const segs = parseLegalTextSegments(
      '依据《民法典》第172条及《行政处罚法》第三十三条，行为人构成表见代理。',
    );
    const refs = segs.filter((s) => s.kind === 'statute');
    expect(refs).toHaveLength(2);
    expect(refs[0]?.kind === 'statute' && refs[0].target.filterLaw).toBe('民法典');
    expect(refs[0]?.kind === 'statute' && refs[0].target.articleNumber).toBe('172');
    expect(refs[1]?.kind === 'statute' && refs[1].target.filterLaw).toBe('行政');
    expect(refs[1]?.kind === 'statute' && refs[1].target.articleNumber).toBe('33');
  });
});

describe('真实 7 日研习点阵与智能下一步行动', () => {
  it('按真实时间戳计算 7 日活跃度与连续研习天数', () => {
    const now = new Date('2026-12-16T20:00:00+08:00').getTime();
    const day = 86_400_000;
    const pulse = buildStudyPulse(
      [
        now - 2 * day,
        now - day,
        now - day + 1000,
        now - 1000,
        now - 2000,
      ],
      now,
    );
    expect(pulse.days).toHaveLength(7);
    expect(pulse.todayCount).toBe(2);
    expect(pulse.streakDays).toBe(3);
    expect(pulse.days[6]?.isToday).toBe(true);
    expect(pulse.days[6]?.level).toBe(1);
  });

  it('智能下一步严格遵循：断点续刷 > 到期记忆卡 > 待攻克错题 > 最新题库 > 导入', () => {
    const resume = pickNextAction({
      unfinishedSession: { id: 'ses_1', answered: 3, total: 10, mode: 'practice' },
      dueCards: 5,
      openWrongs: 4,
      latestBank: { name: '行政法', remaining: 20 },
      totalQuestions: 59,
    });
    expect(resume.kind).toBe('resume');
    expect(resume.to).toBe('/practice/session/ses_1');

    const cards = pickNextAction({
      unfinishedSession: null,
      dueCards: 5,
      openWrongs: 4,
      latestBank: { name: '行政法', remaining: 20 },
      totalQuestions: 59,
    });
    expect(cards.kind).toBe('cards');

    const wrong = pickNextAction({
      unfinishedSession: null,
      dueCards: 0,
      openWrongs: 4,
      latestBank: { name: '行政法', remaining: 20 },
      totalQuestions: 59,
    });
    expect(wrong.kind).toBe('wrongbook');

    const bank = pickNextAction({
      unfinishedSession: null,
      dueCards: 0,
      openWrongs: 0,
      latestBank: { name: '行政法', remaining: 20 },
      totalQuestions: 59,
    });
    expect(bank.kind).toBe('latest_bank');
  });
});

describe('法典法条与指导案例一键存入 SM-2 记忆卡', () => {
  it('同条文与同案例制卡幂等去重且自动推断科目', async () => {
    const statute: Statute = {
      id: 'st-civil-code-172',
      lawVersionId: 'lv-civil-2020',
      lawName: '中华人民共和国民法典',
      articleNo: '第一百七十二条',
      heading: '表见代理',
      paragraphs: ['行为人没有代理权、超越代理权或者代理权终止后，仍然实施代理行为，相对人有理由相信行为人有代理权的，代理行为有效。'],
      issues: ['表见代理', '无权代理'],
      status: 'active',
      sourceUrl: 'https://example.com',
      createdAt: 1000,
      updatedAt: 1000,
    };

    const first = await createCardFromStatute(statute, 1000);
    expect(first.created).toBe(true);
    expect(first.card.subjectId).toBe('civil-law');
    expect(first.card.frontTitle).toContain('第一百七十二条');

    const second = await createCardFromStatute(statute, 2000);
    expect(second.created).toBe(false);

    const entry: CaseEntry = {
      id: 'case_01',
      title: '张某诉某区政府行政协议案',
      caseNo: '指导案例第88号',
      court: '最高人民法院',
      year: 2024,
      holding: '行政机关单方解除行政协议应当具备法定事由并给予合理补偿。',
      issues: ['行政法/行政协议'],
      statuteIds: [],
      sourceUrl: '',
      createdAt: 1000,
      updatedAt: 1000,
    };

    const c1 = await createCardFromCase(entry, 3000);
    expect(c1.created).toBe(true);
    expect(c1.card.subjectId).toBe('administrative-law');
    expect(await db.cards.count()).toBe(2);
  });
});
