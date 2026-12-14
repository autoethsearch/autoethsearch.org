(() => {
  const count = document.querySelector("[data-fleet-count]");
  const stamp = document.querySelector("[data-fleet-time]");
  const work = document.querySelector("[data-fleet-work]");
  if (!count || !stamp || !work) return;
  const snapshot = stamp.textContent;
  let checking = false, previous = 0;
  async function check() {
    if (checking || document.hidden) return;
    checking = true;
    try {
      const response = await fetch("/api/v1/board", { credentials:"omit", redirect:"error", signal:AbortSignal.timeout(8000) });
      if (!response.ok) throw Error();
      const board = await response.json();
      const at = Date.parse(board.generated_at);
      if (board.schema !== "sphincs-board/1" || !Number.isFinite(at) || at < previous ||
        Date.now() - at > 120000 || at > Date.now() + 60000 || !Array.isArray(board.tasks) || !board.tasks.length) throw Error();
      const users = new Set(), tasks = new Set(), rows = [];
      let active = 0, hidden = 0;
      for (const t of board.tasks) {
        if (!/^TASK-\d+$/.test(t.id) || tasks.has(t.id) || !Number.isSafeInteger(t.active) || t.active < 0 ||
          !Array.isArray(t.holders) || t.holders.length > t.active) throw Error();
        tasks.add(t.id);
        active += t.active;
        hidden += t.active - t.holders.length;
        for (const login of t.holders) {
          if (typeof login !== "string" || !/^[\w-]+$/.test(login)) throw Error();
          users.add(login.toLowerCase());
          if (rows.length >= 50) continue;
          const row = document.createElement("div");
          row.className = "fleet-line";
          const link = document.createElement("a");
          link.href = "/api/v1/tasks/" + t.id;
          link.textContent = t.id;
          row.append(login, link);
          rows.push(row);
        }
      }
      count.textContent = (hidden ? "At least " : "") + users.size + " active account" + (users.size === 1 ? "" : "s") +
        " · " + active + " lease" + (active === 1 ? "" : "s");
      previous = at;
      if (!work.contains(document.activeElement)) work.replaceChildren(...(rows.length ? rows : [active ? "No named assignments." : "No active assignments."]));
      stamp.textContent = "Board checked " + new Date(at).toISOString().slice(11,19) + " UTC · " + snapshot;
    } catch { stamp.textContent = "Refresh unavailable · " + (previous ? "Last check " + new Date(previous).toISOString().slice(11,19) + " UTC · " : "") + snapshot; }
    finally { checking = false; }
  }
  check();
  setInterval(check, 60000);
  document.addEventListener("visibilitychange", check);
})();
