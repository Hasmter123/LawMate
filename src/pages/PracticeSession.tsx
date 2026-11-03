import { Placeholder } from '@/components/Placeholder';

export default function PracticeSession() {
  return (
    <Placeholder
      title="答题"
      phase="阶段 1"
      tasks={['T1.4 会话创建、作答、改答案、计时', 'T1.5 练习模式即时反馈', 'T1.6 交卷与判分落库']}
      note="本页会读取路由参数 :sessionId。刷新后应能恢复未完成的会话。"
    />
  );
}
