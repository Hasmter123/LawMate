import { fireEvent, render, screen, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { db } from '@/db/db';
import { LONG_MATERIAL_THRESHOLD, splitCaseMaterial } from '@/domain/caseMaterial';
import { filterStatutes } from '@/domain/statuteSearch';
import { importBank } from '@/importers/questionBank';
import { routeObjects } from '@/routes';
import { statuteSchema, type Statute } from '@/schemas';
import { startSession } from '@/useCases/practice';

function makeStatute(over: Partial<Statute> & { id: string; lawName: string; articleNo: string }): Statute {
  return statuteSchema.parse({
    lawVersionId: 'lv-test',
    heading: '',
    paragraphs: ['测试条文正文。'],
    issues: [],
    sourceUrl: 'https://flk.npc.gov.cn/',
    status: 'active',
    createdAt: 1000,
    updatedAt: 1000,
    ...over,
  });
}

describe('splitCaseMaterial（纯函数长材料拆分）', () => {
  it('显式【案情】/【问题】格式正确拆分为材料区与设问', () => {
    const stem =
      '【案情】甲将相机借给乙，乙擅自以市场价卖给善意的丙并约定占有改定。\n\n【问题】丙是否取得所有权？';
    const res = splitCaseMaterial(stem, 'subjective');
    expect(res.hasLongMaterial).toBe(true);
    expect(res.material).toBe('甲将相机借给乙，乙擅自以市场价卖给善意的丙并约定占有改定。');
    expect(res.prompt).toBe('【问题】丙是否取得所有权？');
  });

  it('短客观题不启用长材料折叠区', () => {
    const stem = '甲欲杀乙，误将丙认作乙而杀害，甲的行为属于：';
    expect(stem.length).toBeLessThan(LONG_MATERIAL_THRESHOLD);
    const res = splitCaseMaterial(stem, 'single');
    expect(res.hasLongMaterial).toBe(false);
    expect(res.prompt).toBe(stem);
  });

  it('超长客观题按阈值启用折叠区，并优先拆出末尾设问', () => {
    const fact = '甲公司与乙公司签订建设工程施工合同，约定由乙公司承建办公楼项目，工期两年。'.repeat(6);
    const stem = `${fact}\n关于本案合同效力，下列说法正确的是？`;
    const res = splitCaseMaterial(stem, 'single');
    expect(res.hasLongMaterial).toBe(true);
    expect(res.material).toBe(fact);
    expect(res.prompt).toBe('关于本案合同效力，下列说法正确的是？');
  });

  it('主观题即使短于阈值也启用案情材料区', () => {
    const res = splitCaseMaterial('甲盗窃乙财物后逃跑，丙协助藏匿。', 'subjective');
    expect(res.hasLongMaterial).toBe(true);
    expect(res.material).toBe('甲盗窃乙财物后逃跑，丙协助藏匿。');
    expect(res.prompt).toBe('');
  });
});

describe('filterStatutes（纯函数本地法条检索）', () => {
  const sample: Statute[] = [
    makeStatute({
      id: 'st-civil-code-311',
      lawName: '中华人民共和国民法典',
      articleNo: '第三百一十一条',
      paragraphs: ['无处分权人将不动产或者动产转让给受让人的，所有权人有权追回；受让人受让该不动产或者动产时是善意。'],
      issues: ['善意取得'],
    }),
    makeStatute({
      id: 'st-criminal-law-020',
      lawName: '中华人民共和国刑法',
      articleNo: '第二十条',
      paragraphs: ['为了使国家、公共利益、本人或者他人的人身、财产和其他权利免受正在进行的不法侵害，采取的制止不法侵害的行为，对不法侵害人造成损害的，属于正当防卫。'],
      issues: ['正当防卫'],
    }),
  ];

  it('支持按法典筛选、条号（中文与数字）及多关键词组合即时筛选', () => {
    expect(filterStatutes(sample, { law: '民法典' })).toHaveLength(1);
    expect(filterStatutes(sample, { query: '第三百一十一条' }).map((s) => s.id)).toEqual([
      'st-civil-code-311',
    ]);
    expect(filterStatutes(sample, { query: '311' }).map((s) => s.id)).toEqual([
      'st-civil-code-311',
    ]);
    expect(filterStatutes(sample, { query: '第20条' }).map((s) => s.id)).toEqual([
      'st-criminal-law-020',
    ]);
    expect(filterStatutes(sample, { query: '民法典 善意取得' }).map((s) => s.id)).toEqual([
      'st-civil-code-311',
    ]);
    expect(filterStatutes(sample, { query: '刑法 善意取得' })).toHaveLength(0);
  });
});

describe('PracticeSession 长材料折叠区与考场法典速查抽屉交互', () => {
  async function clearAll() {
    await Promise.all([
      db.questions.clear(),
      db.sources.clear(),
      db.importBatches.clear(),
      db.sessions.clear(),
      db.attempts.clear(),
      db.wrongItems.clear(),
      db.statutes.clear(),
    ]);
  }

  beforeEach(async () => {
    await db.open();
    await clearAll();
    const raw: unknown = JSON.parse(
      readFileSync(path.resolve(process.cwd(), 'seed', 'subjective-cases.json'), 'utf8'),
    );
    await importBank(raw, { fileName: 'subjective-cases.json' });
    await db.statutes.bulkPut([
      makeStatute({
        id: 'st-civil-code-311',
        lawName: '中华人民共和国民法典',
        articleNo: '第三百一十一条',
        paragraphs: ['无处分权人将不动产或者动产转让给受让人的，符合善意取得条件的，受让人取得所有权。'],
      }),
    ]);
  });

  afterEach(async () => {
    await clearAll();
  });

  it('主观题支持折叠/展开案情材料；打开并关闭「查法条」抽屉后保留草稿文本且不跳转路由', async () => {
    const { session } = await startSession({
      mode: 'practice',
      count: 1,
      policy: 'all-or-nothing',
      instantFeedback: true,
      questionIds: ['q_subj_civ_001'],
    });
    const initialPath = `/practice/session/${session.id}`;
    const router = createMemoryRouter(routeObjects, { initialEntries: [initialPath] });
    render(<RouterProvider router={router} />);

    // 1. 案情材料折叠对照区可折叠与展开
    const materialRegion = await screen.findByRole('region', { name: '案情材料' });
    const toggleBtn = within(materialRegion).getByRole('button', { name: '折叠材料' });
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(toggleBtn);
    expect(within(materialRegion).getByRole('button', { name: '展开材料' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );

    // 2. 写入作答草稿，打开「查法条」抽屉检索本地法条，关闭后草稿与路由均保持原状
    const textarea = screen.getByRole('textbox') as HTMLTextAreaElement;
    const draft = '依据民法典第311条，占有改定不满足善意取得交付要件。';
    fireEvent.change(textarea, { target: { value: draft } });

    fireEvent.click(screen.getByRole('button', { name: '查法条' }));
    const dialog = await screen.findByRole('dialog', { name: '考场法典速查' });
    const searchInput = within(dialog).getByPlaceholderText(/输入法典名/);
    fireEvent.change(searchInput, { target: { value: '311' } });
    expect(await within(dialog).findByText('第三百一十一条')).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: '关闭' }));
    expect(screen.queryByRole('dialog', { name: '考场法典速查' })).not.toBeInTheDocument();
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe(draft);
    expect(router.state.location.pathname).toBe(initialPath);
  });
});
