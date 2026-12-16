// Run before stylesheets load so a saved choice also applies on first paint.
(() => {
  const key = 'autoresearch-theme';
  const root = document.documentElement;
  const system = window.matchMedia('(prefers-color-scheme: dark)');
  const read = () => {
    try {
      const value = localStorage.getItem(key);
      if (value === 'dark' || value === 'light') return value;
    } catch { /* Storage is optional. */ }
    return 'system';
  };
  let preference = read();
  function apply() {
    root.dataset.theme = preference === 'system' ? (system.matches ? 'dark' : 'light') : preference;
    const toggle = document.querySelector('[data-theme-toggle]');
    if (!toggle) return;
    const label = root.dataset.theme === 'dark' ? 'Light theme' : 'Dark theme';
    toggle.title = label;
    toggle.setAttribute('aria-label', label);
    document.querySelector('[data-theme-system]').hidden = preference === 'system';
  }
  function choose(value) {
    preference = value;
    try {
      if (value === 'system') localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch { /* Keep the choice on this page even if saving is blocked. */ }
    apply();
  }
  apply();
  document.addEventListener('DOMContentLoaded', () => {
    const toggle = document.querySelector('[data-theme-toggle]');
    toggle.addEventListener('click', () => choose(root.dataset.theme === 'dark' ? 'light' : 'dark'));
    document.querySelector('[data-theme-system]').addEventListener('click', () => {
      choose('system');
      toggle.focus({preventScroll:true});
    });
    apply();
  });
  system.addEventListener('change', apply);
  window.addEventListener('storage', event => {
    if (event.key === key || event.key === null) {
      preference = read();
      apply();
    }
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted) {
      preference = read();
      apply();
    }
  });
})();
