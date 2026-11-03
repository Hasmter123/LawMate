import { Placeholder } from '@/components/Placeholder';

export default function Review() {
  return (
    <Placeholder
      title="记忆中心"
      phase="阶段 2"
      tasks={['T2.6 今日队列（到期优先 + 新卡上限）', 'T2.5 SM-2 调度', 'D7 错题自动建卡']}
      note="队列按本地日期切分，不用 UTC，避免晚上 8 点后「今天」错位。"
    />
  );
}
