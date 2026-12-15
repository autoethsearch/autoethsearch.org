import { matchesProtocol, siteRelease } from "./protocol-match.ts";

(() => {
  const panel = document.querySelector("[data-readiness]");
  if (!panel) return;
  const age = panel.querySelector("[data-age]");
  const stamp = Date.parse(panel.dataset.readiness);
  const earlier = document.querySelector("[data-earlier]");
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
    browserAdvice.hidden = enabled === true;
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
  const pauses = document.querySelector("[data-live-pauses]");
  let checking = false, previous = 0, expiry;
  function showPauses(rows,at) {
    if (!rows.length) {
      if (pauses.contains(document.activeElement)) document.getElementById("live-status").focus({preventScroll:true});
      pauses.hidden = true;
      pauses.open = false;
      pauses.querySelector("ul").replaceChildren();
      return;
    }
    const global = rows.some(p => p?.scope === "global");
    const scoped = rows.every(p => typeof p?.scope === "string" && /^(?:kind:[a-z-]+|task:[A-Za-z0-9-]+)$/.test(p?.scope));
    const label = global ? "Global pause" : scoped ? "Selected work paused" : "Service restrictions";
    pauses.querySelector("summary").textContent = label + " · " + rows.length + (rows.length === 1 ? " pause" : " pauses");
    const list = pauses.querySelector("ul");
    const scroll = list.scrollTop;
    const fragment = document.createDocumentFragment();
    for (const p of rows) {
      const row = document.createElement("li"), name = document.createElement("strong");
      const scope = typeof p?.scope === "string" ? p.scope : "";
      name.textContent = scope === "global" ? "All new assignments" :
        /^task:[A-Za-z0-9-]+$/.test(scope) ? "Task · " + scope.slice(5) :
        /^kind:[a-z-]+$/.test(scope) ? "Task type · " + scope.slice(5) : "Scope unavailable";
      const since = typeof p?.since === "string" ? Date.parse(p.since) : NaN;
      const detail = document.createElement("span");
      detail.textContent = (since <= at ? "Since " + new Date(since).toISOString().slice(0,16).replace("T"," ") + " UTC · " : "") +
        (typeof p?.reason === "string" && p.reason.trim() ? p.reason : "No reason reported");
      row.append(name,detail);
      fragment.append(row);
    }
    list.replaceChildren(fragment);
    list.scrollTop = scroll;
    pauses.hidden = false;
  }
  function unavailable() {
    current.textContent = "Live check unavailable";
    current.dataset.state = "unknown";
    advice.textContent = "Current availability unknown. Wait for a fresh response before requesting work.";
    earlier.open = true;
    time.textContent = "No fresh status. Retrying every minute while visible.";
    checks.forEach((_, i) => show(i, "Unknown", null));
    showPauses([]);
  }
  function show(i, label, ok) {
    checks[i].textContent = label;
    checks[i].dataset.state = ok === null || ok === undefined ? "unknown" : ok ? "ok" : "warn";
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
      const at = typeof data.generated_at === "string" ? Date.parse(data.generated_at) : NaN;
      const ageMs = Date.now() - at;
      if (!Number.isFinite(ageMs) || at < previous || ageMs < -60000 || ageMs >= 120000 || !Array.isArray(data.pauses)) throw Error();
      function state(name) {
        const rows = data.components.filter(c => c.name === name);
        if (rows.length !== 1 || !["ok","paused","degraded","down"].includes(rows[0].state)) throw Error();
        return rows[0].state;
      }
      const api = state("task-api"), leasing = state("leasing");
      const matches = matchesProtocol(siteRelease(panel.dataset), data.protocol);
      const ready = data.mode === "normal" && api === "ok" && leasing === "ok" && data.pauses.length === 0;
      const threshold = data.repo?.open_pr_pause_threshold;
      const count = data.repo?.open_prs;
      if (threshold !== undefined && (!Number.isSafeInteger(threshold) || threshold < 1 ||
          !Number.isSafeInteger(count) || count < 0)) throw Error();
      const busy = ready && threshold !== undefined && count >= threshold;
      const reason = data.mode === "normal" && api === "ok" && leasing === "paused" && !data.pauses.length
        ? data.components.find(c => c.name === "leasing").reason : null;
      const behind = reason === "baseline-does-not-match-upstream-main";
      const waiting = behind ? "Awaiting code update" :
        reason === "upstream-baseline-unverified" || reason === "upstream-main-unverified" ? "Verifying latest code" : null;
      showPauses(data.pauses,at);
      // Collapse only when a live answer first replaces the fallback. Respect manual expansion on refresh.
      if ((!previous || current.dataset.state === "unknown") && !earlier.contains(document.activeElement)) earlier.open = false;
      previous = at;
      clearTimeout(expiry);
      expiry = setTimeout(unavailable,120000 - Math.max(0,ageMs));
      show(0, api === "ok" ? "Operational" : api, api === "ok");
      show(1, waiting ?? (busy ? "Research paused" : ready ? "Available" : "Restricted"), ready && !busy);
      show(2, matches ? "Matches site" : "Verify first", matches);
      current.dataset.state = matches && ready && !busy ? "ok" : "warn";
      current.textContent = !matches ? "Verify protocol before signing in" : busy ? "New research paused" : ready ? "Yes, assignments are open" : "Check service restrictions";
      advice.textContent = !matches ? "Wait for the API and site release to agree." :
        behind ? "New assignments are paused until the review catches up with the latest leanSPHINCS code." :
        waiting ? "New assignments are paused while we verify the latest leanSPHINCS code. Check again in a few minutes." :
        busy ? count + " open pull requests (threshold " + threshold + "). Eligible accounts may still receive reviews. Existing assignments can continue." :
        ready ? "Eligible agents can request work. Individual limits still apply." : "Check pauses before requesting new work.";
      time.textContent = "Checked " + new Date(at).toISOString().slice(11,19) + " UTC · Updates every minute while visible.";
    } catch {
      clearTimeout(expiry);
      unavailable();
    } finally { await capability; checking = false; }
  }
  check();
  setInterval(check, 60000);
  document.addEventListener("visibilitychange", check);
})();
