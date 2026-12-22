import { useEffect, useLayoutEffect, useState } from 'react';
import { TeamUpdates } from './components/TeamUpdates';
import { PendingCards } from './components/PendingCards';
import { StatusFoot } from './components/StatusFoot';
import { ActiveRunLink } from './components/ActiveRunLink';
import { refreshActive } from './lib/runs';
import { parseRoute } from './lib/router';
import { PageAsk } from './pages/Ask';
import { PageSlack } from './pages/Slack';
import { PageConnect } from './pages/Connect';
import { PageFetch } from './pages/Fetch';
import { PageKnowledge, PageSource, PageSources, PageTopic } from './pages/Knowledge';
import { PageIssue, PageMagazine } from './pages/Magazine';
import { BrandMark } from './components/ui';
import { PagePublish } from './pages/Publish';
import { PageRemove } from './pages/Remove';
import { PageRun, PageRuns } from './pages/Runs';

declare global {
  interface Window {
    dougleTheme?: { get(): 'light' | 'dark'; set(theme: string): void; onSystemChange(listener: () => void): void };
  }
}

// ---- theme and narrow-screen menu ------------------------------------------
// The theme buttons switch between light and dark; theme.js applied the saved one (or the system's) before paint.
const THEME_LABEL: Record<string, string> = { light: '라이트', dark: '다크' };
const otherTheme = (theme: string) => (theme === 'dark' ? 'light' : 'dark');
const currentTheme = () => (window.dougleTheme ? window.dougleTheme.get() : 'light');
function ThemeButton({ theme, onToggle }: { theme: string; onToggle: () => void }) {
  const title = `화면 테마: ${THEME_LABEL[theme]} (누르면 ${THEME_LABEL[otherTheme(theme)]})`;
  return (
    <button type="button" className="icon-btn" data-theme-toggle="" aria-label={title} title={title} onClick={onToggle}>
      {theme === 'dark'
        ? <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" /></svg>
        : <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>}
    </button>
  );
}

// A menu with sub-items folds and unfolds with its toggle; the choice is remembered per browser.
const NAV_FOLD_KEY = 'dougle-nav-folded';
const NAV_GROUP = 'nav-knowledge';
const NAV_SUBS = ['sources', 'connect', 'fetch', 'publish', 'remove'];
export const foldedGroups = (): string[] => { try { return JSON.parse(localStorage.getItem(NAV_FOLD_KEY) as string) || []; } catch (_) { return []; } };
function rememberFold(id: string, open: boolean) {
  const folded = foldedGroups().filter(g => g !== id);
  if (!open) folded.push(id);
  try { localStorage.setItem(NAV_FOLD_KEY, JSON.stringify(folded)); } catch (_) { /* private mode: lasts until reload */ }
}

function Page({ hash }: { hash: string }) {
  const { parts, params } = parseRoute(hash);
  switch (parts[0]) {
    case undefined: return <PageKnowledge />;
    case 'topic': return <PageTopic topicKey={parts[1]} claimId={parts[2]} />;
    case 'sources': return <PageSources />;
    case 'source': return <PageSource sourceKey={parts[1]} />;
    case 'ask': return <PageAsk params={params} />;
    case 'connect': return <PageConnect />;
    case 'fetch': return <PageFetch />;
    case 'publish': return <PagePublish />;
    case 'remove': return <PageRemove key={parts[1]} initial={parts[1]} />;
    case 'magazine': return parts[1] ? <PageIssue route={parts[1]} q={params.get('q') || ''} /> : <PageMagazine key={params.get('q') || ''} q={params.get('q') || ''} />;
    case 'slack': return <PageSlack />;
    case 'runs': return <PageRuns key={params.get('q') || ''} q={params.get('q') || ''} />;
    case 'run': return <PageRun runId={parts[1]} q={params.get('q') || ''} />;
    default: return <p className="empty">페이지를 찾을 수 없습니다.</p>;
  }
}

const NavLink = ({ nav, section, sub, onPick, children }: { nav: string; section: string; sub?: boolean; onPick: () => void; children: React.ReactNode }) => (
  <a href={nav === 'knowledge' ? '#/' : `#/${nav}`} data-nav={nav} className={[sub ? 'nav-sub' : '', section === nav ? 'on' : ''].filter(Boolean).join(' ') || undefined} onClick={onPick}>{children}</a>
);

export function App() {
  const [hash, setHash] = useState(location.hash);
  // Every address change draws its page anew, as a fresh visit.
  const [visit, setVisit] = useState(0);
  const [theme, setTheme] = useState(currentTheme);
  const [menu, setMenu] = useState(false);
  const [navOpen, setNavOpen] = useState(() => !foldedGroups().includes(NAV_GROUP));
  const { section } = parseRoute(hash);

  useEffect(() => {
    const onHash = () => { setHash(location.hash); setVisit(v => v + 1); };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  // Every screen opens at its top: a page change, an address opened directly, a reload. The browser does not put
  // back an old position, and nothing on a page scrolls the window by itself (a link to a place on the page, such
  // as a claim or a magazine section, still goes there).
  useLayoutEffect(() => {
    try { history.scrollRestoration = 'manual'; } catch (_) { /* not every browser lets a page choose */ }
    window.scrollTo(0, 0);
  }, [visit]);
  // The phone's top bar height (0 where it is hidden) as --topbar-h: the search bars stay right under it.
  useLayoutEffect(() => {
    const bar = document.querySelector('.topbar');
    if (!bar) return;
    const keep = () => document.documentElement.style.setProperty('--topbar-h', `${Math.round(bar.getBoundingClientRect().height)}px`);
    keep();
    const watch = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(keep) : null;
    watch?.observe(bar);
    window.addEventListener('resize', keep);
    return () => { watch?.disconnect(); window.removeEventListener('resize', keep); };
  }, []);
  // Opening a sub-item (from a link or the address bar) unfolds its group for this visit without changing the choice.
  useEffect(() => { if (NAV_SUBS.includes(section)) setNavOpen(true); }, [hash, visit]);
  useEffect(() => { if (window.dougleTheme) window.dougleTheme.onSystemChange(() => setTheme(currentTheme())); }, []);

  // On a narrow screen the side menu is a drawer: it opens from the top bar and closes on a pick, the scrim or Escape.
  useEffect(() => {
    document.body.classList.toggle('menu-open', menu);
    if (menu) (document.querySelector('.side a.on, .side a[data-nav]') as HTMLElement | null)?.focus({ preventScroll: true });
    if (!menu) return;
    const onKey = (ev: KeyboardEvent) => { if (ev.key === 'Escape') setMenu(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [menu]);

  useEffect(() => {
    refreshActive();
    const timer = setInterval(refreshActive, 4000);
    const onVisible = () => { if (!document.hidden) refreshActive(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, []);

  const toggleTheme = () => {
    if (!window.dougleTheme) return;
    window.dougleTheme.set(otherTheme(window.dougleTheme.get()));
    setTheme(currentTheme());
  };
  const close = () => setMenu(false);
  const toggleNav = () => { setNavOpen(!navOpen); rememberFold(NAV_GROUP, !navOpen); };

  return (
    <>
      <header className="topbar">
        <button type="button" className="icon-btn" id="menu-open" aria-label="메뉴 열기" aria-controls="side" aria-expanded={menu} onClick={() => setMenu(true)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
        </button>
        <a className="brand" href="#/"><BrandMark /> dougle</a>
        <ThemeButton theme={theme} onToggle={toggleTheme} />
      </header>
      <div className="shell">
        <nav className="side" id="side" aria-label="메뉴">
          <div className="side-head">
            <a className="brand" href="#/" onClick={close}><BrandMark /> dougle</a>
            <ThemeButton theme={theme} onToggle={toggleTheme} />
            <button type="button" className="icon-btn" id="menu-close" aria-label="메뉴 닫기" onClick={close}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          </div>
          <NavLink nav="ask" section={section} onPick={close}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" /></svg>질문하기</NavLink>
          <div className="nav-head">
            <NavLink nav="knowledge" section={section} onPick={close}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5zM4 20.5A2.5 2.5 0 0 0 6.5 23H20v-5" /></svg>지식</NavLink>
            <button type="button" className="nav-toggle" data-nav-toggle={NAV_GROUP} aria-controls={NAV_GROUP} aria-expanded={navOpen} aria-label={`지식 하위 메뉴 ${navOpen ? '접기' : '펼치기'}`} onClick={toggleNav}><span className="caret" aria-hidden="true"></span></button>
          </div>
          <div className="nav-group" id={NAV_GROUP} hidden={!navOpen}>
            <NavLink nav="sources" section={section} sub onPick={close}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6M8 13h8M8 17h5" /></svg>자료 관리</NavLink>
            <NavLink nav="connect" section={section} sub onPick={close}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></svg>연결하기</NavLink>
            <NavLink nav="fetch" section={section} sub onPick={close}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12M7 10l5 5 5-5M5 21h14" /></svg>가져오기</NavLink>
            <NavLink nav="publish" section={section} sub onPick={close}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21V9M7 14l5-5 5 5M5 3h14" /></svg>공유하기</NavLink>
            <NavLink nav="remove" section={section} sub onPick={close}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>정리하기</NavLink>
          </div>
          <NavLink nav="magazine" section={section} onPick={close}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h13v16H6a2 2 0 0 1-2-2zM17 8h3v10a2 2 0 0 1-2 2M8 8h5M8 12h5M8 16h3" /></svg>매거진</NavLink>
          <NavLink nav="slack" section={section} onPick={close}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3v18M15 3v18M3 9h18M3 15h18" /></svg>Slack 전송 대상</NavLink>
          <NavLink nav="runs" section={section} onPick={close}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 7v5l3 2M21 12a9 9 0 1 1-9-9 9 9 0 0 1 9 9z" /></svg>작업 기록</NavLink>
          <div className="side-foot"><ActiveRunLink /><StatusFoot /></div>
        </nav>
        <div className="scrim" id="scrim" hidden={!menu} onClick={close}></div>
        <main id="view" tabIndex={-1}><TeamUpdates /><Page key={visit} hash={hash} /></main>
        <PendingCards />
      </div>
    </>
  );
}
