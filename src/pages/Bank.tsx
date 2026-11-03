import { Placeholder } from '@/components/Placeholder';

export default function Bank() {
  return (
    <Placeholder
      title="题库"
      phase="阶段 1"
      tasks={['T1.3 题目浏览与多维筛选', 'T1.2 JSON 题库导入（含预检报告）', 'T1.7 题目详情']}
      note="导入功能可用之前，这里会一直是空列表——不会用假数据填充。"
    />
  );
}
