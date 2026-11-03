import { Placeholder } from '@/components/Placeholder';

export default function KnowledgeDetail() {
  return (
    <Placeholder
      title="知识点详情"
      phase="阶段 2"
      tasks={['T2.1 概念/特征/构成要件/条件/法律效果/例外/理论争议/案例 八类模板', 'T2.2 关联题目清单']}
      note="构成要件等条目存为有序 elements，每条可单独绑定来源。"
    />
  );
}
