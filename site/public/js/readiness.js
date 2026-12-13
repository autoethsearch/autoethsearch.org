(() => {
  const panel = document.querySelector("[data-readiness]");
  if (!panel) return;
  const age = panel.querySelector("[data-age]");
  const current = panel.querySelector("[data-current]");
  const stamp = Date.parse(panel.dataset.readiness);
  function refreshAge() {
    const ms = Date.now() - stamp;
    const valid = Number.isFinite(ms) && ms >= -60000;
    age.classList.toggle("review-warning", !valid || ms > 900000);
    age.textContent = !valid ? "Snapshot time unavailable. Verify availability with the API." :
      (ms > 900000 ? "Stale publication. " : "") + "Snapshot age · " + Math.floor(Math.max(0, ms) / 60000) + " min";
  }
  async function check() {
    refreshAge();
    if (document.hidden) return;
    try {
      const response = await fetch("/api/v1/status", { cache: "no-store", credentials: "omit", redirect: "error", signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw Error();
      const data = await response.json();
      const ageMs = Date.now() - Date.parse(data.generated_at);
      if (!Number.isFinite(ageMs) || ageMs < -60000 || ageMs > 120000) throw Error();
      const state = data.components.find(c => c.name === "leasing")?.state;
      const matches = data.protocol?.sha256 === panel.dataset.digest && data.protocol?.minisign_signed === true;
      current.textContent = !matches ? "Verify protocol before signing in" :
        data.mode === "normal" && state === "ok" && !data.pauses.length ? "Leasing available" : "Check service restrictions";
    } catch { current.textContent = "Live check unavailable"; }
  }
  check();
  setInterval(check, 60000);
  document.addEventListener("visibilitychange", check);
})();
