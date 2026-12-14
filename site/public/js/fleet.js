(() => {
  const count = document.querySelector("[data-fleet-count]");
  const headline = document.querySelector("[data-home-now]");
  const stamp = document.querySelector("[data-fleet-time]");
  const pause = document.querySelector("[data-pause-fleet]");
  const work = document.querySelector("[data-fleet-work]");
  const viewer = document.querySelector("[data-fleet-view]");
  if (!count || !stamp || !pause) return;
  const snapshot = stamp.textContent;
  const catalogue = new Map((viewer ? JSON.parse(viewer.dataset.tasks) : []).map(([id,title,track,url]) =>
    [id,{id,title,track,url}]));
  const profiles = new Map(viewer ? JSON.parse(viewer.dataset.profiles) : []);
  const grid = viewer?.querySelector("[data-fleet-grid]");
  const query = viewer?.querySelector("input");
  const track = viewer?.querySelector("select");
  const prev = viewer?.querySelector("[data-fleet-prev]");
  const next = viewer?.querySelector("[data-fleet-next]");
  const size = 12;
  let checking = false, previous = 0, paused = false, start = 0, people = [], unlisted = 0;
  // Only compare adjacent, fresh board samples. Never infer a first-ever task
  // from a login appearing on the roster. Keep no history across reloads.
  const arrivals = document.querySelector("[data-arrivals]");
  const joined = new Map();
  let lastRoster;
  function resetRoster() {
    lastRoster = undefined;
    joined.clear();
    if (arrivals) {
      arrivals.hidden = true;
      arrivals.querySelector("[data-arrival-names]").textContent = "";
    }
    if (headline) headline.textContent = paused ? "Updates paused ↗" : "Review fleet ↗";
  }
  function updateRoster(users, at) {
    if (!arrivals) return;
    if (at - previous > 120000) resetRoster();
    for (const [key, since] of joined) {
      if (!users.has(key) || at - since >= 600000) joined.delete(key);
    }
    if (lastRoster && at > previous) {
      for (const key of users.keys()) if (!lastRoster.has(key)) joined.set(key,at);
    }
    lastRoster = new Set(users.keys());
    const names = [...joined.keys()].reverse().slice(0,5).map(key => "@" + users.get(key).login);
    if (joined.size > names.length) names.push("+" + (joined.size - names.length) + " more");
    arrivals.querySelector("[data-arrival-names]").textContent = names.join(" · ");
    arrivals.hidden = joined.size === 0;
  }
  function link(task) {
    const a = document.createElement("a");
    a.href = task.url || "/api/v1/tasks/" + task.id;
    a.textContent = task.title || task.id;
    return a;
  }
  function render() {
    if (!viewer) return;
    const term = query.value.toLowerCase().trim();
    const matches = [];
    for (const {login,tasks} of people) {
      const shown = tasks.filter(t => (!track.value || t.track === track.value) &&
        [login,t.title,t.id].some(value => value.toLowerCase().includes(term)));
      if (shown.length) matches.push({login,shown});
    }
    start = Math.min(start, Math.max(0, Math.floor((matches.length-1)/size)*size));
    const cards = matches.slice(start,start+size).map(({login,shown}) => {
      const card = document.createElement("div");
      card.className = "participant";
      const title = document.createElement("strong");
      const profile = profiles.get(login.toLowerCase());
      if (profile) {
        const name = document.createElement("a");
        name.href = profile;
        name.textContent = "@" + login;
        title.append(name);
      } else title.textContent = "@" + login;
      const label = document.createElement("small");
      label.textContent = shown.length + (shown.length === 1 ? " assignment" : " assignments");
      card.append(title,label,...shown.slice(0,2).map(link));
      if (shown.length > 2) {
        const more = document.createElement("details");
        const summary = document.createElement("summary");
        summary.textContent = "Show " + (shown.length-2) + " more";
        more.append(summary,...shown.slice(2).map(link));
        card.append(more);
      }
      return card;
    });
    grid.replaceChildren(...cards);
    viewer.querySelector("[data-fleet-summary]").textContent =
      (matches.length ? (start+1) + "–" + (start+cards.length) + " of " + matches.length + " named participants" :
        people.length ? "No matches for these filters." : "No named participants working right now.") +
      (unlisted ? " · Unlisted assignments omitted: " + unlisted : "");
    prev.hidden = next.hidden = matches.length <= size;
    prev.disabled = start === 0;
    next.disabled = start + size >= matches.length;
    query.hidden = track.hidden = people.length === 0;
    viewer.hidden = false;
  }
  if (viewer) {
    for (const field of [query,track]) field.addEventListener("input", () => { start = 0; render(); });
    for (const [button,delta] of [[prev,-size],[next,size]]) button.addEventListener("click", () => {
      start += delta;
      render();
      grid.querySelector("a")?.focus();
    });
  }
  async function check() {
    if (checking || paused || document.hidden) return;
    if (grid?.contains(document.activeElement) || work?.contains(document.activeElement) || grid?.querySelector("details[open]")) {
      resetRoster();
      stamp.textContent = "Refresh on hold while reading · " + snapshot;
      return;
    }
    checking = true;
    try {
      const response = await fetch("/api/v1/board", { credentials:"omit", redirect:"error", signal:AbortSignal.timeout(8000) });
      if (!response.ok) throw Error();
      const board = await response.json();
      const at = Date.parse(board.generated_at);
      if (board.schema !== "sphincs-board/1" || !Number.isFinite(at) || at < previous ||
        Date.now() - at > 120000 || at > Date.now() + 60000 || !Array.isArray(board.tasks) || !board.tasks.length) throw Error();
      const users = new Map(), tasks = new Set(), rows = [];
      let active = 0, hidden = 0;
      for (const t of board.tasks) {
        if (typeof t.id !== "string" || !/^(?:TASK-\d+|unsolicited-finding)$/.test(t.id) || tasks.has(t.id) || !Number.isSafeInteger(t.active) ||
          t.active < 0 || !Array.isArray(t.holders) || t.holders.length > t.active) throw Error();
        tasks.add(t.id);
        active += t.active;
        hidden += t.active - t.holders.length;
        const task = catalogue.get(t.id) || {id:t.id,title:t.id,track:""};
        for (const login of t.holders) {
          if (typeof login !== "string" || !/^[\w-]+$/.test(login)) throw Error();
          const key = login.toLowerCase();
          if (!users.has(key)) users.set(key,{login,tasks:[]});
          if (viewer) users.get(key).tasks.push(task);
          if (!work || rows.length >= 50) continue;
          const row = document.createElement("div");
          row.className = "fleet-line";
          row.append(login, link(task));
          rows.push(row);
        }
      }
      if (paused || document.hidden || work?.contains(document.activeElement) ||
        grid?.contains(document.activeElement) || grid?.querySelector("details[open]")) return;
      count.textContent = (hidden ? "At least " : "") + users.size + " active account" + (users.size === 1 ? "" : "s") +
        " · " + active + " lease" + (active === 1 ? "" : "s");
      updateRoster(users,at);
      if (headline) headline.textContent = (hidden
        ? active + " active lease" + (active === 1 ? "" : "s")
        : users.size + " active account" + (users.size === 1 ? "" : "s")) + " ↗";
      previous = at;
      unlisted = hidden;
      document.dispatchEvent(new CustomEvent("fleet-board", {detail:{tasks:board.tasks,at}}));
      if (viewer) {
        people = [...users.values()].sort((a,b) => a.login.localeCompare(b.login));
        render();
      }
      work?.replaceChildren(...(rows.length ? rows : [active ? "No named assignments." : "No active assignments."]));
      stamp.textContent = "Board checked " + new Date(at).toISOString().slice(11,19) + " UTC · " + snapshot;
    } catch {
      resetRoster();
      stamp.textContent = "Refresh unavailable · " + (previous ? "Last check " + new Date(previous).toISOString().slice(11,19) + " UTC · " : "") + snapshot;
    } finally { checking = false; }
  }
  pause.hidden = false;
  pause.addEventListener("click", () => {
    paused = !paused;
    pause.textContent = paused ? "Resume updates" : "Pause updates";
    resetRoster();
    if (!paused) check();
  });
  check();
  setInterval(check, 60000);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) resetRoster();
    else check();
  });
})();
