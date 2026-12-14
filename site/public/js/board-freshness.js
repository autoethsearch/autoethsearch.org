// Keep the published grouping and reading position. Only slot availability changes in place.
(() => {
  const notice = document.querySelector("[data-new-snapshot]");
  if (!notice) return; // No board or ranking to refresh.
  const published = Date.parse(notice.closest("[data-snapshot-time]").dataset.snapshotTime);
  const slots = document.querySelector("[data-slot-update]");
  const summary = document.querySelector("[data-board-count]");
  const rows = [...document.querySelectorAll("[data-task][data-group]")];
  const overview = !!document.querySelector("[data-board]");
  let profiles = new Map(JSON.parse(document.querySelector("[data-board-profiles]")?.dataset.boardProfiles ?? "[]"));
  document.addEventListener("published-profiles", event => {
    profiles = event.detail;
    for (const link of document.querySelectorAll("[data-holders] [data-live-holder]")) {
      const path = profiles.get(link.dataset.liveHolder);
      if (path) link.href = path;
    }
  });
  const minute = 60_000;
  // Once a catalog task has appeared, a later response missing it is incomplete.
  const imported = new Set();
  let lastUpdate = published;
  let checking = false;

  // A delayed API response should never block a newer static publication.
  const boardUrl = "/api/v1/board";
  const manifestUrl = "/data/content-manifest.json";
  const deadlines = new Map();
  const waiting = url => Date.now() < deadlines.get(url);
  async function readJson(url) {
    const response = await fetch(url, { credentials: "omit", redirect: "error", signal: AbortSignal.timeout(10_000) });
    if (!response.ok) {
      const until = globalThis.sphincsRetryAfter?.(response) ?? (response.status === 429 ? Date.now()+minute : 0);
      deadlines.set(url,until);
      throw Error("Board refresh unavailable");
    }
    deadlines.delete(url);
    return response.json();
  }

  async function checkPublication() {
    const manifest = await readJson(manifestUrl);
    if (manifest.schema === "sphincs-content-manifest/1" && Date.parse(manifest.generated_from_snapshot) > published) {
      notice.hidden = false;
    }
  }

  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const fulfilledText = (n) => n ? `, ${n} fulfilled` : "";

  function updateRow(row, task) {
    const { active, slots, fulfilled, holders, state } = task;
    const occupancy = slots === 0 ? `${active} leased, no slot limit` : `${active} of ${plural(slots, "slot")} leased`;
    row.querySelector("[data-slots]").textContent = occupancy + fulfilledText(fulfilled);
    row.querySelector("[data-state-change]").textContent = state === row.dataset.group ? "" : ` · Now ${state.replaceAll("-", " ")}`;

    const names = row.querySelector("[data-holders]");
    const preview = holders.slice(0,Number(names.dataset.holderLimit) || 5);
    const overflow = holders.length > preview.length;
    const more = names.querySelector("[data-more-holders]");
    const previous = [...names.querySelectorAll("a:not([data-more-holders])")];
    const roster = "/fleet/#task=" + row.dataset.task;
    const rosterLabel = "View roster · " + holders.length + " listed";
    // Preserve stable, published profile links if the preview is unchanged.
    if (previous.length === preview.length && previous.every((a,i) => a.textContent === preview[i]) &&
        !names.hasAttribute("data-unknown") && holders.length === active && !!more === overflow) {
      if (more) {
        more.href = roster;
        more.textContent = rosterLabel;
      }
      return;
    }
    const focused = names.contains(document.activeElement);
    const loginKey = focused && document.activeElement !== more ? document.activeElement.textContent.toLowerCase() : null;
    let target;
    names.replaceChildren();
    names.toggleAttribute("data-unknown", holders.length < active);
    if (active && overview) names.append(" · held by ");
    for (const [i, login] of preview.entries()) {
      const link = document.createElement("a");
      link.dataset.liveHolder = login.toLowerCase();
      link.href = profiles.get(link.dataset.liveHolder) ?? "/fleet/#participant=" + encodeURIComponent(login);
      link.textContent = login;
      if (link.dataset.liveHolder === loginKey) target = link;
      names.append(i ? ", " : "", link);
    }
    if (holders.length < active) names.append(holders.length ? ", others" : "unlisted contributor");
    if (overflow) {
      const link = document.createElement("a");
      link.dataset.moreHolders = "";
      link.href = roster;
      link.textContent = rosterLabel;
      names.append(" · ",link);
      target ??= link;
    }
    if (!active && !overview) names.append("Nobody");
    // Avoid moving keyboard users to a different person after a live update.
    if (focused) {
      if (!target) {
        row.tabIndex = -1;
        target = row;
      }
      target.focus({preventScroll:true});
    }
  }

  async function refreshSlots() {
    const board = await readJson(boardUrl);
    const at = Date.parse(board.generated_at);
    const validCount = (n) => Number.isSafeInteger(n) && n >= 0;
    if (board.schema !== "sphincs-board/1" || typeof board.generated_at !== "string" || !Number.isFinite(at) ||
        Date.now() - at > 2 * minute || at > Date.now() + minute ||
        !Array.isArray(board.tasks) || !board.tasks.length) throw Error("Invalid board snapshot");
    if (at < lastUpdate) throw Error("Older board snapshot");
    const tasks = new Map();
    for (const task of board.tasks) {
      if (typeof task.id !== "string" || !task.id || tasks.has(task.id) || typeof task.state !== "string" ||
          ![task.active, task.slots, task.fulfilled].every(validCount) || !Array.isArray(task.holders) ||
          task.holders.length > task.active || !task.holders.every((login) => typeof login === "string" && /^[\w-]{1,39}$/.test(login))) {
        throw Error("Invalid board task");
      }
      tasks.set(task.id, task);
    }
    // Capped columns omit tasks. Count the published set, using only reported limits.
    const local = overview ? new Map(JSON.parse(summary.dataset.localSlots)) :
      new Map(rows.filter((r) => r.hasAttribute("data-local-slots")).map((r) => [r.dataset.task, Number(r.dataset.localSlots)]));
    const ids = overview ? [...summary.dataset.liveTasks.split(" ").filter(Boolean), ...local.keys()] : rows.map((r) => r.dataset.task);
    let catalog = 0, active = 0, capacity = 0, fulfilled = 0, unlimited = 0, unlimitedLeases = 0;
    for (const id of ids) {
      const task = tasks.get(id);
      if (!task) {
        if (!local.has(id) || imported.has(id)) throw Error("Incomplete board snapshot");
        catalog++;
        continue;
      }
      const limit = task.slots;
      if (limit === 0) {
        unlimited++;
        unlimitedLeases += task.active;
      } else {
        active += task.active;
        capacity += limit;
      }
      fulfilled += task.fulfilled;
    }
    for (const id of local.keys()) if (tasks.has(id)) imported.add(id);
    for (const row of rows) {
      const task = tasks.get(row.dataset.task);
      if (task) updateRow(row, task);
    }
    const parts = [plural(ids.length, "task")];
    if (capacity) parts.push(active + " of " + plural(capacity, unlimited ? "limited slot" : "slot") + " leased");
    if (unlimited) parts.push(plural(unlimitedLeases, "active lease") + (capacity ? " on unlimited tasks" : " · No slot limit"));
    if (fulfilled) parts.push(fulfilled + " fulfilled");
    if (catalog) parts.push(catalog === ids.length ? "No board data" : plural(catalog, "task") + " without board data");
    summary.textContent = parts.join(" · ");
    lastUpdate = at;
    if (overview) document.dispatchEvent(new CustomEvent("board-slots", { detail: { tasks, at, pool:globalThis.sphincsAssignmentSlots?.(board) } }));
    const time = document.createElement("time");
    time.dateTime = new Date(at).toISOString();
    time.textContent = time.dateTime.slice(11, 16) + " UTC";
    slots.replaceChildren(" Slots updated ", time, ".");
    const extra = tasks.size + [...local.keys()].filter((id) => !tasks.has(id)).length - ids.length;
    if (overview && extra > 0) slots.append(` ${plural(extra, "new task")} pending publication.`);
  }

  async function check() {
    if (document.hidden || checking || (!notice.hidden && !slots)) return;
    checking = true;
    await Promise.allSettled([
      notice.hidden && !waiting(manifestUrl) && checkPublication(),
      slots && !waiting(boardUrl) && refreshSlots().catch(() => {
        if (overview) document.dispatchEvent(new Event("board-delayed"));
        if (!slots.querySelector("time")) slots.textContent = published ? " Showing snapshot availability." : " Live board unavailable. Slot counts unknown.";
        else slots.replaceChildren(" Last slot update ", slots.querySelector("time"), ". Refresh delayed.");
        if (waiting(boardUrl)) slots.append(" Retry after " + new Date(deadlines.get(boardUrl)).toUTCString() + ".");
      }),
    ]);
    checking = false;
  }
  document.addEventListener("visibilitychange", check);
  setInterval(check, minute);
  check();
})();
