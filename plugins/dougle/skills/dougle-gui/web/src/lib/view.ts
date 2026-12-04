import { useEffect } from 'react';

// The main column takes focus whenever a page draws its content (as a new page view), without scrolling.
export function focusView() {
  document.getElementById('view')?.focus({ preventScroll: true });
}
export function useFocusView(...deps: unknown[]) {
  useEffect(focusView, deps);
}
