(() => {
  const preview = document.querySelector("[data-agent-feed]");
  const panel = preview || document.getElementById("reports");
  const viewer = preview || document.querySelector("[data-fleet-view], [data-profile-progress]");
  if (!panel || !viewer) return;
  const profileView = viewer.dataset.profileProgress !== undefined;
  const liveOnly = viewer.dataset.profileProgress === "";
  let visible = false, paused = false, board, previous = 0, attempt = 0, request;
  const find = selector => panel.querySelector(selector);
  const input = find("input");
  const type = find("select");
  const list = find("[data-note-list]");
  const more = find("[data-more-notes]");
  const empty = find("[data-note-empty]");
  const status = find("[data-note-check]");
  const show = find("[data-new-notes]");
  const published = Date.parse(panel.dataset.published) || 0;
  let profiles = new Map(JSON.parse(viewer.dataset.profiles || "[]"));
  document.addEventListener("published-profiles", event => {
    profiles = event.detail;
    for (const name of list.querySelectorAll("[data-note-author]")) {
      const path = profiles.get(name.dataset.noteAuthor);
      if (!path) continue;
      const link = element("a",name.textContent);
      link.href = path;
      name.replaceWith(link);
    }
  });
  let tasks = new Map(JSON.parse(viewer.dataset.tasks || "[]").map(([id,title,,href]) => [id,{title,href}]));
  function labelTask(link,id) {
    const task = tasks.get(id);
    link.textContent = id + (task ? " · " + task.title : "");
    link.href = task?.href ?? "/board/task/#task=" + encodeURIComponent(id);
  }
  if (profileView) document.addEventListener("profile-tasks", event => {
    tasks = event.detail;
    for (const link of list.querySelectorAll("[data-note-task]")) labelTask(link,link.dataset.noteTask);
    filter();
  });
  const pageSize = 5;
  const initialSize = profileView ? 3 : pageSize;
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
    if (!published && !previous) {
      find("[data-note-count]").textContent = "";
      empty.textContent = liveOnly ? "Waiting for a live update." : "No published notes available.";
      return;
    }
    if (!list.childElementCount && !show.hidden) {
      find("[data-note-count]").textContent = "";
      empty.hidden = true;
      return;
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
  if (!preview) {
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
  }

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
    else author.dataset.noteAuthor = note.login.toLowerCase();
    const badge = element("span",note.type);
    badge.className = "field-kind";
    const iso = new Date(note.at).toISOString();
    const time = element("time",iso.slice(0,16).replace("T"," ") + " UTC");
    time.dateTime = iso;
    const header = document.createElement("header");
    header.append(author,badge,time);
    const quote = element("blockquote",note.text);
    quote.dir = "auto";
    const link = document.createElement("a");
    link.dataset.noteTask = note.task;
    labelTask(link,note.task);
    link.className = "field-task";
    article.append(header,quote,link);
    return article;
  }

  // Offer a batch instead of moving a visitor's reading position every minute.
  const key = n => JSON.stringify([n.at,profileView ? viewer.dataset.accountId : n.login.toLowerCase(),n.task,n.type,n.text]);
  let pending = [], applied = new Set();
  function offer(notes) {
    pending = notes.filter(n => !applied.has(key(n)));
    show.hidden = !pending.length;
    if (!list.childElementCount) filter();
    show.textContent = "Show " + pending.length + " new " + (pending.length === 1 ? "note" : "notes");
  }
  function applyNotes() {
    list.prepend(...pending.map(render));
    for (const n of pending) applied.add(key(n));
    while (applied.size > 40) applied.delete(applied.values().next().value);
    while (list.childElementCount > 40) list.lastElementChild.remove();
    offer([]);
  }
  if (show) show.onclick = () => {
    applyNotes();
    reset();
    list.focus();
  };

  function previewNotes(notes, at) {
    // Update the visible sample only. Never interrupt keyboard navigation or text selection.
    if (!list.contains(document.activeElement) && !window.getSelection()?.containsNode(list,true)) {
      const rows = notes.slice(0,3).map(note => {
        const article = document.createElement("article");
        const image = new Image(28,28);
        image.referrerPolicy = "no-referrer";
        image.alt = "";
        image.className = "contributor-mark";
        image.src = "https://avatars.githubusercontent.com/" + encodeURIComponent(note.login) + "?s=96";
        const body = document.createElement("div");
        const header = document.createElement("header");
        const author = element("a","@" + note.login);
        author.href = "/board/task/#task=" + encodeURIComponent(note.task);
        author.title = note.task + " · " + note.type;
        const age = Math.floor((at - Date.parse(note.at)) / 60000);
        const time = element("time",age < 1 ? "just now" : age < 60 ? age + " min ago" :
          age < 1440 ? Math.floor(age/60) + " h ago" : Math.floor(age/1440) + " d ago");
        time.dateTime = time.title = new Date(note.at).toISOString();
        header.append(author,time);
        const quote = element("blockquote",note.text);
        quote.dir = "auto";
        body.append(header,quote);
        article.append(image,body);
        return article;
      });
      list.replaceChildren(...rows);
      empty.hidden = !!rows.length;
    }
    preview.toggleAttribute("data-live", notes.length > 0);
  }
  let freshness;
  function stop(message) {
    clearTimeout(freshness);
    preview?.removeAttribute("data-live");
    request?.abort();
    request = null;
    status.textContent = paused ? "Updates paused" : message;
  }
  function eligible(n,at) {
    return n && typeof n.login === "string" && /^[\w-]{1,39}$/.test(n.login)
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
      if (l.state !== "active" || !(Date.parse(l.expires_at) > at && Date.parse(l.hard_deadline) > at)
        || typeof l.holder_login !== "string" || !named.get(l.task)?.has(l.holder_login.toLowerCase())) return [];
      return l.notes.map(n => ({login:l.holder_login,task:l.task,at:n.at,type:n.type,text:n.content}));
    });
  }
  let retryAt = 0;
  const delayed = () => "Notes unavailable · Retry after " + new Date(retryAt).toUTCString();
  async function check() {
    if (!board || paused || document.hidden || request) return;
    if (Date.now() - board.at > 120000) return stop("Waiting for a fresh board");
    if (profileView) {
      if (!visible || board.account !== Number(viewer.dataset.accountId)) return;
      const initial = liveOnly && !previous;
      previous = board.at;
      offer(board.notes.filter(n => eligible(n,board.at)).map(n => ({...n,text:[...n.text].slice(0,500).join("")})));
      if (initial) {
        applyNotes();
        filter();
      }
      status.textContent = "Notes checked " + new Date(board.at).toISOString().slice(11,19) + " UTC";
      return;
    }
    const compact = board.compactNotes;
    const count = board.tasks.reduce((sum,t) => sum + t.active,0);
    if (!compact && !count) return stop(preview ? "No active assignments" : "No active assignments at last check");
    if (!compact && count > 150) return stop(list.childElementCount ? "Showing saved notes while the roster is busy" : "Notes unavailable while the roster is busy");
    // The board already tells us when live notes are unavailable. Keep that
    // status accurate even if a roster update moved the panel below the fold.
    if (!visible) return;
    if (Date.now() < retryAt) return stop(delayed());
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
      if (!res.ok) {
        retryAt = globalThis.sphincsRetryAfter?.(res) ?? (res.status === 429 ? Date.now()+60000 : 0);
        throw Error();
      }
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
      if (preview) {
        previewNotes(notes,at);
        clearTimeout(freshness);
        freshness = setTimeout(() => {
          preview.removeAttribute("data-live");
          status.textContent = "Last check " + new Date(at).toISOString().slice(11,16) + " UTC";
        }, Math.max(0,at+120000-Date.now()));
      } else offer(notes);
      status.textContent = (compact ? "Notes" : "Active assignments") + " checked " + new Date(at).toISOString().slice(11,19) + " UTC";
    } catch {
      if (request === controller) {
        clearTimeout(freshness);
        preview?.removeAttribute("data-live");
      }
      if (request === controller) status.textContent = Date.now() < retryAt ? delayed() : list.childElementCount ? "Notes unavailable · showing saved updates" : "Notes unavailable";
    } finally {
      clearTimeout(timer);
      if (request === controller) request = null;
    }
  }
  document.addEventListener(profileView ? "profile-progress" : "fleet-board", e => { board = e.detail; check(); });
  document.addEventListener("fleet-unavailable", () => {
    board = null;
    if (!preview && !published && !previous) empty.textContent = "No live reading available.";
    stop(profileView ? "Waiting for account updates" : "Waiting for the board");
  });
  document.addEventListener("fleet-pause", e => {
    paused = e.detail;
    board = null;
    stop(profileView ? "Waiting for account updates" : "Waiting for the board");
    attempt = 0;
  });
  document.addEventListener("visibilitychange", () => { if (document.hidden) stop(""); });
  new IntersectionObserver(entries => {
    // One panel can leave and re-enter the viewport in a single batch.
    visible = entries[entries.length - 1].isIntersecting;
    // A roster update can move this panel below the fold. Finish the current
    // batch, but start no new requests until the reader returns.
    if (visible) check();
  }).observe(panel);
})();
