// Enhance the published open set. Slot changes do not move a row under the reader.
(() => {
  const panel = document.querySelector(".task-finder");
  if (!panel) return;
  const results = panel.querySelector(".task-results");
  const rows = [...results.children];
  const query = panel.querySelector("input");
  const kind = panel.querySelector(".kind-select");
  const track = panel.querySelector(".track-select");
  const sort = panel.querySelector(".sort-select");
  const buttons = panel.querySelectorAll(".kind-buttons button");
  const [prev, next] = panel.querySelectorAll(".task-pager button");
  const status = panel.querySelector('[role="status"]');
  const pageSize = 8;
  let start = 0;
  let matches = [];

  function showPage() {
    const visible = new Set(matches.slice(start, start + pageSize));
    for (const row of rows) row.hidden = !visible.has(row);
    prev.disabled = start === 0;
    next.disabled = start + pageSize >= matches.length;
    status.textContent = matches.length
      ? (start + 1) + "–" + (start + visible.size) + " of " + matches.length + " tasks"
      : "No matching tasks";
  }

  function filter() {
    const needle = query.value.trim().toLowerCase();
    for (const button of buttons) button.setAttribute("aria-pressed", String(button.dataset.kind === kind.value));
    matches = rows.filter(row => (!kind.value || row.dataset.kind === kind.value)
      && (!track.value || row.dataset.track === track.value)
      && (row.dataset.title + " " + row.dataset.openTask + " " + row.querySelector("small").textContent).toLowerCase().includes(needle));
    matches.sort((a, b) => {
      const field = sort.value === "slots" ? "free" : "priority";
      const delta = sort.value === "id" ? 0 : Number(b.dataset[field]) - Number(a.dataset[field]);
      return delta || a.dataset.openTask.localeCompare(b.dataset.openTask);
    });
    results.append(...matches);
    start = 0;
    showPage();
  }

  for (const button of buttons) button.addEventListener("click", () => {
    kind.value = button.dataset.kind;
    filter();
  });
  for (const control of [query, kind, track, sort]) control.addEventListener("input", filter);
  function turn(delta) {
    start += delta;
    showPage();
    matches[start].focus({ preventScroll: true });
    panel.scrollIntoView({ block: "start" });
  }
  prev.addEventListener("click", () => turn(-pageSize));
  next.addEventListener("click", () => turn(pageSize));
  filter();
  panel.hidden = false;
})();
