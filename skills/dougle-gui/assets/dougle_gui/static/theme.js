// Applies the saved colour theme before the page paints, so a dark choice never flashes light (or the reverse).
// "light" and "dark" pin the theme; "system" follows the operating system. Light is the default.
(function () {
  const KEY = 'dougle-theme';
  const THEMES = ['light', 'dark', 'system'];
  const read = () => {
    try { const v = localStorage.getItem(KEY); return THEMES.includes(v) ? v : 'light'; } catch (_) { return 'light'; }
  };
  const apply = theme => {
    if (theme === 'system') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme;
  };
  apply(read());
  window.dougleTheme = {
    THEMES,
    get: read,
    set(theme) {
      try { localStorage.setItem(KEY, theme); } catch (_) { /* private mode: the choice lasts until reload */ }
      apply(theme);
    },
  };
})();
