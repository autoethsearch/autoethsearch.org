(() => {
  const participant = login => "/fleet/#participant=" + encodeURIComponent(login);
  async function readBoard(previous, signal) {
    const response = await fetch("/api/v1/board", { credentials:"omit", redirect:"error", signal });
    if (!response.ok) throw Error();
    const board = await response.json();
    const at = Date.parse(board.generated_at);
    if (board.schema !== "sphincs-board/1" || !Number.isFinite(at) || at < previous ||
      Date.now() - at > 120000 || at > Date.now() + 60000 || !Array.isArray(board.tasks) || !board.tasks.length) throw Error();
    const tasks = new Set();
    for (const t of board.tasks) {
      if (typeof t.id !== "string" || !/^(?:TASK-\d+|unsolicited-finding)$/.test(t.id) || tasks.has(t.id) || !Number.isSafeInteger(t.active) ||
        t.active < 0 || !Array.isArray(t.holders) || t.holders.length > t.active) throw Error();
      tasks.add(t.id);
      for (const login of t.holders) {
        if (typeof login !== "string" || !/^[\w-]{1,39}$/.test(login)) throw Error();
      }
    }
    return {tasks:board.tasks,at,compactNotes:board.field_notes === true};
  }

  // Poll only while expanded. Filter the shared board locally.
  function followProfile(panel) {
    const handle = panel.dataset.profileProgress.toLowerCase();
    const catalogue = new Map(JSON.parse(panel.dataset.tasks).map(([id,title,,href,map]) => [id,{title,href,map}]));
    const status = panel.querySelector("[data-watch-status]");
    const button = panel.querySelector("[data-watch-pause]");
    const list = panel.querySelector("[data-watch-list]");
    const more = panel.querySelector("[data-watch-more]");
    let previous = 0, paused = false, request, shown;
    let limit = 6;
    function page() {
      [...list.children].forEach((card, i) => { card.hidden = i >= limit; });
      const remaining = list.childElementCount - limit;
      more.hidden = remaining <= 0;
      if (!more.hidden) more.textContent = "Show more assignments · " + remaining + " left";
    }
    more.onclick = () => {
      const first = list.children[limit];
      limit += 6;
      page();
      if (first) {
        first.tabIndex = -1;
        (first.querySelector("a") ?? first).focus();
      }
    };
    const readingProfile = () => list.contains(document.activeElement) || more === document.activeElement;
    const time = () => new Date(previous).toISOString().slice(0,19).replace("T"," ") + " UTC";
    function describe(reason) {
      status.textContent = reason + (previous ? " · Last check " + time() : "");
    }
    function render(board) {
      const tasks = board.tasks.filter(t => t.holders.some(login => login.toLowerCase() === handle));
      const key = tasks.map(t => t.id).join(",");
      if (key !== shown) {
        const cards = tasks.map(({id}) => {
          const info = catalogue.get(id);
          const card = document.createElement("div");
          const code = document.createElement("small");
          code.textContent = id;
          const label = document.createElement(info?.href ? "a" : "strong");
          label.textContent = info?.title ?? "Awaiting publication";
          if (info?.href) label.href = info.href;
          card.append(code,label);
          if (info?.map) {
            const map = document.createElement("a");
            map.href = info.map;
            map.textContent = "View on map →";
            card.append(map);
          }
          return card;
        });
        list.replaceChildren(...cards);
        page();
        shown = key;
      }
      previous = board.at;
      const count = tasks.length;
      const message = count ? count + (count === 1 ? " active assignment" : " active assignments") : "No public assignments shown";
      status.textContent = message + " · Checked " + time();
    }
    async function check() {
      if (!panel.open || document.hidden || paused || request) return;
      if (readingProfile()) return describe("Refresh on hold while reading");
      if (!previous) status.textContent = "Checking the board…";
      const controller = new AbortController();
      request = controller;
      const timer = setTimeout(() => controller.abort(),8000);
      try {
        const board = await readBoard(previous,controller.signal);
        if (request !== controller) return;
        if (readingProfile()) return describe("Refresh on hold while reading");
        render(board);
        document.dispatchEvent(new CustomEvent("fleet-board",{detail:board}));
      } catch {
        if (request !== controller) return;
        describe("Board unavailable · Retrying in a minute");
        document.dispatchEvent(new Event("fleet-unavailable"));
      } finally {
        clearTimeout(timer);
        if (request === controller) request = null;
      }
    }
    function sync() {
      const stop = paused || !panel.open || document.hidden;
      if (stop) {
        request?.abort();
        request = null;
        describe(paused ? "Updates paused" : "Waiting for the board");
      }
      document.dispatchEvent(new CustomEvent("fleet-pause",{detail:stop}));
      if (!stop) check();
    }
    button.onclick = () => {
      paused = !paused;
      button.textContent = paused ? "Resume updates" : "Pause updates";
      sync();
    };
    panel.querySelector(".profile-watch").hidden = false;
    panel.addEventListener("toggle",sync);
    document.addEventListener("visibilitychange",sync);
    if (panel.open) sync();
    setInterval(check,60000);
    function openProgress() {
      if (location.hash === "#progress") panel.open = true;
    }
    window.addEventListener("hashchange",openProgress);
    openProgress();
  }

  const shortcut = document.querySelector("[data-person-work]");
  if (shortcut) {
    // The static link targets the published assignments on this very profile.
    const progress = document.querySelector("[data-profile-progress]");
    if (progress) followProfile(progress);
    shortcut.href = participant(shortcut.dataset.personWork);
    shortcut.textContent = "Check current work ↗";
    return;
  }
  const count = document.querySelector("[data-fleet-count]");
  const headline = document.querySelector("[data-home-now]");
  const stamp = document.querySelector("[data-fleet-time]");
  const pause = document.querySelector("[data-pause-fleet]");
  const work = document.querySelector("[data-fleet-work]");
  const viewer = document.querySelector("[data-fleet-view]");
  if (!count || !stamp || !pause) return;
  // Native links and :target navigate the published history even without JS.
  const periods = Array.from(document.querySelectorAll("[data-period]"));
  if (periods.length) {
    function highlight() {
      const current = periods.find(a => a.hash === location.hash) || periods.at(-1);
      for (const a of periods) {
        if (a === current) a.setAttribute("aria-current","time");
        else a.removeAttribute("aria-current");
      }
    }
    highlight();
    window.addEventListener("hashchange",highlight);
  }
  const snapshot = stamp.textContent;
  stamp.textContent = "Checking the board · " + snapshot;
  const catalogue = new Map((viewer ? JSON.parse(viewer.dataset.tasks) : []).map(([id,title,track,url]) =>
    [id,{id,title,track,url}]));
  const profiles = new Map(viewer ? JSON.parse(viewer.dataset.profiles) : []);
  const grid = viewer?.querySelector("[data-fleet-grid]");
  const query = viewer?.querySelector("input");
  const track = viewer?.querySelector("select");
  const prev = viewer?.querySelector("[data-fleet-prev]");
  const next = viewer?.querySelector("[data-fleet-next]");
  const size = 12;
  const crew = document.querySelector("[data-crew]");
  const live = crew?.querySelector("[data-live-crew]");
  const recent = crew?.querySelector("[data-recent-crew]");
  const selection = viewer?.querySelector("[data-fleet-selection]");
  const follow = document.querySelector("[data-follow-form]");
  const info = document.querySelector("[data-follow-info]");
  const pending = follow?.querySelector("[data-follow-pending]");
  function pendingStatus() {
    if (!pending) return;
    const login = selectedLogin();
    pending.hidden = !login || !viewer.hidden || !fallback?.hidden;
    pending.textContent = pending.hidden ? "" : paused
      ? "Updates paused. Resume updates to follow @" + login + "."
      : "Checking public assignments for @" + login + "…";
  }
  const fallback = document.querySelector("[data-fleet-fallback]");
  const retry = fallback?.querySelector("[data-retry-fleet]");
  const selectedLogin = () => /^#participant=([\w-]{1,39})$/.exec(location.hash)?.[1];
  const selectedTask = () => /^#task=(TASK-\d+)$/.exec(location.hash)?.[1];
  const rosterTarget = () => selectedLogin() || selectedTask() || location.hash === "#participants";
  const topics = new Set([...document.querySelectorAll("[data-atlas] [data-topic]")].map(node => node.dataset.topic));
  function showCrew(person, isArrival, at) {
    if (!crew) return;
    if (person) {
      live.querySelector("[data-crew-person]").href = participant(person.login);
      live.querySelector(".crew-initials").textContent = person.login.slice(0,2).toUpperCase();
      live.querySelector("[data-crew-label]").textContent =
        (isArrival ? "New on the roster" : "Working now") + " · " + new Date(at).toISOString().slice(11,16) + " UTC";
      live.querySelector("[data-crew-login]").textContent = "@" + person.login;
    }
    live.hidden = !person;
    recent.hidden = !!person;
  }
  let checking = false, previous = 0, paused = false, start = 0, people = [], unlisted = 0;
  // Only compare adjacent, fresh board samples. Never infer a first-ever task
  // from a login appearing on the roster. Keep no history across reloads.
  const arrivals = document.querySelector("[data-arrivals]");
  const joined = new Map();
  let lastRoster;
  function labelLastCheck() {
    if (previous && !count.textContent.startsWith("Last check")) count.textContent = "Last check · " + count.textContent;
  }
  function resetRoster() {
    lastRoster = undefined;
    joined.clear();
    showCrew(null);
    if (arrivals) {
      arrivals.hidden = true;
      arrivals.querySelector("[data-arrival-names]").textContent = "";
    }
    labelLastCheck();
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
    const keys = [...joined.keys()].reverse().slice(0,5);
    showCrew(users.get(keys[0]) || users.values().next().value, keys.length > 0, at);
    const names = arrivals.querySelector("[data-arrival-names]");
    names.replaceChildren();
    for (const key of keys) {
      const login = users.get(key).login;
      const name = document.createElement("a");
      name.href = participant(login);
      name.textContent = "@" + login;
      if (names.childNodes.length) names.append(" · ");
      names.append(name);
    }
    if (joined.size > keys.length) names.append(" · +" + (joined.size - keys.length) + " more");
    arrivals.hidden = joined.size === 0;
  }
  function link(task) {
    const a = document.createElement("a");
    a.href = task.url || "/api/v1/tasks/" + task.id;
    a.textContent = task.title || task.id;
    return a;
  }
  function assignment(task) {
    if (!topics.has(task.id)) return link(task);
    const group = document.createElement("div");
    const jump = document.createElement("a");
    jump.href = "/fleet/?focus=" + encodeURIComponent(task.id) + "#map";
    jump.textContent = "View on map ↗";
    jump.setAttribute("aria-label",jump.textContent + " · " + task.id);
    group.className = "participant-topic";
    group.append(link(task),jump);
    return group;
  }
  let watchState = "Waiting for a board update";
  function watchStatus(message) {
    watchState = message;
    if (!info || info.hidden) return;
    const when = previous ? " · Last check " + new Date(previous).toISOString().slice(11,19) + " UTC" : "";
    info.querySelector("[data-follow-update]").textContent = message + when;
  }
  function render() {
    if (!viewer) return;
    const selected = selection && selectedLogin();
    const term = query.value.toLowerCase().trim();
    const task = selection && selectedTask();
    if (selection) selection.hidden = !selected && !task;
    if (info) {
      info.hidden = !selected;
      const link = info.querySelector("[data-follow-notes]");
      const path = selected && profiles.get(selected.toLowerCase());
      link.hidden = !path;
      if (path) link.href = path + "#progress";
      else link.removeAttribute("href");
      watchStatus(watchState);
    }
    if (selected || task) {
      selection.querySelector("span").textContent = task ? "Participants on " + task : "Assignments for @" + selected;
      const profile = selected && profiles.get(selected.toLowerCase());
      const profileLink = selection.querySelector("a");
      profileLink.hidden = !profile;
      if (profile) profileLink.href = profile;
      else profileLink.removeAttribute("href");
    }
    const matches = [];
    for (const {login,tasks} of people) {
      if (selected && login.toLowerCase() !== selected.toLowerCase()) continue;
      const shown = tasks.filter(t => (!task || t.id === task) && (!track.value || t.track === track.value) &&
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
      card.append(title,label,...shown.slice(0,2).map(assignment));
      if (shown.length > 2) {
        const more = document.createElement("details");
        const summary = document.createElement("summary");
        summary.textContent = "Show " + (shown.length-2) + " more";
        more.append(summary,...shown.slice(2).map(assignment));
        card.append(more);
      }
      return card;
    });
    grid.replaceChildren(...cards);
    viewer.querySelector("[data-fleet-summary]").textContent =
      (matches.length ? (start+1) + "–" + (start+cards.length) + " of " + matches.length + " named participants" :
        task ? "No public names on this task. The roster may have changed." :
        selected ? "No active assignments shown for this handle. The roster may have changed." :
        people.length ? "No matches for these filters." : "No named participants working right now.") +
      (!task && unlisted ? " · Unlisted assignments omitted: " + unlisted : "");
    prev.hidden = next.hidden = matches.length <= size;
    prev.disabled = start === 0;
    next.disabled = start + size >= matches.length;
    query.hidden = track.hidden = people.length === 0;
    viewer.hidden = false;
    pendingStatus();
  }
  function waitingForRoster() {
    return document.activeElement === document.body ||
      (follow?.contains(document.activeElement) && !follow.querySelector("input").value);
  }
  function focusViewer() {
    const target = viewer.hidden ? fallback : viewer;
    target?.focus({preventScroll:true});
    target?.scrollIntoView({block:"start"});
  }
  function showFallback() {
    if (!fallback) return;
    const profile = profiles.get(selectedLogin()?.toLowerCase());
    const published = fallback.querySelector("[data-published-work]");
    published.href = profile ? profile + "#leases-h" : "#work";
    published.textContent = profile ? "See published assignments on profile ↗" : "Published assignments ↓";
    fallback.hidden = false;
    pendingStatus();
  }
  function followParticipant() {
    if (!rosterTarget()) return;
    if (viewer.hidden) {
      if (fallback && !fallback.hidden) {
        showFallback();
        focusViewer();
      }
      return;
    }
    query.value = track.value = "";
    start = 0;
    render();
    focusViewer();
  }
  if (viewer) {
    if (follow) {
      // The public handle stays in the fragment. All visitors use the same board request.
      const handle = follow.querySelector("input");
      follow.onsubmit = event => {
        event.preventDefault();
        const value = handle.value.replace(/^@/,"");
        if (!/^[a-zA-Z0-9-]{1,39}$/.test(value)) return;
        const hash = "#participant=" + value;
        if (hash === location.hash) followParticipant();
        else location.hash = hash;
        handle.value = "";
      };
      follow.hidden = false;
      document.querySelector("[data-follow-static]").hidden = true;
    }
    function clearSelection() {
      if (selectedLogin() || selectedTask()) history.replaceState(history.state, "", location.pathname + location.search + "#participants");
    }
    // A same-page link can leave the roster outside a full-screen map.
    // A repeat visit to the same fragment does not fire hashchange either.
    document.addEventListener("click", async event => {
      const link = event.target.closest("[data-current-task] a, [data-map-activity] a, #activity-map [data-names] a, #activity-map [data-roster]");
      if (!link || event.button || event.ctrlKey || event.shiftKey || event.altKey || event.metaKey ||
        link.pathname !== location.pathname || link.search !== location.search) return;
      if (document.fullscreenElement) {
        event.preventDefault();
        try { await document.exitFullscreen(); } catch { return; }
        if (link.hash !== location.hash) {
          location.hash = link.hash;
          return;
        }
      }
      if (link.hash === location.hash) {
        event.preventDefault();
        followParticipant();
      }
    });
    pendingStatus();
    window.addEventListener("hashchange", () => {
      pendingStatus();
      if (fallback && !fallback.hidden) showFallback();
      if (selection && !viewer.hidden && !rosterTarget() && !selection.hidden) render();
      followParticipant();
    });
    selection?.querySelector("button").addEventListener("click", () => {
      clearSelection();
      followParticipant();
    });
    for (const field of [query,track]) field.addEventListener("input", () => {
      clearSelection();
      start = 0;
      render();
    });
    for (const [button,delta] of [[prev,-size],[next,size]]) button.addEventListener("click", () => {
      start += delta;
      render();
      grid.querySelector("a")?.focus();
    });
  }
  function reading() {
    return [crew, arrivals, grid, work].some(el => el?.contains(document.activeElement)) || grid?.querySelector("details[open]");
  }
  async function check() {
    if (checking || paused || document.hidden) return;
    if (reading()) {
      if (previous && Date.now() - previous > 120000) {
        if (headline) headline.textContent = "Updates on hold ↗";
        labelLastCheck();
        if (live && !live.hidden) live.querySelector("[data-crew-label]").textContent = "Last check · " + new Date(previous).toISOString().slice(11,19) + " UTC";
        if (!arrivals?.contains(document.activeElement)) arrivals.hidden = true;
      }
      watchStatus("Refresh on hold while reading");
      stamp.textContent = "Refresh on hold while reading · " + (previous ? "Last check " + new Date(previous).toISOString().slice(11,19) + " UTC · " : "") + snapshot;
      return;
    }
    checking = true;
    if (retry) retry.disabled = true;
    try {
      const board = await readBoard(previous,AbortSignal.timeout(8000));
      const at = board.at;
      const users = new Map(), rows = [];
      let active = 0, hidden = 0;
      for (const t of board.tasks) {
        active += t.active;
        hidden += t.active - t.holders.length;
        const task = catalogue.get(t.id) || {id:t.id,title:t.id,track:""};
        for (const login of t.holders) {
          const key = login.toLowerCase();
          if (!users.has(key)) users.set(key,{login,tasks:[]});
          if (viewer) users.get(key).tasks.push(task);
          if (!work || rows.length >= 50) continue;
          const row = document.createElement("div");
          row.className = "fleet-line";
          row.append(login, assignment(task));
          rows.push(row);
        }
      }
      if (paused || document.hidden || reading()) return;
      updateRoster(users,at);
      const accountCount = hidden && !users.size ? "No public names" :
        (hidden ? "At least " : "") + users.size + " active account" + (users.size === 1 ? "" : "s");
      count.textContent = accountCount + " · " + active + " lease" + (active === 1 ? "" : "s");
      if (headline) headline.textContent = (hidden
        ? active + " active lease" + (active === 1 ? "" : "s")
        : users.size + " active account" + (users.size === 1 ? "" : "s")) + " ↗";
      previous = at;
      unlisted = hidden;
      watchStatus("Watching public assignments · Checks every minute while visible");
      document.dispatchEvent(new CustomEvent("fleet-board", {detail:board}));
      if (viewer) {
        people = [...users.values()].sort((a,b) => a.login.localeCompare(b.login));
        const initial = viewer.hidden;
        const returning = fallback?.contains(document.activeElement);
        if (fallback) fallback.hidden = true;
        render();
        if (returning || (initial && waitingForRoster() && rosterTarget())) focusViewer();
      }
      work?.replaceChildren(...(rows.length ? rows : [active ? "No named assignments." : "No active assignments."]));
      stamp.textContent = "Board checked " + new Date(at).toISOString().slice(11,19) + " UTC · " + snapshot;
    } catch {
      document.dispatchEvent(new CustomEvent("fleet-unavailable"));
      watchStatus("Board unavailable · Showing the last result");
      resetRoster();
      if (viewer?.hidden && fallback && !paused && !document.hidden) {
        const first = fallback.hidden;
        showFallback();
        if (first && waitingForRoster() && rosterTarget()) focusViewer();
      }
      stamp.textContent = "Refresh unavailable · " + (previous ? "Last check " + new Date(previous).toISOString().slice(11,19) + " UTC · " : "") + snapshot;
    } finally {
      checking = false;
      if (retry) retry.disabled = paused;
    }
  }
  retry?.addEventListener("click", check);
  pause.hidden = false;
  pause.addEventListener("click", () => {
    paused = !paused;
    pendingStatus();
    if (retry) retry.disabled = paused || checking;
    watchStatus(paused ? "Updates paused" : "Checking the board…");
    pause.textContent = paused ? "Resume updates" : "Pause updates";
    document.dispatchEvent(new CustomEvent("fleet-pause", {detail:paused}));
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
