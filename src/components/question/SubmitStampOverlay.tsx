/**
 * 交卷红色法务印章遮罩：确认交卷后播放 400ms 缩放盖章落定动画。
 * 支持点击遮罩任意位置立即跳过，绝不阻断成绩页交互。
 */
export function SubmitStampOverlay({
  visible,
  onSkip,
}: {
  visible: boolean;
  onSkip?: () => void;
}) {
  if (!visible) return null;

  return (
    <div
      role="status"
      aria-live="assertive"
      aria-label="已交卷"
      onClick={() => onSkip?.()}
      className="fixed inset-0 z-50 flex cursor-pointer items-center justify-center bg-paper/75 backdrop-blur-[2px]"
    >
      <div className="lm-stamp-drop relative flex h-36 w-36 flex-col items-center justify-center rounded-full border-[4px] border-bad/90 bg-card/90 text-bad shadow-pop select-none">
        <div className="pointer-events-none absolute inset-[6px] rounded-full border-[1.5px] border-dashed border-bad/75" />
        <span className="text-[10px] font-semibold tracking-[0.26em] text-bad/80">
          法研 · 卷宗
        </span>
        <span className="mt-1 font-display text-[28px] leading-none font-bold tracking-[0.14em] text-bad">
          已交卷
        </span>
        <span className="mt-1.5 text-[10px] font-medium tracking-[0.22em] text-bad/75">
          轻触可跳过
        </span>
      </div>
    </div>
  );
}
