import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { RubricPanel } from '@/components/question/RubricPanel';
import type { SubjectiveRubric } from '@/schemas';

const mockRubric: SubjectiveRubric = {
  maxScore: 10,
  points: [
    {
      id: 'pt-conclusion',
      dimension: 'conclusion',
      label: '得出原物返还请求权成立的结论',
      maxScore: 2,
      lossReason: '未得出返还结论',
      keywords: [],
      disputed: {
        note: '占有改定争议：存在通说与少数说',
        alternatives: [
          {
            label: '按少数说认定已善意取得',
            credit: 'full',
          },
        ],
      },
    },
    {
      id: 'pt-basis',
      dimension: 'basis',
      label: '引用民法典第311条',
      maxScore: 3,
      lossReason: '缺少第311条依据',
      keywords: [],
      disputed: null,
    },
    {
      id: 'pt-analysis',
      dimension: 'analysis',
      label: '分析善意要件与合理价格',
      maxScore: 5,
      lossReason: '未分析善意与对价',
      keywords: [],
      disputed: null,
    },
  ],
};

describe('RubricPanel UI 组件', () => {
  it('按三段论顺序渲染维度标题与采分点分值', () => {
    const verdicts = [
      { pointId: 'pt-conclusion', hit: 'miss' as const, score: 0, disputedOverride: false },
      { pointId: 'pt-basis', hit: 'miss' as const, score: 0, disputedOverride: false },
      { pointId: 'pt-analysis', hit: 'miss' as const, score: 0, disputedOverride: false },
    ];

    render(<RubricPanel rubric={mockRubric} verdicts={verdicts} />);

    // 三段论顺序
    expect(screen.getByRole('heading', { name: '结论' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '法条 / 理论依据' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '案情结合分析' })).toBeInTheDocument();

    expect(screen.getByText('得出原物返还请求权成立的结论')).toBeInTheDocument();
    expect(screen.getByText('引用民法典第311条')).toBeInTheDocument();
    expect(screen.getByText('分析善意要件与合理价格')).toBeInTheDocument();

    // 默认全未中时展示失分原因
    expect(screen.getByText('未得出返还结论')).toBeInTheDocument();
    expect(screen.getByText('缺少第311条依据')).toBeInTheDocument();
    expect(screen.getByText('未分析善意与对价')).toBeInTheDocument();
  });

  it('点击命中按钮触发 onChange 并计算对应实得分', () => {
    const verdicts = [
      { pointId: 'pt-conclusion', hit: 'miss' as const, score: 0, disputedOverride: false },
      { pointId: 'pt-basis', hit: 'miss' as const, score: 0, disputedOverride: false },
      { pointId: 'pt-analysis', hit: 'miss' as const, score: 0, disputedOverride: false },
    ];
    const onChange = vi.fn();

    render(<RubricPanel rubric={mockRubric} verdicts={verdicts} onChange={onChange} />);

    // 点击依据点的「命中」按钮
    const hitButtons = screen.getAllByRole('button', { name: '命中' });
    fireEvent.click(hitButtons[1]!); // 依据点

    expect(onChange).toHaveBeenCalledTimes(1);
    const updated = onChange.mock.calls[0]![0];
    const basisVerdict = updated.find((v: { pointId: string }) => v.pointId === 'pt-basis');
    expect(basisVerdict).toEqual({
      pointId: 'pt-basis',
      hit: 'hit',
      score: 3,
      disputedOverride: false,
    });
  });

  it('在争议采分点未中时展示改判按钮，点击后留痕 disputedOverride', () => {
    const verdicts = [
      { pointId: 'pt-conclusion', hit: 'miss' as const, score: 0, disputedOverride: false },
      { pointId: 'pt-basis', hit: 'miss' as const, score: 0, disputedOverride: false },
      { pointId: 'pt-analysis', hit: 'miss' as const, score: 0, disputedOverride: false },
    ];
    const onChange = vi.fn();

    render(<RubricPanel rubric={mockRubric} verdicts={verdicts} onChange={onChange} />);

    expect(screen.getByText('占有改定争议：存在通说与少数说')).toBeInTheDocument();
    expect(screen.getByText(/当前计分口径：/)).toBeInTheDocument();
    const overrideBtn = screen.getByRole('button', { name: '切换至此口径' });
    expect(overrideBtn).toBeInTheDocument();

    fireEvent.click(overrideBtn);

    expect(onChange).toHaveBeenCalledTimes(1);
    const updated = onChange.mock.calls[0]![0];
    const concVerdict = updated.find((v: { pointId: string }) => v.pointId === 'pt-conclusion');
    expect(concVerdict).toEqual({
      pointId: 'pt-conclusion',
      hit: 'hit',
      score: 2,
      disputedOverride: true,
    });
  });
});
