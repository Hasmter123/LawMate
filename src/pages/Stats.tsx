import { Placeholder } from '@/components/Placeholder';

export default function Stats() {
  return (
    <Placeholder
      title="学习统计"
      phase="阶段 2"
      tasks={['T2.8 题量 / 正确率 / 分科目', 'G3 分知识点掌握度', 'G4 复习进度与未来 7 天预测']}
      note="所有指标都从 attempts、reviewLogs 现算，不额外维护会漂移的冗余计数。"
    />
  );
}
