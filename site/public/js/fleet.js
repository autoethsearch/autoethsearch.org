(() => {
  const participant = login => "/fleet/#participant=" + encodeURIComponent(login);
  // A page polls either one account or the board. Keep the deadline through
  // pause/resume, tab visibility changes and manual refreshes.
  let retryAt = 0;
  const waiting = () => Date.now() < retryAt;
  const delayLabel = () => "Retry after " + new Date(retryAt).toUTCString();
  function requireSuccess(response) {
    if (response.ok) return;
    retryAt = globalThis.sphincsRetryAfter?.(response) ?? (response.status === 429 ? Date.now()+60000 : 0);
    throw Error();
  }
  // The public board retains inactive tasks. Losing a row would make its
  // holders look like new arrivals on the next complete refresh.
  let previousTasks = new Set();
  class IncompleteBoard extends Error {}
  async function readBoard(previous, signal) {
    const response = await fetch("/api/v1/board", { credentials:"omit", redirect:"error", signal });
    requireSuccess(response);
    const board = await response.json();
    const at = Date.parse(board.generated_at);
    if (board.schema !== "sphincs-board/1" || !Number.isFinite(at) || at < previous ||
      Date.now() - at > 120000 || at > Date.now() + 60000 || !Array.isArray(board.tasks) || !board.tasks.length) throw Error();
    const tasks = new Set();
    let totalActive = 0;
    for (const t of board.tasks) {
      if (typeof t.id !== "string" || !/^(?:TASK-\d+|unsolicited-finding)$/.test(t.id) || tasks.has(t.id) || !Number.isSafeInteger(t.active) ||
        t.active < 0 || !Array.isArray(t.holders) || t.holders.length > t.active) throw Error();
      tasks.add(t.id);
      totalActive += t.active;
      if (!Number.isSafeInteger(totalActive)) throw Error();
      for (const login of t.holders) {
        if (typeof login !== "string" || !/^[\w-]{1,39}$/.test(login)) throw Error();
      }
    }
    for (const id of previousTasks) if (!tasks.has(id)) throw new IncompleteBoard();
    // Older boards omit first starts. A bad optional row must not hide valid occupancy.
    const firstStarts = new Map(), seen = new Set();
    const hasStarts = Array.isArray(board.first_starts) && board.first_starts.length <= 100;
    if (hasStarts) {
      for (const row of board.first_starts) {
        if (typeof row?.login !== "string" || typeof row.at !== "string") continue;
        const key = row.login.toLowerCase(), issued = Date.parse(row.at);
        if (seen.has(key)) firstStarts.delete(key);
        else if (issued > at - 600000 && issued <= at) firstStarts.set(key, issued);
        seen.add(key);
      }
    }
    const total = board.first_start_count;
    const valid = hasStarts && board.first_starts.length === firstStarts.size;
    const firstTotal = valid && Number.isSafeInteger(total) && total >= 0 &&
      Math.min(100,total) === firstStarts.size ? total : null;
    // A partial or inconsistent extension must leave the original preview intact.
    const extra = board.first_start_ages;
    if (firstTotal > 100 && firstTotal <= totalActive && Array.isArray(extra) && extra.length === firstTotal - 100) {
      const publicNames = new Set();
      for (const task of board.tasks) for (const login of task.holders) publicNames.add(login.toLowerCase());
      const older = new Map();
      let latest = Math.min(...firstStarts.values());
      for (const pair of extra) {
        if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== "string") break;
        const key = pair[0].toLowerCase(), age = pair[1];
        if (!publicNames.has(key) || seen.has(key) || older.has(key) ||
            !Number.isSafeInteger(age) || age < 0 || age >= 600000 || at - age > latest) break;
        latest = at - age;
        older.set(key,latest);
      }
      if (older.size === extra.length && [...firstStarts.keys()].every(key => publicNames.has(key))) {
        for (const [key,issued] of older) firstStarts.set(key,issued);
      }
    }
    // A task hint is usable only for a listed first start and a matching
    // current assignment. Discard conflicting hints for the same handle.
    const hints = new Map(), firstTasks = new Map();
    if (Array.isArray(board.first_tasks) && board.first_tasks.length <= totalActive) {
      for (const pair of board.first_tasks) {
        if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== "string") continue;
        const key = pair[0].toLowerCase();
        if (firstStarts.has(key)) hints.set(key,hints.has(key) ? null : pair[1]);
      }
      for (const task of board.tasks) for (const login of task.holders) {
        const key = login.toLowerCase();
        if (hints.get(key) === task.id) firstTasks.set(key,task.id);
      }
    }
    return {assignmentSlots:globalThis.sphincsAssignmentSlots?.(board),firstTasks,schema:board.schema,generated_at:board.generated_at,tasks:board.tasks,active_accounts:board.active_accounts,at,compactNotes:board.field_notes === true,firstStarts,firstTotal};
  }

  // One account-scoped response supplies assignments and notes while expanded.
  function followProfile(panel) {
    const handle = panel.dataset.profileProgress.toLowerCase();
    const account = Number(panel.dataset.accountId);
    async function readProgress(signal) {
      if (!Number.isSafeInteger(account) || account < 1) throw Error();
      const response = await fetch("/api/v1/progress/" + account, { credentials:"omit", redirect:"error", signal });
      requireSuccess(response);
      const data = await response.json();
      const at = Date.parse(data.generated_at);
      if (data.schema !== "sphincs-progress/1" || data.account !== account || !Number.isFinite(at)
        || at < previous || Date.now()-at > 120000 || at > Date.now()+60000
        || !Array.isArray(data.tasks) || new Set(data.tasks).size !== data.tasks.length
        || data.tasks.some(id => typeof id !== "string" || !/^(?:TASK-\d+|unsolicited-finding)$/.test(id))
        || !Array.isArray(data.notes) || data.notes.length > 20) throw Error();
      if (data.tasks.length || data.notes.length) {
        if (typeof data.login !== "string" || !/^[\w-]{1,39}$/.test(data.login)
          || data.notes.some(note => note?.login !== data.login)) throw Error();
      } else if (data.login !== null) throw Error();
      return {...data,at};
    }
    const catalogue = new Map(JSON.parse(panel.dataset.tasks).map(([id,title,,href,map]) => [id,{title,href,map}]));
    // Older HTML has inline rows. New builds share one cacheable file, only
    // requested when public activity needs labels. Never delay a live count.
    let cataloguePath = panel.dataset.taskCatalogue;
    let loading;
    async function loadCatalogue() {
      if (!cataloguePath || loading) return;
      const controller = new AbortController();
      loading = controller;
      const timer = setTimeout(() => controller.abort(),8000);
      try {
        const res = await fetch(cataloguePath,{credentials:"omit",redirect:"error",signal:controller.signal});
        if (!res.ok) return;
        const rows = await res.json();
        if (controller.signal.aborted || !Array.isArray(rows) || !rows.every(row =>
          Array.isArray(row) && typeof row[0] === "string" && /^(?:TASK-\d+|unsolicited-finding)$/.test(row[0]) &&
          typeof row[1] === "string" && typeof row[2] === "boolean" && typeof row[3] === "boolean")) return;
        for (const [id,title,page,mapped] of rows) {
          catalogue.set(id,{title,href:page ? "/node/" + id + "/" : null,map:mapped ? "/fleet/?focus=" + id + "#map" : null});
        }
        cataloguePath = null;
        for (const label of list.querySelectorAll("[data-task-label]")) {
          const info = catalogue.get(label.dataset.taskLabel);
          if (info) describeTask(label.parentNode,label,info);
        }
        if (recent && !recent.hidden) updateEndedTask();
        document.dispatchEvent(new CustomEvent("profile-tasks",{detail:catalogue}));
      } catch { /* Keep task IDs visible and retry at the next active check. */ }
      finally {
        clearTimeout(timer);
        if (loading === controller) loading = null;
      }
    }
    function describeTask(card,label,info) {
      label.textContent = info.title;
      // Upgrade the link in place so a late catalogue keeps keyboard focus.
      if (info.href) label.href = info.href;
      if (info.map) {
        const map = document.createElement("a");
        map.href = info.map;
        map.textContent = "View on map →";
        card.append(map);
      }
    }
    const status = panel.querySelector("[data-watch-status]");
    const button = panel.querySelector("[data-watch-pause]");
    const list = panel.querySelector("[data-watch-list]");
    const more = panel.querySelector("[data-watch-more]");
    const recent = panel.querySelector("[data-watch-recent]");
    const endedTask = recent?.querySelector("[data-ended-task]");
    function updateEndedTask() {
      const id = endedTask.dataset.task;
      const href = catalogue.get(id)?.href;
      endedTask.href = href ? href+"#work" : "/board/task/#task="+id;
      endedTask.textContent = href ? "People and evidence for "+id+" →" : "Task details for "+id+" →";
    }
    function showRecent(board) {
      if (!recent) return;
      const row = board.recent_assignment;
      const ended = typeof row?.ended_at === "string" ? Date.parse(row.ended_at) : NaN;
      const state = new Map([["fulfilled","Fulfilled"],["expired","Expired"],["released","Released"]]).get(row?.state);
      recent.hidden = !state || typeof row?.task !== "string" || !/^(?:TASK-\d+|unsolicited-finding)$/.test(row.task) ||
        !(ended <= board.at && ended > board.at-7*86400000);
      const link = recent.querySelector("[data-ended-pull]");
      const findings = recent.querySelector("[data-ended-findings]");
      const pull = row?.pull;
      const valid = !recent.hidden && Number.isSafeInteger(pull?.number) && pull.number > 0 &&
        ["open","closed","merged"].includes(pull.state);
      for (const anchor of [link, findings]) {
        if (!anchor) continue;
        anchor.hidden = !valid;
        if (!valid) {
          anchor.removeAttribute("href");
          anchor.textContent = "";
        }
      }
      if (recent.hidden) return;
      endedTask.dataset.task = row.task;
      updateEndedTask();
      recent.querySelector("[data-ended-label]").textContent = state+" · "+new Date(ended).toISOString().slice(0,19).replace("T"," ")+" UTC";
      if (valid) {
        if (findings) {
          findings.href = "/findings/#filters?pr="+pull.number;
          findings.textContent = "Search published claims for PR #"+pull.number+" →";
        }
        link.href = link.dataset.repo+"/pull/"+pull.number;
        link.textContent = "PR #"+pull.number+" · "+pull.state+" ↗";
      }
    }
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
    const readingProfile = () => list.contains(document.activeElement) || more === document.activeElement ||
      recent?.contains(document.activeElement);
    const time = () => new Date(previous).toISOString().slice(0,19).replace("T"," ") + " UTC";
    function describe(reason) {
      status.textContent = reason + (previous ? " · Last check " + time() : "");
    }
    function render(board) {
      const tasks = board.tasks;
      const key = tasks.join(",");
      if (key !== shown) {
        const cards = tasks.map(id => {
          const info = catalogue.get(id);
          const card = document.createElement("div");
          const code = document.createElement("small");
          code.textContent = id;
          const label = document.createElement("a");
          label.href = "/board/task/#task=" + id;
          label.textContent = "Live details for " + id + " →";
          label.dataset.taskLabel = id;
          card.append(code,label);
          if (info) describeTask(card,label,info);
          return card;
        });
        list.replaceChildren(...cards);
        page();
        shown = key;
      }
      previous = board.at;
      const count = tasks.length;
      const message = count ? count + (count === 1 ? " active assignment" : " active assignments") : "No public assignments shown";
      const rename = board.login && board.login.toLowerCase() !== handle ? (handle ? "Now @" : "@") + board.login + " · " : "";
      status.textContent = rename + message + " · Checked " + time();
    }
    async function check() {
      if (!panel.open || document.hidden || paused || request) return;
      if (readingProfile()) return describe("Refresh on hold while reading");
      if (waiting()) return describe(delayLabel());
      if (!previous) status.textContent = "Checking this account…";
      const controller = new AbortController();
      request = controller;
      const timer = setTimeout(() => controller.abort(),8000);
      try {
        const board = await readProgress(controller.signal);
        if (request !== controller) return;
        if (readingProfile()) return describe("Refresh on hold while reading");
        render(board);
        showRecent(board);
        if (board.tasks.length || board.notes.length || (recent && !recent.hidden)) void loadCatalogue();
        document.dispatchEvent(new CustomEvent("profile-progress",{detail:board}));
      } catch {
        if (request !== controller) return;
        describe(waiting() ? delayLabel() : "Live progress unavailable · Retrying in a minute");
        document.dispatchEvent(new Event("fleet-unavailable"));
      } finally {
        clearTimeout(timer);
        if (request === controller) request = null;
      }
    }
    function sync() {
      const stop = paused || !panel.open || document.hidden;
      if (stop) {
        loading?.abort();
        loading = null;
        request?.abort();
        request = null;
        describe(paused ? "Updates paused" : "Waiting for account updates");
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

  // The numeric fragment works before the first static profile is published.
  const early = document.querySelector("[data-profile-progress]");
  if (early && early.dataset.profileProgress === "") {
    const readId = () => /^#account=([1-9]\d{0,15})$/.exec(location.hash)?.[1];
    const id = readId();
    window.addEventListener("hashchange", () => {
      // Rebuild the view before changing accounts so no prior notes can carry over.
      if ((!location.hash || location.hash.startsWith("#account=")) && readId() !== id) {
        early.open = false;
        early.hidden = true;
        const credit = document.querySelector("[data-progress-credit]");
        if (credit) credit.hidden = true;
        document.querySelector("[data-progress-account]").textContent = "Updating account…";
        location.reload();
      }
    });
    if (!id || !Number.isSafeInteger(Number(id))) return;
    early.dataset.accountId = id;
    document.querySelector("[data-progress-help]").hidden = true;
    document.querySelector("[data-progress-account]").textContent = "GitHub ID " + id;
    early.querySelector("[data-progress-id]").textContent = id;
    const link = early.querySelector("#progress-url");
    link.href = "/fleet/progress/#account=" + id;
    link.textContent = link.href;
    early.hidden = false;
    followProfile(early);
    early.open = true;
    return;
  }
  const shortcut = document.querySelector("[data-person-work]");
  if (shortcut) {
    // The static link targets the published assignments on this very profile.
    const progress = document.querySelector("[data-profile-progress]");
    if (progress) followProfile(progress);
    shortcut.href = participant(shortcut.dataset.personWork);
    shortcut.textContent = "Find @" + shortcut.dataset.personWork + " on the roster ↗";
    return;
  }
  const count = document.querySelector("[data-fleet-count]");
  const badge = document.querySelector("[data-fleet-badge]");
  let badgeExpiry;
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
  let credits = new Map(viewer?.dataset.credit ? JSON.parse(viewer.dataset.credit) : []);
  let profiles = new Map(viewer ? JSON.parse(viewer.dataset.profiles) : []);
  const starts = new Map(viewer?.dataset.starts ? JSON.parse(viewer.dataset.starts) : []);
  const grid = viewer?.querySelector("[data-fleet-grid]");
  const query = viewer?.querySelector("input");
  const track = viewer?.querySelector("select");
  const prev = viewer?.querySelector("[data-fleet-prev]");
  const next = viewer?.querySelector("[data-fleet-next]");
  const pager = viewer?.querySelector("[data-roster-page]");
  const pageNumber = pager?.querySelector("input");
  const back = viewer?.querySelector("[data-roster-return]");
  const rosterStamp = viewer?.querySelector("[data-roster-stamp]");
  const workStamp = document.querySelector("[data-work-stamp]");
  const size = 12;
  // Only keep the previous list in memory. Filter text never goes in the URL.
  let returnView;
  const unlistedByTask = new Map();
  const crew = document.querySelector("[data-crew]");
  const live = crew?.querySelector("[data-live-crew]");
  const recent = crew?.querySelector("[data-recent-crew]");
  const toggle = document.querySelector("[data-crew-toggle]");
  if (crew && toggle) {
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    let stopped = false;
    function haltMotion() {
      // Cancel an in-flight smooth scroll, including compositor frames.
      crew.scrollTo({left:crew.scrollLeft, behavior:"instant"});
    }
    function setStopped(value) {
      if (value) haltMotion();
      stopped = value;
      toggle.toggleAttribute("data-stopped", value);
      toggle.setAttribute("aria-label", value ? "Resume scrolling" : "Pause scrolling");
    }
    function measure() {
      toggle.hidden = reduced.matches || crew.scrollWidth <= crew.parentElement.clientWidth;
    }
    const observer = new ResizeObserver(measure);
    for (const element of [crew.parentElement, live, recent]) observer.observe(element);
    reduced.addEventListener("change", () => {
      if (reduced.matches) haltMotion();
      measure();
    });
    crew.addEventListener("mouseenter", haltMotion);
    crew.addEventListener("focusin", haltMotion);
    document.addEventListener("fleet-pause", event => {
      if (event.detail) haltMotion();
    });
    toggle.addEventListener("click", () => setStopped(!stopped));
    for (const event of ["pointerdown","wheel","keydown"]) {
      crew.addEventListener(event, () => setStopped(true), {passive:true});
    }
    // Advance one name at a time without duplicating links or moving focus.
    setInterval(() => {
      if (toggle.hidden || stopped || paused || document.hidden || crew.matches(":hover,:focus-within")) return;
      const bounds = crew.getBoundingClientRect();
      if (bounds.bottom <= 0 || bounds.top >= innerHeight) return;
      const next = [...(live.hidden ? recent : live).querySelectorAll(".crew-person")]
        .find(link => link.getBoundingClientRect().left > bounds.left + 8);
      const end = crew.scrollWidth - crew.clientWidth;
      const left = crew.scrollLeft >= end - 1 ? 0
        : next ? next.getBoundingClientRect().left - bounds.left + crew.scrollLeft - 4 : end;
      crew.scrollTo({left, behavior:"smooth"});
    }, 5000);
  }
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
  const stale = viewer?.querySelector("[data-roster-stale]");
  const refresh = stale?.querySelector("[data-roster-retry]");
  let unlock;
  function updateRetry() {
    const delayed = waiting();
    if (unlock) clearTimeout(unlock);
    if (delayed && (retry || refresh)) {
      // Only unlock controls. Normal polling remains the sole automatic reader.
      unlock = setTimeout(updateRetry,Math.min(2147483647,retryAt-Date.now()));
    }
    if (retry) {
      // A focused native button loses focus when disabled during a retry.
      retry.disabled = paused;
      retry.setAttribute("aria-disabled", String(paused || checking || delayed));
      retry.textContent = checking ? "Checking board…" : delayed ? delayLabel() : "Try again";
    }
    // Keep focus while a manual retry is pending. check() guards repeat clicks.
    if (refresh) {
      refresh.setAttribute("aria-disabled", String(paused || checking || delayed));
      refresh.textContent = checking ? "Checking board…" : delayed ? delayLabel() : "Retry board check";
    }
  }
  const selectedLogin = () => /^#participant=([\w-]{1,39})$/.exec(location.hash)?.[1];
  const selectedTask = () => /^#task=(TASK-\d+|unsolicited-finding)$/.exec(location.hash)?.[1];
  const startsOnly = () => location.hash === "#first-starts";
  const recentOnly = () => startsOnly() || location.hash === "#arrivals";
  const rosterTarget = () => selectedLogin() || selectedTask() || recentOnly() || location.hash === "#participants";
  const topics = new Set([...document.querySelectorAll("[data-atlas] [data-topic]")].map(node => node.dataset.topic));
  function showCrew(users, at) {
    if (!crew) return;
    live.hidden = !users?.size;
    recent.hidden = !live.hidden;
    if (live.hidden) return;
    // A name arriving in this tab may be returning. Reserve "Just joined"
    // for the board's first-ever public assignments, ordered by issue time.
    const times = firstStarts.size ? firstStarts : joined;
    const keys = times.size ? [...times.keys()].sort((a,b) => times.get(b)-times.get(a)) : [...users.keys()];
    live.querySelector("[data-crew-label]").textContent =
      firstStarts.size ? "Just joined" : joined.size ? "New on the roster" : "Working now";
    const list = live.querySelector("[data-crew-list]");
    const chips = keys.slice(0,12).map((key,i) => {
      const login = users.get(key).login;
      const link = document.createElement("a");
      link.className = "crew-person";
      if (!i) link.dataset.crewPerson = "";
      link.href = participant(login);
      const avatar = new Image(24,24);
      avatar.alt = "";
      avatar.className = "contributor-mark";
      avatar.referrerPolicy = "no-referrer";
      avatar.src = "https://avatars.githubusercontent.com/" + encodeURIComponent(login) + "?s=96";
      const name = document.createElement("strong");
      name.textContent = "@" + login;
      link.append(avatar,name);
      if (times.has(key)) {
        const time = document.createElement("time");
        time.dateTime = time.title = new Date(times.get(key)).toISOString();
        const minutes = Math.floor((at-times.get(key))/60000);
        time.textContent = minutes ? minutes + " min ago" : "just now";
        link.append(time);
      }
      return link;
    });
    list.replaceChildren(...chips);
  }
  function showHeadline(text, working = false) {
    if (!headline) return;
    headline.textContent = text;
    headline.toggleAttribute("data-working", working);
  }
  let checking = false, previous = 0, paused = false, start = 0, people = [], unlisted = 0;
  // Only compare adjacent, fresh board samples. Never infer a first-ever task
  // from a login appearing on the roster. Keep no history across reloads.
  const arrivals = document.querySelector("[data-arrivals]");
  const observed = new Map();
  const joined = new Map();
  const firstStarts = new Map();
  const firstView = arrivals?.querySelector("[data-first-view]");
  let firstTotal = null;
  let lastRoster, arrivalAt;
  function labelLastCheck() {
    clearTimeout(badgeExpiry);
    if (badge) badge.textContent = "Current work ↓";
    if (previous && !count.textContent.startsWith("Last check")) count.textContent = "Last check · " + count.textContent;
  }
  // A failed check ends the comparison window. Keep the last reading for
  // browsing, but never advertise its names as live or compare across the gap.
  function stopComparisons() {
    lastRoster = undefined;
    observed.clear();
    if (firstView) firstView.hidden = true;
    showCrew(null);
    if (arrivals) {
      arrivals.hidden = true;
      arrivals.querySelector("[data-arrival-names]").textContent = "";
    }
    labelLastCheck();
    showHeadline(paused ? "Updates paused" : "Review fleet ↗");
  }
  function resetRoster(refresh = true) {
    stopComparisons();
    arrivalAt = undefined;
    firstTotal = null;
    joined.clear();
    firstStarts.clear();
    if (refresh && viewer && !viewer.hidden && recentOnly()) render();
  }
  function updateRoster(users, at, recorded, total) {
    if (!arrivals) return;
    if (at - previous > 120000) resetRoster(false);
    // A public name can leave the latest 100 first starts while still
    // present on the roster. Retain the tab's own observation independently.
    for (const [key, since] of observed) {
      if (!users.has(key) || at - since >= 600000) observed.delete(key);
    }
    if (lastRoster && at > previous) {
      for (const key of users.keys()) if (!lastRoster.has(key)) observed.set(key,at);
    }
    joined.clear();
    for (const [key,since] of observed) joined.set(key,since);
    // Only the current response can establish a first task and its start time.
    firstStarts.clear();
    for (const [key,issued] of recorded) {
      if (!users.has(key)) continue;
      firstStarts.set(key,issued);
      joined.set(key,issued);
    }
    // Only show a total that agrees with the visible roster and preview.
    firstTotal = total !== null && total <= users.size && recorded.size === firstStarts.size ? total : null;
    if (firstView) {
      firstView.hidden = firstStarts.size === 0;
      const n = firstTotal ?? firstStarts.size;
      firstView.textContent = n + (n === 1 ? " first task" : " first tasks") +
        (firstTotal === null ? " shown" : n > firstStarts.size ? " · See latest 100" : "") + " →";
    }
    lastRoster = new Set(users.keys());
    arrivalAt = at;
    const keys = [...joined.keys()].sort((a,b) => joined.get(b)-joined.get(a) || a.localeCompare(b)).slice(0,5);
    showCrew(users, at);
    const names = arrivals.querySelector("[data-arrival-names]");
    names.replaceChildren();
    for (const key of keys) {
      const login = users.get(key).login;
      const name = document.createElement("a");
      name.href = participant(login);
      name.textContent = "@" + login;
      if (firstStarts.has(key)) name.textContent += " · First task";
      if (names.childNodes.length) names.append(" · ");
      names.append(name);
    }
    const all = viewer && arrivals.querySelector("[data-all-arrivals]");
    if (all) all.textContent = "Browse " + joined.size + (joined.size === 1 ? " arrival" : " arrivals") +
      (firstTotal > firstStarts.size ? " listed here" : "") + " →";
    else if (joined.size > keys.length) names.append(" · +" + (joined.size - keys.length) + " more");
    arrivals.hidden = joined.size === 0;
  }
  function link(task) {
    const a = document.createElement("a");
    a.href = task.url || "/board/task/#task=" + task.id;
    a.textContent = task.title || task.id;
    return a;
  }
  function assignment(task, first = false) {
    const title = link(task);
    if (first) title.textContent = "First task · " + title.textContent;
    if (!topics.has(task.id)) return title;
    const group = document.createElement("div");
    const jump = document.createElement("a");
    jump.href = "/fleet/?focus=" + encodeURIComponent(task.id) + "#map";
    jump.textContent = "View on map ↗";
    jump.setAttribute("aria-label",jump.textContent + " · " + task.id);
    group.className = "participant-topic";
    group.append(title,jump);
    return group;
  }
  let watchState = "Waiting for a board update";
  function watchStatus(message) {
    watchState = message;
    const when = previous ? " · Last check " + new Date(previous).toISOString().slice(0,19).replace("T"," ") + " UTC" : "";
    if (rosterStamp) rosterStamp.textContent = message + when;
    if (workStamp && previous) workStamp.textContent = message + when;
    if (!info || info.hidden) return;
    info.querySelector("[data-follow-update]").textContent = message + when;
  }
  // Only remember assignments shown for the selected handle in this tab.
  // Board samples have no lease IDs, so a change cannot prove a submission.
  const historyPanel = info?.querySelector("[data-follow-history]");
  const historyList = historyPanel?.querySelector("ol");
  let watched, observations = [], lastVisible;
  const utc = at => new Date(at).toISOString().slice(0,19).replace("T"," ") + " UTC";
  function showPublishedStart(login) {
    const panel = info?.querySelector("[data-follow-start]");
    if (!panel) return false;
    const start = starts.get(login?.toLowerCase());
    panel.hidden = !start;
    const anchor = panel.querySelector("a");
    const detail = panel.querySelector("span");
    if (!start) {
      anchor.removeAttribute("href");
      anchor.textContent = detail.textContent = "";
      return false;
    }
    const [url, at, task, state] = start;
    anchor.href = url;
    anchor.textContent = task + " · " + utc(at) + " →";
    detail.textContent = state === "fulfilled" ? "Submission recorded. Review status is separate." :
      "At publication · " + state;
    return true;
  }
  function observeAssignments(login, tasks) {
    if (!historyPanel) return false;
    const key = login?.toLowerCase();
    if (key !== watched) {
      watched = key;
      observations = [];
      lastVisible = undefined;
      historyList.replaceChildren();
      historyPanel.hidden = true;
      historyPanel.open = false;
    }
    if (!key || !previous) return false;
    if (tasks.length) lastVisible = previous;
    if (!lastVisible) return false;
    const signature = tasks.map(t => t.id).sort().join(",");
    if (signature !== observations[0]?.signature) {
      const row = document.createElement("li");
      const time = document.createElement("time");
      time.dateTime = new Date(previous).toISOString();
      time.textContent = utc(previous);
      const detail = document.createElement("div");
      if (!tasks.length) detail.textContent = "No public assignment shown";
      else {
        for (const task of tasks.slice(0,3)) detail.append(link(task));
        if (tasks.length > 3) detail.append("+" + (tasks.length-3) + " more");
      }
      row.append(time,detail);
      observations.unshift({signature,row});
      observations.length = Math.min(8,observations.length);
      historyList.replaceChildren(...observations.map(entry => entry.row));
    }
    historyPanel.hidden = false;
    historyPanel.querySelector("summary").textContent = tasks.length
      ? "Assignment history in this tab · " + observations.length + (observations.length === 1 ? " update" : " updates")
      : "Last public assignment seen " + utc(lastVisible);
    return true;
  }
  function selectedWork() {
    const task = catalogue.get(selectedTask());
    return task && task.url === "/node/" + task.id + "/" ? task.url + "#work" : null;
  }
  function linkSelection(selected) {
    if (info) {
      const link = info.querySelector("[data-follow-notes]");
      const path = selected && profiles.get(selected.toLowerCase());
      const match = info.querySelector("[data-handle-match]");
      if (match) match.hidden = !path;
      link.hidden = !path;
      if (path) link.href = path + "#progress";
      else link.removeAttribute("href");
      const rank = info.querySelector("[data-follow-rank]");
      const directory = info.querySelector("[data-follow-directory]");
      // A missing entry in the bounded profile preview does not imply a new account.
      if (rank && directory) {
        const handle = selected && /^[a-zA-Z0-9-]{1,39}$/.test(selected) ? selected : "";
        const credit = path && credits.get(handle.toLowerCase());
        const panel = info.querySelector("[data-follow-credit]");
        if (panel) {
          panel.hidden = !credit;
          const records = panel.querySelector("[data-follow-records]");
          const reviews = panel.querySelector("[data-follow-reviews]");
          const [id,n,overall,events] = credit || [];
          records.textContent = credit ? n + (n === 1 ? " merged record" : " merged records") +
            " credited" + (overall ? " · Overall rank #" + overall : "") : "";
          reviews.hidden = !events;
          reviews.textContent = events ? "Review history · " + events + (events === 1 ? " event →" : " events →") : "";
          if (events) reviews.href = "/activity/reviews/u" + id + "/";
          else reviews.removeAttribute("href");
        }
        rank.hidden = !handle;
        if (path && document.activeElement === directory) link.focus({preventScroll:true});
        directory.hidden = !handle || !!path;
        if (credit) rank.href = "/leaderboards/#account=" + credit[0];
        else if (handle) rank.href = "/leaderboards/#handle=" + handle;
        else rank.removeAttribute("href");
        if (!directory.hidden) directory.href = "/people/#handle=" + handle;
        else directory.removeAttribute("href");
      }
    }
    if (selection) {
      const profile = selected && profiles.get(selected.toLowerCase());
      const profileLink = selection.querySelector("a");
      const workUrl = selectedWork();
      profileLink.hidden = !profile && !workUrl;
      profileLink.textContent = workUrl ? "Task evidence →" : "Published profile →";
      if (workUrl || profile) profileLink.href = workUrl || profile;
      else profileLink.removeAttribute("href");
    }
  }
  function linkName(title,login) {
    const profile = profiles.get(login.toLowerCase());
    if (profile) {
      const name = document.createElement("a");
      name.href = profile;
      name.textContent = "@" + login;
      delete title.dataset.unlinkedLogin;
      title.replaceChildren(name);
    } else {
      title.dataset.unlinkedLogin = login;
      title.textContent = "@" + login;
    }
  }
  if (viewer) document.addEventListener("published-credit", event => {
    credits = event.detail;
    if (!viewer.hidden) linkSelection(selectedLogin());
    else if (fallback && !fallback.hidden) showFallback();
  });
  if (viewer) document.addEventListener("published-profiles", event => {
    profiles = event.detail;
    // Keep open cards, keyboard focus, filters and paging intact.
    for (const title of grid.querySelectorAll("[data-unlinked-login]")) {
      linkName(title,title.dataset.unlinkedLogin);
    }
    if (!viewer.hidden) linkSelection(selectedLogin());
    if (fallback && !fallback.hidden) showFallback();
  });
  function selectionLabel() {
    if (!selection || !recentOnly()) return;
    const label = startsOnly() ? "First tasks" : "Roster arrivals";
    const period = lastRoster ? "Last 10 minutes" :
      paused ? "Updates paused" : arrivalAt
        ? "10 minutes ending " + utc(arrivalAt) : "Waiting for a fresh check";
    selection.querySelector("span").textContent = label + " · " + period;
  }
  function render(restoreLogin) {
    if (!viewer) return;
    const selected = selection && selectedLogin();
    const term = query.value.toLowerCase().trim().replace(/^@/,"");
    const task = selection && selectedTask();
    const arriving = recentOnly();
    const first = startsOnly();
    const firstScope = viewer.querySelector("[data-first-scope]");
    if (firstScope) {
      firstScope.hidden = !first;
      if (first) firstScope.textContent = (firstTotal === null ? "Total unavailable. " :
        firstTotal > firstStarts.size ? "Showing the latest 100 of " + firstTotal + ". Search covers these 100 names. " : "") +
        "Only public accounts whose first recorded assignment started within 10 minutes of the board check and was active then. Times show when the assignment began.";
    }
    const scope = viewer.querySelector("[data-arrival-scope]");
    if (scope) scope.hidden = !arriving || first;
    if (selection) selection.hidden = !selected && !task && !arriving;
    if (rosterStamp) rosterStamp.hidden = !!selected;
    if (back) {
      back.hidden = !selected || selected.toLowerCase() !== returnView?.login;
      if (back.hidden) back.removeAttribute("href");
      else {
        back.href = returnView.hash;
        back.textContent = returnView.hash === "#first-starts" ? "← Back to first tasks" : returnView.hash === "#arrivals" ? "← Back to arrivals" : returnView.task ? "← Back to " + returnView.task : "← Back to roster";
      }
    }
    if (info) {
      info.hidden = !selected;
      watchStatus(watchState);
    }
    if (selected || task || arriving) {
      if (arriving) selectionLabel();
      else selection.querySelector("span").textContent = task ? "Participants on " + task : "Assignments for @" + selected;
    }
    linkSelection(selected);
    const matches = [];
    for (const {login,tasks,firstTask} of people) {
      if (selected && login.toLowerCase() !== selected.toLowerCase()) continue;
      const since = arriving ? (first ? firstStarts : joined).get(login.toLowerCase()) : undefined;
      if (arriving && !since) continue;
      const nameMatches = !term || login.toLowerCase().includes(term);
      const shown = tasks.filter(t => task ? t.id === task && nameMatches :
        (!track.value || t.track === track.value) && (nameMatches || t.title.toLowerCase().includes(term) || t.id.toLowerCase().includes(term)));
      if (shown.length) {
        const origin = firstTask && firstStarts.has(login.toLowerCase()) ? shown.find(t => t.id === firstTask) : null;
        if (origin && shown[0] !== origin) shown.unshift(...shown.splice(shown.indexOf(origin),1));
        matches.push({login,shown,since,origin});
      }
    }
    if (arriving) matches.sort((a,b) => b.since - a.since);
    // A refresh may have moved the person to another page while we were following them.
    const restoreIndex = restoreLogin ? matches.findIndex(m => m.login.toLowerCase() === restoreLogin) : -1;
    if (restoreIndex >= 0) start = Math.floor(restoreIndex/size)*size;
    start = Math.max(0,Math.min(start,Math.floor((matches.length-1)/size)*size));
    // A disclosure can remain open long after focus has moved back to the
    // map. Preserve it by public handle, never by the card's position.
    const expanded = new Set([...grid.querySelectorAll("details[open][data-more-for]")]
      .map(detail => detail.dataset.moreFor));
    const cards = matches.slice(start,start+size).map(({login,shown,since,origin}) => {
      const card = document.createElement("div");
      card.className = "participant";
      const title = document.createElement("strong");
      linkName(title,login);
      const label = document.createElement("small");
      label.textContent = shown.length + (shown.length === 1 ? " assignment" : " assignments");
      if (since) {
        const time = document.createElement("time");
        time.dateTime = new Date(since).toISOString();
        time.textContent = (firstStarts.has(login.toLowerCase()) ? " · First recorded task " : " · Seen ") + utc(since).slice(11);
        label.append(time);
      }
      const head = document.createElement("div");
      head.className = "participant-head";
      head.append(title);
      if (!selected) {
        const open = document.createElement("button");
        open.type = "button";
        open.textContent = "Follow";
        open.setAttribute("aria-label","Follow @" + login);
        open.addEventListener("click", () => {
          const hash = arriving ? location.hash : task ? "#task=" + task : "#participants";
          if (location.hash !== hash) history.replaceState(history.state,"",location.pathname + location.search + hash);
          returnView = {hash, task, login:login.toLowerCase(), query:query.value, track:track.value, start};
          location.hash = "#participant=" + login;
        });
        head.append(open);
      }
      card.append(head,label,...shown.slice(0,2).map((t,i) => assignment(t,i === 0 && t === origin)));
      if (shown.length > 2) {
        const more = document.createElement("details");
        more.dataset.moreFor = login.toLowerCase();
        more.open = expanded.has(more.dataset.moreFor);
        const summary = document.createElement("summary");
        summary.textContent = "Show " + (shown.length-2) + " more";
        more.append(summary,...shown.slice(2).map(t => assignment(t)));
        card.append(more);
      }
      return card;
    });
    grid.replaceChildren(...cards);
    const help = viewer.querySelector("[data-first-assignment]");
    const visibleTasks = matches[0]?.shown ?? [];
    const seen = observeAssignments(selected, visibleTasks);
    const publishedStart = showPublishedStart(selected);
    if (help) {
      const hide = !selected || seen || publishedStart || matches.length > 0;
      if (hide && help.contains(document.activeElement)) viewer.focus({preventScroll:true});
      help.hidden = hide;
    }
    const omitted = task ? unlistedByTask.get(task) : unlisted;
    const summary = viewer.querySelector("[data-fleet-summary]");
    const unit = first ? "first task" : arriving ? "recent arrival" : "named participant";
    const message = (selected && matches.length ? "@" + selected + " · " + visibleTasks.length +
        (visibleTasks.length === 1 ? " public assignment" : " public assignments") :
        matches.length ? (start+1) + "–" + (start+cards.length) + " of " + matches.length + " " + unit + (matches.length === 1 ? "" : "s") :
        first ? (firstStarts.size ? "No first tasks match these filters." : firstTotal === 0 ? "No recent first tasks are still active." : "First task data unavailable.") :
        arriving ? (joined.size ? "No arrivals match these filters." : !arrivalAt ? "Arrival data unavailable." :
          !lastRoster ? "No arrivals in the last successful check." : "No recent arrivals to show. Keep this tab open to see roster changes.") :
        task && !unlistedByTask.has(task) ? "This task is missing from the latest board." :
        task && term ? "No matching public names on this task. Clear the search to see everyone on it." :
        task ? "No public names on this task. The roster may have changed." :
        selected ? "No active assignments shown for this handle. The roster may have changed." :
        people.length ? "No matches for these filters." : "No named participants working right now.") +
      (omitted ? " · " + omitted + (omitted === 1 ? " assignment" : " assignments") +
        (task ? " on this task" : " across the board") + " without a public name" : "");
    // Avoid announcing the same count every minute.
    if (summary.textContent !== message) summary.textContent = message;
    prev.hidden = next.hidden = matches.length <= size;
    prev.disabled = start === 0;
    next.disabled = start + size >= matches.length;
    query.hidden = !people.length && !query.value;
    query.placeholder = task ? "Find a handle on this task" : "Find a person or task";
    track.hidden = !!task || (!people.length && !track.value);
    if (pager) {
      pager.hidden = matches.length <= size;
      pageNumber.max = String(Math.max(1,Math.ceil(matches.length/size)));
      if (document.activeElement !== pageNumber) pageNumber.value = String(1+start/size);
      pager.querySelector("[data-page-total]").textContent = "of " + pageNumber.max;
    }
    viewer.hidden = false;
    pendingStatus();
    if (restoreIndex >= 0) return cards[restoreIndex-start].querySelector(".participant-head button");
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
    const handle = selectedLogin();
    const profile = profiles.get(handle?.toLowerCase());
    const published = fallback.querySelector("[data-published-work]");
    // The preview is bounded. An absent handle can still have a published profile.
    const lookup = handle && /^[a-zA-Z0-9-]{1,39}$/.test(handle);
    const start = starts.get(handle?.toLowerCase());
    const workUrl = selectedWork();
    published.href = workUrl || (start && start[3] !== "active" ? start[0] : profile ? profile + "#leases-h" : lookup ? "/people/#handle=" + handle : "#work");
    published.textContent = workUrl ? "Published task evidence →" : start && start[3] !== "active" ? "Latest published start for @" + handle + " →" :
      profile ? "See published assignments for @" + handle + " ↗" :
      lookup ? "Look up @" + handle + " in the directory →" : "Published assignments ↓";
    // The publication is available independently of a successful live poll.
    // Reuse the same links and identity warning without duplicating IDs.
    if (info) {
      if (profile && !fallback.contains(info)) fallback.append(info);
      info.hidden = !profile;
      linkSelection(handle);
    }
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
    const restore = returnView?.hash === location.hash ? returnView : null;
    query.value = restore?.query ?? "";
    track.value = restore?.track ?? "";
    start = restore?.start ?? 0;
    const target = render(restore?.login);
    if (target) target.focus();
    else focusViewer();
  }
  if (viewer) {
    if (follow) {
      // The public handle stays in the fragment. All visitors use the same board request.
      const handle = follow.querySelector("input");
      handle.oninput = () => handle.setCustomValidity("");
      follow.onsubmit = event => {
        event.preventDefault();
        if (handle.value.startsWith("#")) {
          const id = handle.value.slice(1);
          if (/^[1-9]\d{0,15}$/.test(id) && Number.isSafeInteger(Number(id))) {
            location.assign("/fleet/progress/#account=" + id);
          } else {
            handle.setCustomValidity("Enter a valid GitHub ID after #.");
            handle.reportValidity();
          }
          return;
        }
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
      if (selectedLogin() || selectedTask() || recentOnly()) history.replaceState(history.state, "", location.pathname + location.search + "#participants");
    }
    // A same-page link can leave the roster outside a full-screen map.
    // A repeat visit to the same fragment does not fire hashchange either.
    document.addEventListener("click", async event => {
      const link = event.target.closest("[data-arrivals] a, [data-map-arrivals] a, [data-current-task] a, [data-map-activity] a, #activity-map [data-names] a, #activity-map [data-roster]");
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
      if (returnView && location.hash !== returnView.hash && selectedLogin()?.toLowerCase() !== returnView.login) returnView = null;
      if (fallback && !fallback.hidden) showFallback();
      if (selection && !viewer.hidden && !rosterTarget() && !selection.hidden) render();
      followParticipant();
    });
    selection?.querySelector("button").addEventListener("click", () => {
      returnView = null;
      clearSelection();
      followParticipant();
    });
    for (const field of [query,track]) field.addEventListener("input", () => {
      returnView = null;
      if (!selectedTask() && !recentOnly()) clearSelection();
      start = 0;
      render();
    });
    function goToPage(offset) {
      returnView = null;
      start = offset;
      render();
      grid.querySelector(".participant-head button")?.focus();
    }
    pager?.addEventListener("submit", event => {
      event.preventDefault();
      if (Number.isInteger(pageNumber.valueAsNumber)) goToPage((pageNumber.valueAsNumber - 1)*size);
    });
    for (const [button,delta] of [[prev,-size],[next,size]]) button.addEventListener("click", () => goToPage(start + delta));
  }
  function reading() {
    return historyList?.contains(document.activeElement) || [crew, arrivals, grid, work].some(el => el?.contains(document.activeElement));
  }
  function lastReading() {
    return (previous ? "Last check " + new Date(previous).toISOString().slice(11,19) + " UTC · " : "") + snapshot;
  }
  async function check() {
    if (checking || paused || document.hidden) return;
    if (waiting()) {
      if (viewer?.hidden && fallback?.hidden) showFallback();
      if (stale && !viewer.hidden) stale.hidden = false;
      watchStatus(delayLabel());
      stamp.textContent = delayLabel() + " · " + lastReading();
      return;
    }
    if (reading()) {
      if (previous && Date.now() - previous > 120000) {
        showHeadline("Updates on hold");
        labelLastCheck();
        if (live && !live.hidden) live.querySelector("[data-crew-label]").textContent = "Last check · " + new Date(previous).toISOString().slice(11,19) + " UTC";
        if (!arrivals?.contains(document.activeElement)) arrivals.hidden = true;
      }
      document.dispatchEvent(new CustomEvent("fleet-hold"));
      watchStatus("Refresh on hold while reading");
      stamp.textContent = "Refresh on hold while reading · " + lastReading();
      return;
    }
    checking = true;
    updateRetry();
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
          if (!users.has(key)) users.set(key,{login,tasks:[],firstTask:board.firstTasks.get(key)});
          if (viewer) users.get(key).tasks.push(task);
          if (!work || rows.length >= 50) continue;
          const row = document.createElement("div");
          row.className = "fleet-line";
          row.append(login, assignment(task));
          rows.push(row);
        }
      }
      if (paused || document.hidden || reading()) return;
      previousTasks = new Set(board.tasks.map(task => task.id));
      updateRoster(users,at,board.firstStarts,board.firstTotal);
      // Older boards report names only. Accept an aggregate only if the
      // unlisted leases can account for the difference from the public roster.
      const total = board.active_accounts;
      const exact = Number.isSafeInteger(total) && total >= users.size + (hidden ? 1 : 0) &&
        total <= users.size + hidden;
      const accounts = exact ? total : users.size;
      const label = accounts + " active account" + (accounts === 1 ? "" : "s");
      const accountCount = !hidden ? label : exact ? label + " · " + users.size + (users.size === 1 ? " public name" : " public names") :
        users.size ? "At least " + label : "No public names";
      if (badge) {
        clearTimeout(badgeExpiry);
        badge.textContent = active ? "Working now · " + active + (active === 1 ? " lease" : " leases") : "0 active";
        badgeExpiry = setTimeout(() => { badge.textContent = "Current work ↓"; }, Math.max(0,at+120000-Date.now()));
      }
      count.textContent = accountCount + " · " + active + " lease" + (active === 1 ? "" : "s");
      showHeadline(hidden && !exact
        ? active + " active lease" + (active === 1 ? "" : "s")
        : accounts + " working on it now", active > 0);
      previous = at;
      unlisted = hidden;
      unlistedByTask.clear();
      if (viewer) for (const task of board.tasks) unlistedByTask.set(task.id,task.active-task.holders.length);
      watchStatus("Watching public assignments · Checks every minute while visible");
      // Share the same ten-minute window with the map. A name appearing
      // here can be returning or newly public, even on a long-running task.
      document.dispatchEvent(new CustomEvent("fleet-board", {detail:{...board, firstStarts:new Map(firstStarts), arrivals:new Map(joined)}}));
      if (viewer) {
        people = [...users.values()].sort((a,b) => a.login.localeCompare(b.login));
        const initial = viewer.hidden;
        const returning = fallback?.contains(document.activeElement) || document.activeElement === refresh;
        const readingProfile = info && fallback?.contains(info) && info.contains(document.activeElement)
          ? document.activeElement : null;
        if (stale) stale.hidden = true;
        if (info && fallback?.contains(info)) selection.after(info);
        if (fallback) fallback.hidden = true;
        render();
        if (readingProfile && !readingProfile.hidden) readingProfile.focus();
        else if (returning || (initial && waitingForRoster() && rosterTarget())) focusViewer();
      }
      work?.replaceChildren(...(rows.length ? rows : [active ? "No named assignments." : "No active assignments."]));
      stamp.textContent = "Board checked " + new Date(at).toISOString().slice(11,19) + " UTC · " + snapshot;
    } catch (error) {
      if (paused || document.hidden) return;
      const incomplete = error instanceof IncompleteBoard;
      if (stale) stale.hidden = viewer.hidden;
      document.dispatchEvent(new CustomEvent("fleet-unavailable", {detail:{incomplete}}));
      watchStatus(waiting() ? delayLabel() : incomplete ? "Incomplete board · Showing the last result" : "Board unavailable · Showing the last result");
      stopComparisons();
      selectionLabel();
      if (viewer?.hidden && fallback && !paused && !document.hidden) {
        const first = fallback.hidden;
        showFallback();
        if (first && waitingForRoster() && rosterTarget()) focusViewer();
      }
      stamp.textContent = (waiting() ? delayLabel() + " · " : incomplete ? "Incomplete board · " : "Refresh unavailable · ") + lastReading();
    } finally {
      checking = false;
      updateRetry();
    }
  }
  retry?.addEventListener("click", check);
  refresh?.addEventListener("click", check);
  pause.hidden = false;
  pause.addEventListener("click", () => {
    paused = !paused;
    pendingStatus();
    updateRetry();
    watchStatus(paused ? "Updates paused" : "Checking the board…");
    pause.textContent = paused ? "Resume updates" : "Pause updates";
    document.dispatchEvent(new CustomEvent("fleet-pause", {detail:paused}));
    resetRoster();
    if (!paused) check();
  });
  // The homepage module subscribes to the same response as the map.
  if (headline && document.readyState === "interactive") document.addEventListener("DOMContentLoaded", check, {once:true});
  else check();
  setInterval(check, 60000);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) resetRoster();
    else check();
  });
})();
