(() => {
  const panel = document.querySelector("[data-readiness]");
  if (!panel) return;
  const age = panel.querySelector("[data-age]");
  const stamp = Date.parse(panel.dataset.readiness);
  const current = document.querySelector("[data-current]");
  const advice = document.querySelector("[data-live-advice]");
  const time = document.querySelector("[data-live-time]");
  const checks = document.querySelectorAll("[data-live-check]");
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
    } finally { checking = false; }
  }
  check();
  setInterval(check, 60000);
  document.addEventListener("visibilitychange", check);
})();
