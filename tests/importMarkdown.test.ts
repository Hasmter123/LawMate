import { describe, expect, it } from 'vitest';

import { parseMarkdown } from '@/useCases/importMarkdown';

const SUBJECT = 'criminal-law';

describe('parseMarkdown', () => {
  it('正常解析：前置块声明 subject/chapter，正文段落合成 summary', () => {
    const md = [
      'subject: criminal-law',
      'chapter: crm-02',
      '',
      '## 犯罪构成',
      '犯罪构成是刑法规定的、决定某一行为的社会危害性',
      '而成立犯罪所必须具备的主观要件与客观要件的有机整体。',
    ].join('\n');

    const { drafts, report } = parseMarkdown(md);

    expect(report.total).toBe(1);
    expect(report.newCount).toBe(1);
    expect(report.errors).toHaveLength(0);
    expect(drafts).toHaveLength(1);

    const kp = drafts[0]!;
    expect(kp.subjectId).toBe(SUBJECT);
    expect(kp.chapterId).toBe('crm-02');
    expect(kp.parentId).toBeNull();
    expect(kp.type).toBe('concept');
    expect(kp.status).toBe('draft');
    expect(kp.reviewStatus).toBe('draft');
    expect(kp.title).toBe('犯罪构成');
    expect(kp.summary).toContain('主观要件与客观要件');
    expect(kp.summary.length).toBeLessThanOrEqual(500);
    expect(kp.id).toMatch(/^kp-criminal-law-[0-9a-f]{8}$/);
  });

  it('一级标题猜科目（缺前置块 subject 时）', () => {
    const md = ['# 刑法总论', '', '## 罪刑法定原则', '法律明文规定为犯罪行为的，依照法律定罪处刑。'].join(
      '\n',
    );
    const { drafts } = parseMarkdown(md);
    expect(drafts).toHaveLength(1);
    expect(drafts[0]?.subjectId).toBe(SUBJECT);
    expect(drafts[0]?.chapterId).toBeNull();
  });

  it('列表转 elements：order 递增、去掉项目符号', () => {
    const md = [
      'subject: criminal-law',
      '',
      '## 犯罪客体',
      '犯罪行为侵害的社会关系。',
      '- 一般客体',
      '* 同类客体',
      '+ 直接客体',
    ].join('\n');

    const { drafts } = parseMarkdown(md);
    const el = drafts[0]!.elements;

    expect(el.map((e) => e.order)).toEqual([0, 1, 2]);
    expect(el.map((e) => e.text)).toEqual(['一般客体', '同类客体', '直接客体']);
    expect(el.every((e) => Array.isArray(e.sourceIds) && e.sourceIds.length === 0)).toBe(true);
  });

  it('缺 subject 报错：无前置块且一级标题猜不出科目', () => {
    const md = ['## 一个知识点', '正文内容。'].join('\n');
    const { drafts, report } = parseMarkdown(md);
    expect(drafts).toHaveLength(0);
    expect(report.newCount).toBe(0);
    expect(report.errors.some((e) => e.title === '(科目)')).toBe(true);
  });

  it('重复 id 计数：同文件相同标题只留一条', () => {
    const md = [
      'subject: criminal-law',
      '',
      '## 正当防卫',
      '第一段正文。',
      '',
      '## 正当防卫',
      '第二段正文。',
    ].join('\n');

    const { drafts, report } = parseMarkdown(md);
    expect(report.total).toBe(2);
    expect(report.newCount).toBe(1);
    expect(report.dupCount).toBe(1);
    expect(drafts).toHaveLength(1);
  });

  it('空文件：无草稿且给出错误', () => {
    const { drafts, report } = parseMarkdown('');
    expect(drafts).toHaveLength(0);
    expect(report.total).toBe(0);
    expect(report.newCount).toBe(0);
    expect(report.errors.length).toBeGreaterThan(0);
  });
});
