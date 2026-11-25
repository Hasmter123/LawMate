import { describe, expect, it } from 'vitest';

import { groupByChapter, questionNo } from '@/domain/bankView';
import type { Question } from '@/schemas';

/**
 * 分组视图的两条规则必须有断言守着：
 * 1. 按章归并（没写 chapterId 的落到空字符串组，不能丢题）；
 * 2. 章内按题号升序——退回创建时间排序时界面只是"顺序有点怪"，没人会去查。
 */

function q(id: string, chapterId: string | null, createdAt = 0): Question {
  return { id, chapterId, createdAt } as Question;
}

describe('questionNo', () => {
  it('取 id 末尾数字', () => {
    expect(questionNo({ id: 'q_xzf_sim_001' })).toBe(1);
    expect(questionNo({ id: 'q_crim_2017_042' })).toBe(42);
  });

  it('没有数字的排到最大，不参与常规排序', () => {
    expect(questionNo({ id: 'q_no_digits' })).toBe(Number.MAX_SAFE_INTEGER);
  });
});

describe('groupByChapter', () => {
  it('按章归并，未归章的题不被丢掉', () => {
    const groups = groupByChapter([q('q_a_001', 'adm-01'), q('q_b_001', null), q('q_a_002', 'adm-01')]);
    expect(groups).toHaveLength(2);
    expect(groups[0]!.items).toHaveLength(2);
    expect(groups[1]!.chapterId).toBe('');
    expect(groups[1]!.items).toHaveLength(1);
  });

  it('章内按题号升序，与创建时间无关', () => {
    // 导入顺序（createdAt）与题号相反：排序结果必须是题号顺序
    const rows = [
      q('q_adm_sim_003', 'adm-02', 1),
      q('q_adm_sim_001', 'adm-02', 2),
      q('q_adm_sim_002', 'adm-02', 3),
    ];
    const [group] = groupByChapter(rows);
    expect(group!.items.map((x) => x.id)).toEqual([
      'q_adm_sim_001',
      'q_adm_sim_002',
      'q_adm_sim_003',
    ]);
  });

  it('题号相同时回落到创建时间，保证顺序稳定', () => {
    const rows = [q('q_x_007', 'c1', 20), q('q_y_007', 'c1', 10)];
    const [group] = groupByChapter(rows);
    expect(group!.items.map((x) => x.createdAt)).toEqual([10, 20]);
  });
});
