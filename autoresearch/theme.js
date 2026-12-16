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
    for (const option of document.querySelectorAll('#theme-options button')) {
      option.setAttribute('aria-checked', String(option.value === preference));
    }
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

  // The app clears this when its first render settles. Keep the static page
  // usable if the module graph fails to load or the initial request stalls.
  root.dataset.loading = '';
  const fallback = () => { delete root.dataset.loading; };
  window.addEventListener('error', event => {
    if (event.target instanceof HTMLScriptElement || event.target === window) fallback();
  }, true);
  setTimeout(fallback, 10000);

  document.addEventListener('DOMContentLoaded', () => {
    const toggle = document.querySelector('[data-theme-toggle]');
    const menu = document.getElementById('theme-options');
    const picker = toggle.parentElement;
    const choices = [...menu.querySelectorAll('button')];
    function close(refocus = false) {
      menu.hidden = true;
      toggle.setAttribute('aria-expanded', 'false');
      if (refocus) toggle.focus({preventScroll:true});
    }
    function open(index = choices.findIndex(item => item.value === preference)) {
      menu.hidden = false;
      toggle.setAttribute('aria-expanded', 'true');
      choices[index].focus({preventScroll:true});
    }
    toggle.addEventListener('click', () => menu.hidden ? open() : close(true));
    for (const item of choices) {
      item.addEventListener('click', () => {
        choose(item.value);
        close(true);
      });
    }
    picker.addEventListener('keydown', event => {
      const current = choices.indexOf(event.target);
      const n = choices.length;
      switch (event.key) {
        case 'Tab':
          if (!menu.hidden) close(true);
          return;
        case 'Escape':
          if (menu.hidden) return;
          close(true);
          break;
        case 'ArrowDown': open((current+1)%n); break;
        case 'ArrowUp': open(current < 0 ? n-1 : (current+n-1)%n); break;
        case 'Home': if (menu.hidden) return; open(0); break;
        case 'End': if (menu.hidden) return; open(n-1); break;
        default: return;
      }
      event.preventDefault();
      event.stopPropagation();
    });
    picker.addEventListener('focusout', event => {
      if (event.relatedTarget && !picker.contains(event.relatedTarget)) close();
    });
    document.addEventListener('click', event => {
      if (!menu.hidden && !picker.contains(event.target)) close();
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
