// Theme: light unless the reader chose dark. One button in the header switches and stores the choice.
// Loaded synchronously from <head>, so the stored theme is applied before the first paint (the CSP allows no
// inline script). Without JavaScript the page stays light and the button stays hidden.
(function () {
  var KEY = "sphincs-theme";
  var root = document.documentElement;

  function readTheme() {
    var v = null;
    try {
      v = window.localStorage.getItem(KEY);
    } catch {
      // Storage unavailable (for example private browsing restrictions): fall through to the default.
    }
    if (v === "dark" || v === "light") return v;
    if (v === "system" && window.matchMedia?.("(prefers-color-scheme: dark)").matches) return "dark";
    return "light";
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
  var current = readTheme();
  apply(current);

  function init() {
    // Until the control is wired up, the links remain visible at every width.
    const menu = document.querySelector(".nav-toggle");
    const nav = document.getElementById("primary");
    if (menu && nav) {
      menu.addEventListener("click", () => {
        menu.setAttribute("aria-expanded", String(menu.getAttribute("aria-expanded") !== "true"));
      });
      document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && menu.getAttribute("aria-expanded") === "true") {
          menu.setAttribute("aria-expanded", "false");
          menu.focus();
        }
      });
      menu.hidden = false;
    }

    var btn = document.querySelector("[data-theme-toggle]");
    if (!btn) return;

    // The button names what it does: "Light theme" while the page is dark, "Dark theme" while it is light.
    function label() {
      btn.querySelector('span').textContent = current === "dark" ? "Light theme" : "Dark theme";
    }

    label();
    btn.hidden = false;

    btn.addEventListener("click", function () {
      current = current === "dark" ? "light" : "dark";
      apply(current);
      save(current);
      label();
    });

    // Another tab changed the theme: follow it.
    window.addEventListener("storage", function (e) {
      if (e.key !== null && e.key !== KEY) return;
      current = readTheme();
      apply(current);
      label();
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
