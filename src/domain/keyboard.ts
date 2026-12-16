/**
 * 桌面端全局键盘快捷键焦点守卫：
 * 严格检查 `document.activeElement` 与事件目标，避免在主观题文本框、搜索框或编辑器打字时误触快捷键。
 */
const EDITABLE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

function isEditableNode(node: EventTarget | Element | null): boolean {
  if (!node || !(node instanceof HTMLElement)) return false;
  if (EDITABLE_TAGS.has(node.tagName)) return true;
  if (node.isContentEditable) return true;
  return Boolean(node.closest('[contenteditable="true"]'));
}

export function isTypingInEditable(e: KeyboardEvent): boolean {
  if (typeof document !== 'undefined' && isEditableNode(document.activeElement)) {
    return true;
  }
  return isEditableNode(e.target);
}
