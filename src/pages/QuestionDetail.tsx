import { Placeholder } from '@/components/Placeholder';

export default function QuestionDetail() {
  return (
    <Placeholder
      title="题目详情"
      phase="阶段 1"
      tasks={['T1.7 逐项解析、来源标注、法条版本、争议标记', 'T2.2 关联知识点双向跳转']}
      note="每道题都必须能显示来源类型（教师课件/教材/法条/法考体系/AI 推断）与定位符。"
    />
  );
}
