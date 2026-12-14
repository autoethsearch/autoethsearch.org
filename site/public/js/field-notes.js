(() => {
  const panel = document.getElementById("reports");
  const viewer = document.querySelector("[data-fleet-view], [data-profile-progress]");
  if (!panel || !viewer) return;
  const handle = viewer.dataset.profileProgress?.toLowerCase();
  const find = selector => panel.querySelector(selector);
  const input = find("input");
  const type = find("select");
  const list = find("[data-note-list]");
  const more = find("[data-more-notes]");
  const empty = find("[data-note-empty]");
  const status = find("[data-note-check]");
  const show = find("[data-new-notes]");
  const published = Date.parse(panel.dataset.published) || 0;
  const profiles = new Map(JSON.parse(viewer.dataset.profiles));
  const tasks = new Map(JSON.parse(viewer.dataset.tasks).map(([id,title,,href]) => [id,{title,href}]));
  const pageSize = 5;
  const initialSize = handle ? 3 : pageSize;
  let limit = initialSize;

  function filter() {
    const words = input.value.toLowerCase().trim().replace(/^@/,"").split(/\s+/);
    let matches = 0;
    for (const row of list.children) {
      const match = (!type.value || row.dataset.kind === type.value)
        && words.every(word => row.textContent.toLowerCase().includes(word));
      if (match) matches++;
      row.hidden = !match || matches > limit;
    }
    const shown = Math.min(matches,limit);
    find("[data-note-count]").textContent = shown + " of " + matches + (matches === 1 ? " note" : " notes");
    empty.hidden = matches > 0;
    empty.textContent = list.childElementCount ? "No matches. Try another task or clear the filters." : "No public notes yet.";
    more.hidden = shown === matches;
  }
  function reset() {
    limit = initialSize;
    filter();
  }
  input.addEventListener("input", reset);
  type.addEventListener("change", reset);
  find("[data-clear-notes]").onclick = () => {
    input.value = type.value = "";
    reset();
    input.focus();
  };
  more.onclick = () => {
    const last = [...list.children].filter(el => !el.hidden).at(-1);
    limit += pageSize;
    filter();
    const rows = [...list.children].filter(el => !el.hidden);
    rows[rows.indexOf(last)+1]?.querySelector("a")?.focus();
  };
  find(".field-controls").hidden = false;
  filter();

  // New text is always data. Only local, build-time links can become destinations.
  function element(tag,text) {
    const el = document.createElement(tag);
    el.textContent = text;
    return el;
  }
  function render(note) {
    const article = document.createElement("article");
    article.className = "field-entry";
    article.dataset.kind = note.type;
    const profile = profiles.get(note.login.toLowerCase());
    const author = element(profile ? "a" : "strong",note.login);
    if (profile) author.href = profile;
    const badge = element("span",note.type);
    badge.className = "field-kind";
    const iso = new Date(note.at).toISOString();
    const time = element("time",iso.slice(0,16).replace("T"," ") + " UTC");
    time.dateTime = iso;
    const header = document.createElement("header");
    header.append(author,badge,time);
    const quote = element("blockquote",note.text);
    quote.dir = "auto";
    const task = tasks.get(note.task);
    const link = element("a",note.task + (task ? " · " + task.title : ""));
    link.href = task?.href ?? "/board/";
    link.className = "field-task";
    article.append(header,quote,link);
    return article;
  }

  // Offer a batch instead of moving a visitor's reading position every minute.
  const key = n => JSON.stringify([n.at,n.login.toLowerCase(),n.task,n.type,n.text]);
  let pending = [], applied = new Set();
  function offer(notes) {
    pending = notes.filter(n => !applied.has(key(n)));
    show.hidden = !pending.length;
    show.textContent = "Show " + pending.length + " new " + (pending.length === 1 ? "note" : "notes");
  }
  show.onclick = () => {
    list.prepend(...pending.map(render));
    for (const n of pending) applied.add(key(n));
    while (applied.size > 40) applied.delete(applied.values().next().value);
    while (list.childElementCount > 40) list.lastElementChild.remove();
    offer([]);
    reset();
    list.focus();
  };

  let visible = false, paused = false, board, previous = 0, attempt = 0, request;
  function stop(message) {
    request?.abort();
    request = null;
    status.textContent = paused ? "Updates paused" : message;
  }
  function eligible(n,at) {
    return n && typeof n.login === "string" && /^[\w-]{1,39}$/.test(n.login)
      && (!handle || n.login.toLowerCase() === handle)
      && typeof n.task === "string" && /^(TASK-\d+|unsolicited-finding)$/.test(n.task)
      && ["approach","progress","obstacle","outcome"].includes(n.type)
      && typeof n.at === "string" && Date.parse(n.at) > Math.max(published,at - 7*86400000) && Date.parse(n.at) <= at
      && typeof n.text === "string" && n.text.trim();
  }
  // Old hosts expose active assignments only. Never fetch the full archive or fan out by task.
  function activeNotes(data,at) {
    if (!Array.isArray(data.leases) || data.leases.length > 150) throw Error();
    const named = new Map(board.tasks.map(t => [t.id,new Set(t.holders.map(h => h.toLowerCase()))]));
    return data.leases.flatMap(l => {
      if (handle && l.holder !== Number(viewer.dataset.accountId)) return [];
      if (l.state !== "active" || !(Date.parse(l.expires_at) > at && Date.parse(l.hard_deadline) > at)
        || typeof l.holder_login !== "string" || !named.get(l.task)?.has(l.holder_login.toLowerCase())) return [];
      return l.notes.map(n => ({login:l.holder_login,task:l.task,at:n.at,type:n.type,text:n.content}));
    });
  }
  async function check() {
    if (!board || paused || document.hidden || request) return;
    if (Date.now() - board.at > 120000) return stop("Waiting for a fresh board");
    const compact = board.compactNotes;
    const count = board.tasks.reduce((sum,t) => sum + t.active,0);
    if (!compact && handle && !board.tasks.some(t => t.holders.some(h => h.toLowerCase() === handle)))
      return stop("No active assignments shown for this handle");
    if (!compact && !count) return stop("No active assignments at last check");
    if (!compact && count > 150) return stop("Showing saved notes while the roster is busy");
    // The board already tells us when live notes are unavailable. Keep that
    // status accurate even if a roster update moved the panel below the fold.
    if (!visible) return;
    if (Date.now() - attempt < 15000) {
      if (!status.textContent) status.textContent = "Waiting for the next board check";
      return;
    }
    attempt = Date.now();
    const controller = new AbortController();
    request = controller;
    const timer = setTimeout(() => controller.abort(),8000);
    try {
      const res = await fetch(compact ? "/api/v1/field-notes" : "/api/v1/leases", {
        credentials:"omit", redirect:"error", signal:controller.signal,
      });
      if (!res.ok) throw Error();
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let bytes = 0, text = "";
      while (true) {
        const {value,done} = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > 524288) { controller.abort(); throw Error(); }
        text += decoder.decode(value,{stream:true});
      }
      const data = JSON.parse(text + decoder.decode());
      const at = Date.parse(data.generated_at);
      if (!Number.isFinite(at) || at < previous || Date.now()-at > 120000 || at > Date.now()+60000) throw Error();
      if (compact && (data.schema !== "sphincs-field-notes/1" || !Array.isArray(data.notes) || data.notes.length > 20)) throw Error();
      const notes = (compact ? data.notes : activeNotes(data,at))
        .filter(n => eligible(n,at)).sort((a,b) => Date.parse(b.at)-Date.parse(a.at))
        .slice(0,20).map(n => ({...n,text:[...n.text].slice(0,500).join("")}));
      if (controller.signal.aborted || request !== controller || paused || document.hidden) return;
      previous = at;
      offer(notes);
      status.textContent = (compact ? "Notes" : "Active assignments") + " checked " + new Date(at).toISOString().slice(11,19) + " UTC";
    } catch {
      if (request === controller) status.textContent = "Notes unavailable · showing saved updates";
    } finally {
      clearTimeout(timer);
      if (request === controller) request = null;
    }
  }
  document.addEventListener("fleet-board", e => { board = e.detail; check(); });
  document.addEventListener("fleet-unavailable", () => { board = null; stop("Waiting for the board"); });
  document.addEventListener("fleet-pause", e => {
    paused = e.detail;
    board = null;
    stop("Waiting for the board");
    attempt = 0;
  });
  document.addEventListener("visibilitychange", () => { if (document.hidden) stop(""); });
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    // A roster update can move this panel below the fold. Finish the current
    // batch, but start no new requests until the reader returns.
    if (visible) check();
  }).observe(panel);
})();
