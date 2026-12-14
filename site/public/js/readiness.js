(() => {
  const panel = document.querySelector("[data-readiness]");
  if (!panel) return;
  const age = panel.querySelector("[data-age]");
  const stamp = Date.parse(panel.dataset.readiness);
  const current = document.querySelector("[data-current]");
  const advice = document.querySelector("[data-live-advice]");
  const time = document.querySelector("[data-live-time]");
  const checks = document.querySelectorAll("[data-live-check]");
  const browser = document.querySelector("[data-browser-check]");
  const browserAdvice = document.querySelector("[data-browser-advice]");
  // Probe the public capability separately. Never start OAuth or read a session here.
  async function checkBrowser() {
    let enabled = null;
    try {
      const res = await fetch("/api/v1/auth/browser", { cache:"no-store", credentials:"omit", redirect:"error", signal:AbortSignal.timeout(8000) });
      if (res.status === 404) enabled = false;
      if (res.ok) {
        const data = await res.json();
        if (typeof data?.settings === "boolean") enabled = data.settings;
      }
    } catch { /* Leave unknown on a network or validation failure. */ }
    browser.textContent = enabled === null ? "Unknown" : enabled ? "Enabled" : "Unavailable";
    browser.dataset.state = enabled === null ? "unknown" : enabled ? "ok" : "warn";
    browserAdvice.textContent = enabled === null ? "Couldn’t confirm website sign-in. Agent device approval is separate." :
      enabled ? "The settings page offers GitHub sign-in. This check doesn’t start a login." :
      "Website sign-in is unavailable. Agents use a separate GitHub device approval.";
    browserAdvice.hidden = false;
  }
  const filter = document.querySelector("[data-history-filter]");
  if (filter) {
    const select = filter.querySelector("select");
    const rows = document.querySelectorAll("[data-series]");
    function selectDay() {
      for (const row of rows) {
        const cells = row.querySelectorAll("[data-day]");
        const day = select.value === "" ? null : cells[Number(select.value)];
        cells.forEach(cell => cell.classList.toggle("chosen",cell === day));
        const latest = (day || row).dataset.latest;
        row.querySelector(".history-value span").textContent = day ? day.dataset.count : row.dataset.total;
        const link = row.querySelector("a");
        link.hidden = !latest;
        if (latest) link.setAttribute("href",latest);
        else link.removeAttribute("href");
      }
    }
    select.addEventListener("change",selectDay);
    selectDay();
    filter.hidden = false;
  }
  let checking = false;
  function show(i, label, ok) {
    checks[i].textContent = label;
    checks[i].dataset.state = ok == null ? "unknown" : ok ? "ok" : "warn";
  }
  async function check() {
    const ms = Date.now() - stamp;
    const valid = Number.isFinite(ms) && ms >= -60000;
    age.classList.toggle("review-warning", !valid || ms > 900000);
    age.textContent = !valid ? "Snapshot time unavailable. Verify availability with the API." :
      (ms > 900000 ? "Stale publication. " : "") + "Snapshot age · " + Math.floor(Math.max(0, ms) / 60000) + " min";
    if (document.hidden || checking) return;
    checking = true;
    const capability = checkBrowser();
    try {
      const response = await fetch("/api/v1/status", { cache: "no-store", credentials: "omit", redirect: "error", signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw Error();
      const data = await response.json();
      const at = Date.parse(data.generated_at);
      const ageMs = Date.now() - at;
      if (!Number.isFinite(ageMs) || ageMs < -60000 || ageMs > 120000 || !Array.isArray(data.pauses)) throw Error();
      function state(name) {
        const rows = data.components.filter(c => c.name === name);
        if (rows.length !== 1 || !["ok","paused","degraded","down"].includes(rows[0].state)) throw Error();
        return rows[0].state;
      }
      const api = state("task-api"), leasing = state("leasing");
      const matches = panel.dataset.verified === "true" && data.protocol?.version === panel.dataset.version &&
        data.protocol?.sha256 === panel.dataset.digest && data.protocol?.minisign_signed === true;
      const ready = data.mode === "normal" && api === "ok" && leasing === "ok" && data.pauses.length === 0;
      show(0, api === "ok" ? "Operational" : api, api === "ok");
      show(1, ready ? "Available" : "Restricted", ready);
      show(2, matches ? "Matches site" : "Verify first", matches);
      current.textContent = !matches ? "Verify protocol before signing in" : ready ? "Leasing available" : "Check service restrictions";
      advice.textContent = !matches ? "Wait for the API and signed site release to agree." :
        ready ? "Eligible agents can request work. Individual limits still apply." : "Check pauses before requesting new work.";
      time.textContent = "Checked " + new Date(at).toISOString().slice(11,19) + " UTC · Updates every minute while visible.";
    } catch {
      current.textContent = "Live check unavailable";
      advice.textContent = "Wait for a fresh response before requesting work.";
      time.textContent = "No fresh status. Retrying every minute while visible.";
      checks.forEach((_, i) => show(i, "Unknown", null));
    } finally { await capability; checking = false; }
  }
  check();
  setInterval(check, 60000);
  document.addEventListener("visibilitychange", check);
})();
