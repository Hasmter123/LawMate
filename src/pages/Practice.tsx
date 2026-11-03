import { Placeholder } from '@/components/Placeholder';

export default function Practice() {
  return (
    <Placeholder
      title="练习"
      phase="阶段 1"
      tasks={['T1.8 组卷（按科目/章节/知识点/难度/题量抽题）', 'T1.4 答题引擎', 'T1.5 练习与考试两种模式']}
      note="进入答题页后即为全屏专注模式，不显示导航。"
    />
  );
}
