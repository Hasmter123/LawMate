import { Placeholder } from '@/components/Placeholder';

export default function Wrong() {
  return (
    <Placeholder
      title="错题中心"
      phase="阶段 2"
      tasks={['T2.3 去重聚合、错误原因标签、连对掌握判定', 'T2.4 单题/批量/按知识点重练']}
      note="同一道题错多次也只保留一条记录，追加错误次数与时间。"
    />
  );
}
