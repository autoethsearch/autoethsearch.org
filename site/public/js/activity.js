// The static list and object-type links remain usable without this enhancement.
(function () {
  const panel = document.querySelector("[data-log-search]");
  const table = document.querySelector("[data-activity-table]");
  if (!panel || !table) return;
  const input = panel.querySelector("input");
  const clear = panel.querySelector("button");
  const status = panel.querySelector("output");
  const rows = Array.from(table.querySelectorAll("tbody tr[data-activity]"), row => ({
    row,
    text: Array.from(row.cells, cell => cell.textContent.trim()).join(" ").toLowerCase(),
  }));
  const navigation = panel.querySelector("[data-log-matches]");
  const {index, scope} = panel.dataset;
  const page = Number(panel.dataset.page);
  const size = Number(panel.dataset.size);
  const total = Number(panel.dataset.total);
  const fragment = () => "#" + new URLSearchParams({log:input.value});
  const path = n => /^reviews\/u[0-9]+$/.test(scope)
    ? "/activity/" + scope + "/" + (n === 1 ? "" : n + "/")
    : /^u[0-9]+$/.test(scope)
    ? "/activity/people/" + scope + "/" + (n === 1 ? "" : n + "/")
    : n === 1 ? (scope === "all" ? "/activity/" : "/activity/" + scope + "/")
    : "/activity/archive/" + scope + "/" + n + "/";
  let loading, revision = 0;
  async function load() {
    const response = await fetch(index,{credentials:"omit",redirect:"error",signal:AbortSignal.timeout(10000)});
    if (!response.ok) throw Error();
    const data = await response.json();
    if (!Array.isArray(data) || data.length !== total || data.some(text => typeof text !== "string")) throw Error();
    return data;
  }
  function filter() {
    const current = ++revision;
    const terms = input.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
    const matches = text => terms.every(term => text.includes(term));
    let count = 0;
    for (const {row, text} of rows) {
      row.hidden = !matches(text);
      if (!row.hidden) count++;
    }
    table.parentElement.hidden = count === 0;
    if (navigation) navigation.hidden = true;
    if (!index || !terms.length) {
      status.textContent = count ? count + " of " + rows.length + " shown" : "No matching events. Try a shorter search or clear the filter.";
      return;
    }
    const local = count + " on this page";
    status.textContent = local + " · Searching all pages…";
    loading ??= load();
    loading.then(data => {
      if (current !== revision) return;
      let hits = 0, newer = 0, older = 0;
      data.forEach((text,i) => {
        if (!matches(text)) return;
        hits++;
        const n = Math.floor(i / size) + 1;
        if (n < page) newer = n;
        if (n > page && !older) older = n;
      });
      status.textContent = hits ? local + " · " + hits + " across all pages" : "No matching events on any page.";
      navigation.hidden = !newer && !older;
      [newer,older].forEach((n,i) => {
        const link = navigation.children[i];
        link.hidden = !n;
        if (n) link.href = path(n) + fragment();
        else link.removeAttribute("href");
      });
    }).catch(() => {
      loading = undefined;
      if (current === revision) status.textContent = local + " · Other pages unavailable. Edit the search to retry.";
    });
  }
  function update() {
    if (index || location.hash.startsWith("#log=")) history.replaceState(history.state,"",location.pathname + location.search + (input.value ? fragment() : "#events"));
    filter();
  }
  input.addEventListener("input", update);
  function search(value) {
    input.value = value;
    update();
    input.focus({preventScroll:true});
    panel.scrollIntoView({block:"center"});
  }
  clear.addEventListener("click", () => search(""));
  const available = new Set(rows.map(({row}) => row.dataset.activity));
  for (const button of document.querySelectorAll("[data-trace-lease]")) {
    if (!index && !available.has(button.dataset.traceLease)) continue;
    button.addEventListener("click", () => search(button.dataset.traceLease));
    button.hidden = false;
  }
  panel.hidden = false;
  function restore() {
    if (index || location.hash.startsWith("#log=")) input.value = (new URLSearchParams(location.hash.slice(1)).get("log") || "").slice(0,120);
    filter();
  }
  restore();
  if (location.hash.startsWith("#log=") && input.value) panel.scrollIntoView({block:"center"});
  window.addEventListener("pageshow", restore);
  window.addEventListener("hashchange", restore);
})();
