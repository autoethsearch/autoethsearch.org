(() => {
  const controls = document.querySelector("[data-directory]");
  const table = document.querySelector("[data-people-table]");
  if (!controls) return;
  const early = document.querySelector("[data-early-lookup]");
  const search = controls.querySelector("input");
  const select = controls.querySelector("select");
  const summary = document.querySelector("[data-people-count]");
  const original = summary.textContent;
  const rows = [...(table?.tBodies[0].rows ?? [])].map(row => {
    const link = row.querySelector("[data-person]");
    return {row, login:link.textContent.toLowerCase(), id:link.dataset.person, kinds:row.dataset.kinds.split(" ")};
  });
  function filter() {
    const query = search.value.toLowerCase().trim().replace(/^@/,"");
    let matches = 0;
    for (const {row,login,id,kinds} of rows) {
      const match = (!query || login.includes(query) || id === query || "u"+id === query) &&
        (!select.value || kinds.includes(select.value));
      if (row.hidden === match) row.hidden = !match;
      if (match) matches++;
    }
    summary.textContent = !query && !select.value ? original : matches ?
      matches + " of " + rows.length + " shown" : "No matching contributors. Try a different handle or clear the filters.";
    if (table) table.parentElement.hidden = matches === 0;
    if (early) {
      early.hidden = !/^[a-z0-9-]{1,39}$/.test(query) || !!select.value || rows.some(r => r.login === query);
      const link = early.querySelector("a");
      if (early.hidden) link.removeAttribute("href");
      else {
        link.href = "/fleet/#participant=" + encodeURIComponent(query);
        link.textContent = "Check live assignments for @" + query + " →";
      }
    }
  }
  // The fragment keeps the public lookup off the server and out of request logs.
  function fromSettings() {
    const handle = /^#handle=([a-zA-Z0-9-]{1,39})$/.exec(location.hash)?.[1];
    if (!handle) return;
    search.value = handle;
    select.value = "";
    history.replaceState(null, "", location.pathname + location.search);
  }
  fromSettings();
  search.addEventListener("input",filter);
  select.addEventListener("change",filter);
  controls.querySelector("button").addEventListener("click", () => {
    search.value = select.value = "";
    filter();
    search.focus();
  });
  controls.hidden = false;
  filter();
})();
