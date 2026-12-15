// The freshness reader validates the complete board once for both views.
(() => {
  const panel = document.querySelector("[data-lane-view]");
  if (!panel) return;
  const nav = document.getElementById("lanes");
  const finder = document.querySelector(".task-finder");
  const search = panel.querySelector("input");
  const track = panel.querySelector("[data-lane-track]");
  const tier = panel.querySelector("[data-lane-tier]");
  const toggle = panel.querySelector("[data-toggle-filters]");
  const filters = panel.querySelector("#lane-filters");
  toggle.addEventListener("click", () => {
    filters.hidden = !filters.hidden;
    toggle.setAttribute("aria-expanded",String(!filters.hidden));
  });
  const clear = panel.querySelector("[data-clear-lanes]");
  const pause = panel.querySelector("[data-pause-lanes]");
  const columns = [...panel.querySelectorAll("[data-lane]")];
  const jumps = panel.querySelectorAll(".lane-jumps button");
  const initial = JSON.parse(panel.dataset.rows);
  const pageSize = 5;
  const limits = columns.map(() => pageSize);
  let rows = initial;
  let asOf = panel.dataset.asOf;
  let delayed = false;
  let paused = false;
  let pending = null;

  const plural = (n, term) => n + " " + term + (n === 1 ? "" : "s");
  const utc = iso => iso.slice(0, 16).replace("T", " ") + " UTC";
  const free = row => Math.max(0, row.slots - row.active - row.fulfilled);
  const available = row => !row.archive && row.listed && row.state === "open" && (!row.slots || free(row) > 0);
  const stages = [available, row => row.active > 0, row => row.fulfilled > 0 || row.records.length > 0 || row.submissions.length > 0];
  const captions = [
    row => row.slots ? free(row) + " / " + row.slots + " free" : "Unlimited",
    row => plural(row.active, "lease"),
    row => row.fulfilled ? row.fulfilled + " submitted" : row.records.length ?
      plural(row.records.length, "record") : plural(row.submissions.length, "open submission"),
  ];
  const empty = ["No available tasks", "No active leases", "No submitted work"];
  const quietLinks = [["Browse all states →", "#tasks-h"], ["See recent starts →", "/fleet/#week"], ["See activity →", "#activity-h"]];
  const label = id => id.charAt(0).toUpperCase() + id.slice(1).replaceAll("-", " ");
  function element(tag, text) {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
  }
  function link(text, href) {
    const a = element("a", text);
    a.href = href;
    return a;
  }

  function matchesRecord(record, matches) {
    return matches(record.id) || record.authors.some(a => matches("@" + a.name));
  }
  // Search all names but only mount one preview per card. Prefer an exact
  // handle even when many names share a prefix.
  function holderPreview(holders,term) {
    const shown = [];
    let total = 0;
    if (term) {
      const exact = term.replace(/^@/,"");
      for (const login of holders) {
        const name = login.toLowerCase();
        if (!("@" + name).includes(term)) continue;
        total++;
        if (name === exact) {
          shown.unshift(login);
          if (shown.length > pageSize) shown.pop();
        } else if (shown.length < pageSize) shown.push(login);
      }
    }
    return total ? {shown,total,filtered:true} :
      {shown:holders.slice(0,pageSize),total:holders.length,filtered:false};
  }
  function card(row, stage) {
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    const key = element("small", row.id);
    if (row.archive || row.state === "stale-baseline") {
      const badge = element("b", row.archive ? row.archive + " archive" : "Archived");
      badge.className = "lane-archive";
      key.append(badge);
    }
    key.append(element("span", captions[stage](row)));
    const term = search.value.toLowerCase().trim();
    const {shown,total,filtered} = holderPreview(row.holders,term);
    const who = stage === 1 ? shown : stage === 2 ? row.records[0]?.authors.map(a => a.name) : [];
    const others = (stage === 1 ? total : who?.length ?? 0) - 1;
    const skills = row.track ? label(row.track) + " · " + row.tier : "Requirements unreported";
    const caption = who?.length ? "@" + who[0] + (others > 0 ? " +" + others : "") : skills;
    summary.append(key, element("strong", row.title), element("span", caption));
    const body = document.createElement("div");
    body.append(element("p", [label(row.kind), skills, label(row.state)].join(" · ")));
    if (row.url) body.append(link("Task details →", row.url));
    else if (/^(TASK-\d+|unsolicited-finding)$/.test(row.id)) body.append(link("Live task details →", "/board/task/#task=" + row.id));
    if (row.map) body.append(link("Locate on map →", row.map));
    if (row.active) {
      body.append(element("p", plural(row.active, "active lease")));
      if (shown.length < row.holders.length) {
        body.append(element("p", "Showing " + shown.length + " of " + plural(total,filtered ? "matching name" : "listed name") + "."));
      }
      for (const login of shown) body.append(link("@" + login, "/fleet/#participant=" + encodeURIComponent(login)));
      if (row.active > row.holders.length) body.append(element("p", "Some contributors are unlisted."));
      if (/^(TASK-\d+|unsolicited-finding)$/.test(row.id)) body.append(link("View active roster →", "/fleet/#task=" + row.id));
    }
    if (row.fulfilled) body.append(element("p", plural(row.fulfilled, "submission")));
    for (const pull of row.submissions) {
      body.append(link("Open submission #" + pull.number + " · @" + pull.owner + " · " + pull.action, "/board/queue/#pr-" + pull.number));
    }
    if (row.records.length && row.url) body.append(link(plural(row.records.length, "published record") + " →", row.url + "#work"));
    if (!row.records.length) body.append(element("p", "No published results linked yet."));
    // Bound the preview on busy tasks. Keep the searched record or author
    // visible even when the match predates the five newest publications.
    const matching = term ? row.records.filter(r => matchesRecord(r, text => text.toLowerCase().includes(term))) : [];
    const preview = matching.length ? matching : row.records;
    if (preview.length > pageSize || matching.length && matching.length < row.records.length) {
      body.append(element("p", "Showing " + Math.min(pageSize,preview.length) + " of " + preview.length +
        (matching.length ? " matching" : "") + (preview.length === 1 ? " record." : " records.")));
    }
    for (const record of preview.slice(0,pageSize)) {
      const item = document.createElement("div");
      if (record.started) item.append(element("small", "Started " + utc(record.started)));
      item.append(link(record.id + " · " + record.label + " · " + record.date, record.url));
      for (const author of record.authors) item.append(link("@" + author.name, author.url));
      body.append(item);
    }
    if (!row.url && !row.map && !row.active) body.append(link("About task access →", "/how/"));
    details.append(summary, body);
    const tile = document.createElement("article");
    tile.append(details);
    // A task can be open for another contributor even after a submission.
    const other = document.createElement("div");
    other.className = "lane-also";
    stages.forEach((matches, i) => {
      if (stage === i || !matches(row)) return;
      const button = element("button", ["Also available", "Also in progress", "Also submitted"][i] + " ↗");
      button.type = "button";
      button.setAttribute("aria-label",button.textContent + " · " + row.id);
      button.addEventListener("click", () => jumpToCard(i,row));
      other.append(button);
    });
    if (other.childElementCount) tile.append(other);
    return tile;
  }

  const lists = [];
  function showPage(i, start) {
    const col = columns[i];
    const list = lists[i];
    col.querySelector('.lane-cards').append(...list.slice(start, limits[i]).map(row => card(row, i)));
    const more = col.querySelector('button.btn');
    more.hidden = list.length <= limits[i];
    more.textContent = 'Show more · ' + Math.max(0, list.length - limits[i]) + ' left';
  }
  function jumpToCard(i,row) {
    const index = lists[i].indexOf(row);
    if (index < 0) return;
    if (index >= limits[i]) {
      const start = limits[i];
      limits[i] = Math.ceil((index + 1) / pageSize) * pageSize;
      showPage(i,start);
    }
    const target = columns[i].querySelector(".lane-cards").children[index].querySelector("summary");
    target.focus({preventScroll:true});
    target.scrollIntoView({block:"center"});
  }
  function render() {
    const term = search.value.toLowerCase().trim();
    const matches = text => text.toLowerCase().includes(term);
    const filtering = !!(term || track.value || tier.value);
    const filtered = rows.filter(r =>
      (!track.value || r.track === track.value) && (!tier.value || r.tier === tier.value) &&
      (matches([r.id, r.title, r.track, r.kind, r.tier, r.archive].join(" ")) ||
      r.holders.some(h => matches("@" + h)) || r.submissions.some(p => matches("#" + p.number) || matches("@" + p.owner)) ||
      r.records.some(s => matchesRecord(s, matches))));
    const counted = new Set(), multiple = new Set();
    columns.forEach((column, i) => {
      const list = filtered.filter(stages[i]);
      for (const row of list) {
        if (counted.has(row.id)) multiple.add(row.id);
        counted.add(row.id);
      }
      column.querySelector("h3 span").textContent = list.length;
      jumps[i].querySelector("span").textContent = list.length;
      const cards = column.querySelector(".lane-cards");
      cards.replaceChildren();
      lists[i] = list;
      showPage(i, 0);
      if (!list.length) {
        const quiet = element("div", "");
        quiet.className = "lane-empty";
        const unknown = !asOf && i !== 2;
        quiet.append(element("p", unknown ? "Slot data unavailable" : filtering ? "No matches here" : empty[i]));
        if (!filtering && i === 1 && !unknown) quiet.append(element("p","New work appears here when an agent starts a task."));
        if (!filtering) quiet.append(link(...quietLinks[i]));
        cards.append(quiet);
      }
    });
    panel.querySelector("[data-lane-total]").textContent = plural(counted.size, "distinct task");
    panel.querySelector("[data-lane-overlap]").textContent = multiple.size ? " · " + multiple.size + " in multiple lanes" : "";
    const applied = Number(!!track.value) + Number(!!tier.value);
    toggle.querySelector("span").textContent = applied ? " (" + applied + ")" : "";
    clear.hidden = !(search.value || applied);
  }

  function updateTime() {
    const source = !asOf ? "Catalog only" : (asOf === panel.dataset.asOf ? "Snapshot · " : "Slots · ") + utc(asOf);
    const time = panel.querySelector("[data-lane-time]");
    time.dataset.reading = delayed ? "delayed" : paused || pending || !asOf || asOf === panel.dataset.asOf ? "saved" : "live";
    time.textContent = source +
      (delayed ? " · Refresh delayed" : "") + (paused ? " · Paused" : pending ? " · Update waiting" : "");
    pause.hidden = !asOf;
    pause.textContent = paused ? "Resume lanes" : pending ? "Show latest" : "Pause lanes";
  }

  function refresh(force = false) {
    // Don't remove a focused control or move a card while someone is reading it.
    if (pending && !paused && (force || !panel.querySelector("[data-lane]:focus-within, details[open]"))) {
      const { tasks, at } = pending;
      pending = null;
      const next = initial.map(r => {
        const task = tasks.get(r.id);
        if (!task) return r;
        const { active, slots, fulfilled, holders, state } = task;
        return { ...r, active, slots, fulfilled, holders, state, listed: true };
      });
      asOf = new Date(at).toISOString();
      if (next.some((r,i) => {
        const before = rows[i];
        return r.active !== before.active || r.slots !== before.slots || r.fulfilled !== before.fulfilled ||
          r.state !== before.state || r.listed !== before.listed || r.holders.join(",") !== before.holders.join(",");
      })) {
        rows = next;
        render();
      }
    }
    updateTime();
  }
  document.addEventListener("board-slots", event => {
    pending = event.detail;
    delayed = false;
    refresh();
  });
  document.addEventListener("board-delayed", () => { delayed = true; updateTime(); });
  pause.addEventListener("click", () => {
    paused = !paused && !pending;
    refresh(true);
  });
  panel.addEventListener("toggle", () => refresh(), true);
  panel.addEventListener("focusout", () => setTimeout(() => refresh(), 0));
  for (const control of [search,track,tier]) control.addEventListener("input", () => { limits.fill(pageSize); render(); });
  clear.addEventListener("click", () => {
    search.value = track.value = tier.value = "";
    search.focus();
    limits.fill(pageSize);
    render();
  });
  columns.forEach((col, i) => col.querySelector("button.btn").addEventListener("click", () => {
    const start = limits[i];
    limits[i] += pageSize;
    const cards = col.querySelector(".lane-cards");
    showPage(i, start);
    cards.children[start].querySelector("summary").focus();
  }));

  jumps.forEach((button, i) => button.addEventListener("click", () => {
    const heading = columns[i].querySelector("h3");
    heading.focus({ preventScroll: true });
    heading.scrollIntoView();
  }));
  panel.querySelectorAll("[data-back-to-lanes]").forEach((button, i) => {
    button.hidden = false;
    button.addEventListener("click", () => {
      jumps[i].focus({ preventScroll: true });
      jumps[i].scrollIntoView({ block: "center" });
    });
  });
  document.addEventListener("keydown", event => {
    const active = panel.hidden ? finder : panel;
    if (!active || active.hidden || event.defaultPrevented || event.isComposing ||
        (event.target !== document.body && !active.contains(event.target) && !nav.contains(event.target))) return;
    if (event.key !== "/" || event.ctrlKey || event.altKey || event.metaKey ||
        event.target.closest("input,textarea,select,[contenteditable]")) return;
    event.preventDefault();
    active.querySelector('input[type="search"]').focus();
  });
  function view() {
    // Following an in-page link must not replace the board above its target.
    if (location.hash && !["#lanes", "#finder", "#automatic"].includes(location.hash) && nav.querySelector("[aria-current]")) return;
    const show = !["#finder", "#automatic"].includes(location.hash) || !finder;
    if (finder) finder.hidden = show;
    panel.hidden = !show;
    for (const a of nav.querySelectorAll("a")) {
      if ((a.hash === "#lanes") === show) a.setAttribute("aria-current", "location");
      else a.removeAttribute("aria-current");
    }
  }
  render();
  updateTime();
  nav.hidden = !finder;
  view();
  window.addEventListener("hashchange", view);
})();
