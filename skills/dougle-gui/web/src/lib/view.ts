import { useEffect, type KeyboardEvent } from 'react';

// The main column takes focus whenever a page draws its content (as a new page view), without scrolling.
export function focusView() {
  document.getElementById('view')?.focus({ preventScroll: true });
}
export function useFocusView(...deps: unknown[]) {
  useEffect(focusView, deps);
}

// Conversation boxes send on Enter and break the line on Shift+Enter. Enter that confirms a Korean (IME) syllable
// is left alone, so the last character is not cut off or sent twice.
export function sendOnEnter(ev: KeyboardEvent<HTMLTextAreaElement>) {
  if (ev.key !== 'Enter' || ev.shiftKey || ev.altKey || ev.ctrlKey || ev.metaKey) return;
  if (ev.nativeEvent.isComposing || ev.keyCode === 229) return;
  ev.preventDefault();
  ev.currentTarget.form?.requestSubmit();
}
