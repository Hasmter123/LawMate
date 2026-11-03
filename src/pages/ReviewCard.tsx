import { Placeholder } from '@/components/Placeholder';

export default function ReviewCard() {
  return (
    <Placeholder
      title="复习卡片"
      phase="阶段 2"
      tasks={['T2.7 回忆 → 自评四档 → 下次到期', 'reviewLogs 落库（防重复提交）']}
      note="卡片正反面在创建时快照落库，知识点后续被改写也不影响历史复习记录。"
    />
  );
}
