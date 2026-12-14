(() => {
  const controls = document.querySelector("[data-directory]");
  const table = document.querySelector("[data-people-table]");
  if (!controls) return;
  const early = document.querySelector("[data-early-lookup]");
  const search = controls.querySelector("input");
  const select = controls.querySelector("select");
  const summary = document.querySelector("[data-people-count]");
  const original = summary.textContent;
  const pager = document.querySelector("[data-directory-pages]");
  const field = pager?.querySelector("input");
  const prev = pager?.querySelector("[data-directory-prev]");
  const next = pager?.querySelector("[data-directory-next]");
  const rows = [...(table?.tBodies[0].rows ?? [])].map(row => {
    const link = row.querySelector("[data-person]");
    const start = row.querySelector("[data-start-order]");
    const first = row.querySelector("[data-first-order]");
    return {row, link, start, first, login:link.textContent.toLowerCase(), id:link.dataset.person, named:link.dataset.unnamed === undefined, kinds:row.dataset.kinds.split(" ")};
  });
  // Use the same tie order as the published fleet timeline. Keep the
  // initial array in login order even when the visible DOM rows move.
  const recent = rows.filter(item => item.kinds.includes("recent"))
    .sort((a,b) => Number(a.start?.dataset.startOrder) - Number(b.start?.dataset.startOrder));
  const authors = rows.filter(item => item.kinds.includes("first-work"))
    .sort((a,b) => Number(a.first.dataset.firstOrder) - Number(b.first.dataset.firstOrder));
  let reordered = false;
  // Leave the complete directory available to readers without scripts.
  // After first paint only change visibility on the old and new page.
  const size = pager ? 50 : Math.max(1,rows.length);
  let page = 1, visible = rows, matches = [];
  function show(requested, focus = false) {
    const pages = Math.ceil(matches.length / size);
    page = Math.max(1,Math.min(pages,requested));
    const start = (page-1)*size;
    const batch = matches.slice(start,start+size);
    const keep = new Set(batch);
    for (const item of visible) if (!keep.has(item)) item.row.hidden = true;
    for (const item of batch) if (item.row.hidden) item.row.hidden = false;
    const order = select.value === "recent" ? ", latest start first" :
      select.value === "first-work" ? ", by first record date (newest first)" : "";
    if (table) table.dataset.group = select.value;
    if (order) reordered = true;
    // Once sorted, move only the visible page, including when clearing filters.
    if (reordered && batch.length) table.tBodies[0].prepend(...batch.map(item => item.row));
    visible = batch;
    summary.textContent = pages > 1 ? (start+1) + "–" + (start+batch.length) + " of " + matches.length + " profiles" + (order || ", by login") :
      !search.value && !select.value ? original : matches.length ?
      matches.length + " of " + rows.length + " shown" + order : "No matching contributors. Try a different handle or clear the filters.";
    if (table) table.parentElement.hidden = !matches.length;
    if (pager) {
      pager.hidden = pages <= 1;
      prev.disabled = page === 1;
      next.disabled = page >= pages;
      field.max = String(Math.max(1,pages));
      field.value = String(page);
      pager.querySelector("[data-directory-total]").textContent = "of " + pages;
    }
    if (focus) batch[0]?.link.focus();
  }
  const validId = text => /^[1-9]\d{0,15}$/.test(text) && Number.isSafeInteger(Number(text));
  const restorable = text => /^@?[a-zA-Z0-9_-]{0,39}$/.test(text) ||
    (text.startsWith("#") && validId(text.slice(1)));
  function filter(returnTo) {
    const raw = search.value.toLowerCase().trim();
    const byId = raw.startsWith("#");
    const byHandle = raw.startsWith("@");
    const query = byId || byHandle ? raw.slice(1) : raw;
    const valid = !byId || validId(query);
    const group = select.value === "recent" ? recent : select.value === "first-work" ? authors : rows;
    matches = group.filter(({login,id,named,kinds}) => {
      if (!valid || (select.value && !kinds.includes(select.value))) return false;
      if (byId) return id === query;
      if (byHandle) return named && login.includes(query);
      return !query || login.includes(query) || id === query || "u"+id === query;
    });
    const index = returnTo ? matches.findIndex(item => item.id === returnTo.id) : -1;
    show(index >= 0 ? Math.floor(index / size) + 1 : returnTo?.page ?? 1);
    if (!valid) summary.textContent = "Enter # followed by a positive GitHub ID, for example #123.";
    if (returnTo) {
      // Recompute the page from the stable ID after a new publication. Never
      // focus another person who took the same position or reused a handle.
      if (index < 0) summary.textContent += " The previous profile is no longer in these results.";
      const item = matches[index];
      const target = item && returnTo.firstWork && select.value === "first-work" ? item.first :
        item && savedStartMatches(item,returnTo) ? item.start : item?.link ?? search;
      target.focus({preventScroll:true});
      // Browsers can restore the old scroll position after pageshow.
      requestAnimationFrame(() => {
        if (document.activeElement === target) target.scrollIntoView({block:"nearest",inline:"nearest"});
      });
    }
    if (early) {
      const missing = byId ? valid && !matches.length :
        /^[a-z0-9-]{1,39}$/.test(query) && !rows.some(r => (r.named && r.login === query) ||
          (!byHandle && (r.id === query || "u"+r.id === query)));
      early.hidden = !missing || !!select.value;
      const link = early.querySelector("a");
      if (early.hidden) link.removeAttribute("href");
      else if (byId) {
        link.href = "/fleet/progress/#account=" + encodeURIComponent(query);
        link.textContent = "Check live progress for GitHub ID #" + query + " →";
      } else {
        link.href = "/fleet/#participant=" + encodeURIComponent(query);
        link.textContent = "Check live assignments for @" + query + " →";
      }
    }
  }
  function savedStartMatches(item,saved) {
    return saved.startHref && item.start?.getAttribute("href") === saved.startHref;
  }
  // Keep the lookup on this browser history entry only. Profile links
  // remain ordinary links and do not carry the search term in their URL.
  table?.addEventListener("click", event => {
    const link = event.target.closest("a[data-person], a[data-start-person], a[data-first-person]");
    if (!link || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey ||
        event.altKey || event.shiftKey || link.target === "_blank") return;
    const query = search.value.trim();
    if (!restorable(query)) return;
    const directory = {id:link.dataset.person ?? link.dataset.startPerson ?? link.dataset.firstPerson, query, kind:select.value, page};
    if (link.dataset.firstPerson) directory.firstWork = true;
    if (link.dataset.startPerson) directory.startHref = link.getAttribute("href");
    try {
      history.replaceState({...history.state,directory},"");
    } catch { /* Navigation still works when browser history is unavailable. */ }
  });
  function restoreDirectory() {
    const saved = history.state?.directory;
    if (!saved || !/^[1-9]\d{0,15}$/.test(saved.id) || !Number.isSafeInteger(saved.page) ||
        typeof saved.query !== "string" || !restorable(saved.query)) return;
    const state = {...history.state};
    delete state.directory;
    try { history.replaceState(state,""); } catch { /* Restore the view even if cleanup failed. */ }
    search.value = saved.account === saved.id ? "#" + saved.id : saved.query;
    select.value = saved.kind;
    filter(saved);
    if (saved.kind && select.value !== saved.kind) {
      summary.textContent += " The previous contribution filter is unavailable.";
    }
  }
  window.addEventListener("pageshow", restoreDirectory);
  window.addEventListener("popstate", restoreDirectory);
  // The fragment keeps the public lookup off the server and out of request logs.
  const account = /^#account=([1-9]\d{0,15})$/.exec(location.hash)?.[1];
  const handle = /^#handle=([a-zA-Z0-9-]{1,39})$/.exec(location.hash)?.[1];
  const groupFragment = () => ["#credited","#recent","#first-work"].includes(location.hash);
  if (account || handle) {
    // A numeric login (including u123) is distinct from an ID alias.
    search.value = account ? "#" + account : /^u?\d+$/i.test(handle) ? "@" + handle : handle;
    select.value = "";
    history.replaceState(history.state, "", location.pathname + location.search);
  } else if (groupFragment()) {
    select.value = location.hash.slice(1);
  }
  function clearGroupFragment() {
    if (groupFragment() && location.hash !== "#" + select.value) {
      history.replaceState(history.state,"",location.pathname + location.search);
    }
  }
  search.addEventListener("input", () => filter());
  select.addEventListener("change", () => {
    clearGroupFragment();
    filter();
  });
  controls.querySelector("button").addEventListener("click", () => {
    search.value = select.value = "";
    clearGroupFragment();
    filter();
    search.focus();
  });
  prev?.addEventListener("click", () => show(page-1,true));
  next?.addEventListener("click", () => show(page+1,true));
  pager?.addEventListener("submit", event => {
    event.preventDefault();
    if (Number.isInteger(field.valueAsNumber)) show(field.valueAsNumber,true);
  });
  const help = document.querySelector("#directory-help");
  if (help) help.hidden = false;
  controls.hidden = false;
  filter();
})();
