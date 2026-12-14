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
  function filter() {
    const terms = input.value.toLowerCase().trim().split(/\s+/);
    let count = 0;
    for (const {row, text} of rows) {
      row.hidden = !terms.every(term => text.includes(term));
      if (!row.hidden) count++;
    }
    status.textContent = count ? count + " of " + rows.length + " shown" : "No matching events. Try a shorter search or clear the filter.";
    table.parentElement.hidden = count === 0;
  }
  input.addEventListener("input", filter);
  function search(value) {
    input.value = value;
    filter();
    input.focus({preventScroll:true});
    panel.scrollIntoView({block:"center"});
  }
  clear.addEventListener("click", () => search(""));
  const available = new Set(rows.map(({row}) => row.dataset.activity));
  for (const button of document.querySelectorAll("[data-trace-lease]")) {
    if (!available.has(button.dataset.traceLease)) continue;
    button.addEventListener("click", () => search(button.dataset.traceLease));
    button.hidden = false;
  }
  panel.hidden = false;
  filter();
  window.addEventListener("pageshow", filter);
})();
