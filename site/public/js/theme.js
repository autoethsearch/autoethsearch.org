// Apply a saved override before first paint. Otherwise follow the current device preference.
(function () {
  var KEY = "sphincs-theme";
  var root = document.documentElement;

  var system = window.matchMedia?.("(prefers-color-scheme: dark)");
  function readTheme() {
    var v = null;
    try {
      v = window.localStorage.getItem(KEY);
    } catch {
      // Storage unavailable (for example private browsing restrictions): fall through to the default.
    }
    return v === "dark" || v === "light" ? v : "system";
  }

  var preference = readTheme();
  function resolved() {
    return preference === "system" ? (system?.matches ? "dark" : "light") : preference;
  }

  function apply(theme) {
    root.setAttribute("data-theme", theme);
  }

  function save(theme) {
    try {
      window.localStorage.setItem(KEY, theme);
    } catch {
      // Storage unavailable: the choice holds for this page only.
    }
  }

  // Apply before first paint.
  var current = resolved();
  apply(current);

  function init() {
    // Until the control is wired up, the links remain visible at every width.
    const menu = document.querySelector(".nav-toggle");
    const nav = document.getElementById("primary");
    if (menu && nav) {
      const opened = () => nav.querySelector("details[data-group][open]");
      const closeOutside = event => {
        const group = opened();
        if (group && !group.contains(event.target)) group.open = false;
      };
      document.addEventListener("click", closeOutside);
      document.addEventListener("focusin", event => {
        // On touch, closing an in-flow disclosure on focus moves the tapped link before click.
        if (matchMedia("(min-width: 1000px)").matches) closeOutside(event);
      });
      menu.addEventListener("click", () => {
        menu.setAttribute("aria-expanded", String(menu.getAttribute("aria-expanded") !== "true"));
      });
      document.addEventListener("keydown", (event) => {
        const group = opened();
        if (event.key === "Escape" && group) {
          group.open = false;
          group.querySelector("summary").focus();
          return;
        }
        if (event.key === "Escape" && menu.getAttribute("aria-expanded") === "true") {
          menu.setAttribute("aria-expanded", "false");
          menu.focus();
        }
      });
      menu.hidden = false;
    }

    var btn = document.querySelector("[data-theme-toggle]");
    if (!btn) return;

    var reset = document.querySelector("[data-theme-system]");
    // The button names what it does: "Light theme" while the page is dark, "Dark theme" while it is light.
    function label() {
      if (reset) reset.hidden = preference === "system";
      btn.querySelector('span').textContent = current === "dark" ? "Light theme" : "Dark theme";
    }

    function sync() {
      current = resolved();
      apply(current);
      label();
    }
    function choose(value) {
      preference = value;
      save(value);
      sync();
    }
    sync();
    btn.hidden = false;
    btn.addEventListener("click", () => choose(current === "dark" ? "light" : "dark"));
    reset?.addEventListener("click", () => {
      choose("system");
      btn.focus({ preventScroll: true });
    });
    system?.addEventListener?.("change", sync);
    window.addEventListener("storage", function (e) {
      if (e.key !== null && e.key !== KEY) return;
      preference = readTheme();
      sync();
    });
    window.addEventListener("pageshow", e => {
      if (e.persisted) { preference = readTheme(); sync(); }
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
