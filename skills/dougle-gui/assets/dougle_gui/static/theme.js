// Applies the saved colour theme before the page paints, so a dark choice never flashes light (or the reverse).
// "light" and "dark" pin the theme; until one is chosen the operating system decides.
(function () {
  const KEY = 'dougle-theme';
  const THEMES = ['light', 'dark'];
  const dark = window.matchMedia('(prefers-color-scheme: dark)');
  const chosen = () => {
    try { const v = localStorage.getItem(KEY); return THEMES.includes(v) ? v : null; } catch (_) { return null; }
  };
  const apply = theme => {
    if (theme) document.documentElement.dataset.theme = theme;
    else delete document.documentElement.dataset.theme;
  };
  apply(chosen());
  window.dougleTheme = {
    // The theme on screen: the pinned choice, or the operating system's while none is saved.
    get: () => chosen() || (dark.matches ? 'dark' : 'light'),
    set(theme) {
      try { localStorage.setItem(KEY, theme); } catch (_) { /* private mode: the choice lasts until reload */ }
      apply(theme);
    },
    onSystemChange(listener) { dark.addEventListener('change', () => { if (!chosen()) listener(); }); },
  };
})();
