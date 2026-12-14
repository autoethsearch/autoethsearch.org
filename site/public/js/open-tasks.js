// Enhance the published open set. Only the automatic filter follows live changes to pool membership.
(() => {
  const panel = document.querySelector(".task-finder");
  if (!panel) return;
  const results = panel.querySelector(".task-results");
  const template = panel.querySelector("template").content.firstElementChild;
  const catalog = new Map(JSON.parse(panel.dataset.catalog).map(row => [row.id,row]));
  const published = [...catalog.values()].filter(row => row.state === "open");
  let live = new Map();
  let poolRows = [];
  const query = panel.querySelector("input");
  const reset = panel.querySelector("[data-reset-tasks]");
  const kind = panel.querySelector(".kind-select");
  const track = panel.querySelector(".track-select");
  const work = panel.querySelector(".work-select");
  const sort = panel.querySelector(".sort-select");
  const buttons = panel.querySelectorAll(".kind-buttons button");
  const [prev, next] = panel.querySelectorAll(".task-pager button");
  const status = panel.querySelector('[role="status"]');
  const poolControl = panel.querySelector(".task-pool");
  const automatic = poolControl.querySelector("input");
  const stamp = poolControl.querySelector("[data-pool-time]");
  let pool, expiry;
  let waiting = true;
  const pageSize = 8;
  let start = 0;
  let matches = [];

  function freeSlots(row) {
    const task = live.get(row.id);
    if (!task) return row.free ?? Infinity;
    if (task.state !== "open") return 0;
    return task.slots ? Math.max(0, task.slots - task.active - task.fulfilled) : Infinity;
  }

  function render(row, link) {
    const task = live.get(row.id);
    const changed = task && task.state !== "open";
    const free = freeSlots(row);
    const slots = task?.slots ?? row.slots;
    link.dataset.openTask = row.id;
    link.dataset.free = String(free);
    link.href = row.url || "/board/task/#task=" + encodeURIComponent(row.id);
    link.querySelector("small").textContent = row.id + " · " + row.heading;
    link.querySelector("strong").textContent = row.title.replace(/^(Q\d+|EVM \d+) · /, "");
    link.querySelector(".api-label").hidden = !!row.url;
    link.querySelector(".skill").textContent = row.track
      ? row.track[0].toUpperCase() + row.track.slice(1).replaceAll("-", " ") : "Track unknown";
    link.dataset.track = row.track;
    link.querySelector("[data-tier]").textContent = row.tier || "Unknown";
    const label = link.querySelector("[data-free-label]");
    label.toggleAttribute("data-changed", !!changed || free < 0);
    label.textContent = changed ? "Now " + task.state.replaceAll("-", " ") :
      free < 0 ? "Unknown" : free === Infinity ? "Unlimited" : free + " / " + slots;
    const workLabel = link.querySelector("[data-work-label]");
    workLabel.hidden = !row.work;
    workLabel.textContent = row.work || "";
    const n = pool?.get(row.id);
    const poolLabel = link.querySelector("[data-pool-label]");
    poolLabel.hidden = n === undefined;
    poolLabel.textContent = n === undefined ? "" : "Automatic pool · " +
      (n === 0 ? "No slot limit" : n + (n === 1 ? " slot" : " slots")) +
      (row.state === "open" ? "" : row.state ? " · Previously " + row.state.replaceAll("-", " ") : " · Awaiting publication");
  }

  // Keep the DOM bounded and reuse the focused link when its position changes.
  function showPage() {
    const visible = matches.slice(start, start + pageSize);
    const links = new Map([...results.children].map(link => [link.dataset.openTask,link]));
    const focused = document.activeElement?.dataset?.openTask;
    const nextLinks = visible.map(row => {
      const link = links.get(row.id) ?? template.cloneNode(true);
      render(row,link);
      return link;
    });
    if (links.size !== visible.length || nextLinks.some((link,i) => results.children[i] !== link)) {
      results.replaceChildren(...nextLinks);
      if (focused && links.has(focused)) {
        if (nextLinks.includes(links.get(focused))) links.get(focused).focus({preventScroll:true});
        else automatic.focus();
      }
    }
    prev.disabled = start === 0;
    next.disabled = start + pageSize >= matches.length;
    const message = automatic.checked && !pool
      ? (waiting ? "Checking the assignment pool…" : "Assignment data unavailable. Clear the filter to browse all tasks.")
      : matches.length
      ? (start + 1) + "–" + (start + visible.length) + " of " + matches.length + (matches.length === 1 ? " task" : " tasks")
      : "No matching tasks";
    if (status.textContent !== message) status.textContent = message;
  }

  function filter(refresh = false) {
    const needle = query.value.trim().toLowerCase();
    reset.hidden = !(query.value || kind.value || work.value || track.value || sort.value !== "priority" || automatic.checked);
    for (const button of buttons) button.setAttribute("aria-pressed", String(button.dataset.kind === kind.value));
    const rows = automatic.checked ? poolRows : published;
    matches = rows.filter(row => (!kind.value || row.kind === kind.value)
      && (!work.value || (work.value === "records" && row.records > 0)
        || (work.value === "empty" && row.records === 0)
        || (work.value === "open" && row.submissions))
      && (!track.value || row.track === track.value)
      && (!needle || (row.title + " " + row.id + " " + row.heading).toLowerCase().includes(needle)));
    const value = row => sort.value === "slots"
      ? (automatic.checked ? pool.get(row.id) || Infinity : freeSlots(row))
      : sort.value === "records" ? row.records : row.priority;
    matches.sort((a, b) => {
      const delta = sort.value === "id" ? 0 : value(b) - value(a);
      return delta || a.id.localeCompare(b.id);
    });
    const focused = refresh && document.activeElement?.dataset?.openTask;
    const retained = focused ? matches.findIndex(row => row.id === focused) : -1;
    const page = retained >= 0 ? Math.floor(retained / pageSize) : Math.floor(start / pageSize);
    start = refresh ? Math.max(0, Math.min(page, Math.ceil(matches.length / pageSize) - 1)) * pageSize : 0;
    showPage();
  }

  function categories() {
    const rows = automatic.checked ? poolRows : published;
    const counts = new Map([["",rows.length]]);
    for (const row of rows) if (row.kind) counts.set(row.kind,(counts.get(row.kind) ?? 0) + 1);
    for (const button of buttons) {
      const count = counts.get(button.dataset.kind) ?? 0;
      button.hidden = !count && !!button.dataset.kind && button.dataset.kind !== kind.value && button !== document.activeElement;
      button.querySelector("span").textContent = String(count);
    }
    for (const option of kind.options) {
      const count = counts.get(option.value) ?? 0;
      option.hidden = !count && !!option.value && option.value !== kind.value;
      option.textContent = option.dataset.name + " (" + count + ")";
    }
  }

  function updatePool(nextPool, at) {
    waiting = false;
    clearTimeout(expiry);
    pool = nextPool;
    poolRows = [];
    if (pool) {
      poolControl.hidden = false;
      let additional = 0;
      for (const id of pool.keys()) {
        const row = catalog.get(id);
        if (row?.state !== "open") additional++;
        poolRows.push(row ?? {id, title:"Task details pending", heading:"Live task", priority:-1, records:-1, track:""});
      }
      stamp.textContent = pool.size + (pool.size === 1 ? " task" : " tasks") + " in the pool" +
        (additional ? " · " + additional + " outside the published open list" : "") + " · " +
        new Date(at).toISOString().slice(11,19) + " UTC.";
      expiry = setTimeout(() => updatePool(null), Math.max(0, at + 120000 - Date.now()));
    } else {
      stamp.textContent = "Assignment pool unavailable.";
    }
    automatic.disabled = !pool && !automatic.checked && document.activeElement !== automatic;
    if (automatic.checked) {
      categories();
      filter(true);
    } else showPage();
  }
  document.addEventListener("board-slots", event => {
    live = event.detail.tasks;
    updatePool(event.detail.pool, event.detail.at);
  });
  document.addEventListener("board-delayed", () => updatePool(null));
  automatic.addEventListener("change", () => {
    if (!pool) {
      automatic.checked = false;
      automatic.disabled = document.activeElement !== automatic;
    }
    categories();
    history.replaceState(history.state, "", automatic.checked ? "#automatic" : "#finder");
    filter();
  });
  automatic.addEventListener("blur", () => { automatic.disabled = !pool && !automatic.checked; });

  reset.addEventListener("click", () => {
    query.value = kind.value = track.value = work.value = "";
    sort.value = "priority";
    if (automatic.checked) history.replaceState(history.state, "", "#finder");
    fromLink();
    query.focus();
  });

  for (const button of buttons) button.addEventListener("click", () => {
    kind.value = button.dataset.kind;
    filter();
  });
  for (const control of [query, kind, track, work, sort]) control.addEventListener("input", () => filter());
  function turn(delta) {
    start += delta;
    showPage();
    results.firstElementChild.focus({ preventScroll: true });
    panel.scrollIntoView({ block: "start" });
  }
  prev.addEventListener("click", () => turn(-pageSize));
  next.addEventListener("click", () => turn(pageSize));
  function fromLink() {
    const requested = location.hash === "#automatic";
    if (requested) {
      poolControl.hidden = false;
      automatic.disabled = false;
      if (waiting) stamp.textContent = "Checking the assignment pool…";
    }
    if (!requested && !pool) automatic.disabled = true;
    automatic.checked = requested;
    categories();
    filter();
  }
  window.addEventListener("hashchange", () => {
    if (["#automatic","#finder",""].includes(location.hash)) fromLink();
  });
  fromLink();
  panel.hidden = false;
})();
