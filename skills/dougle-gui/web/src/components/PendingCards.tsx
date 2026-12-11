import { useEffect, useState } from 'react';

// Approval and question cards waiting below the visible part of the page. The page never scrolls to them on its own;
// a button fixed at the bottom says how many wait there, and a click brings the first one into view and focuses it.
export const PENDING_CARD = '.approval';

// The waiting cards whose top is below the window's bottom edge, in page order.
export function cardsBelow(root: ParentNode = document, height = window.innerHeight): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(PENDING_CARD)].filter(card => card.isConnected && card.getBoundingClientRect().top >= height);
}

// "승인 대기 N건 ↓" while an approval waits below (approvals first: they hold the run), else "질문 N건 ↓".
export function pendingLabel(cards: HTMLElement[]): string {
  const questions = cards.filter(c => c.classList.contains('question')).length;
  const approvals = cards.length - questions;
  return approvals ? `승인 대기 ${approvals}건 ↓` : `질문 ${questions}건 ↓`;
}

// The middle of the content column (#view, the side menu left out), where the button stands; the window's middle
// when there is no such column.
export function contentCenter(): number {
  const view = document.getElementById('view');
  const box = view ? view.getBoundingClientRect() : null;
  return box && box.width ? Math.round(box.left + box.width / 2) : Math.round(window.innerWidth / 2);
}

export function PendingCards() {
  const [below, setBelow] = useState<HTMLElement[]>([]);
  const [center, setCenter] = useState<number | null>(null);
  useEffect(() => {
    let frame = 0;
    const check = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => { setBelow(cardsBelow()); setCenter(contentCenter()); });
    };
    // Cards come and go with the run (a new card, an answered one); the window's scroll and size move them in and out.
    const cards = new MutationObserver(check);
    cards.observe(document.body, { childList: true, subtree: true });
    window.addEventListener('scroll', check, { passive: true });
    window.addEventListener('resize', check);
    check();
    return () => {
      cancelAnimationFrame(frame);
      cards.disconnect();
      window.removeEventListener('scroll', check);
      window.removeEventListener('resize', check);
    };
  }, []);
  if (!below.length) return null;
  const go = () => {
    const first = below.find(card => card.isConnected);
    if (!first) return;
    if (!first.hasAttribute('tabindex')) first.setAttribute('tabindex', '-1');
    const still = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    first.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'center' });
    first.focus({ preventScroll: true });
  };
  return <button type="button" className="pending-cards" data-pending-cards="" style={center === null ? undefined : { left: `${center}px` }} onClick={go}>{pendingLabel(below)}</button>;
}
