// The full table remains in publication order for no-script readers, printing
// and exact handle lookup. Page navigation always links to a stable account.
export function rankPages() {
  const top = document.querySelector<HTMLElement>("[data-rank-pages]");
  const table = document.querySelector<HTMLTableElement>("[data-ranking] table[data-leaderboard]");
  const size = 50;
  if (!top || !table || table.tBodies[0].rows.length <= size) return;
  const rows = Array.from(table.tBodies[0].rows);
  const bottom = top.cloneNode(true) as HTMLElement;
  table.parentElement!.after(bottom);
  const controls = [top,bottom];
  let start = 0;
  let showingAll = true;
  let all = false;
  function paint(index: number) {
    const prior = start;
    start = Math.floor(index / size) * size;
    const end = Math.min(rows.length, start + size);
    if (showingAll !== all) {
      rows.forEach((row,i) => { row.hidden = !all && (i < start || i >= end); });
    } else if (!all && prior !== start) {
      // Only touch the two affected pages, even on a five-digit ranking.
      for (const row of rows.slice(prior,prior + size)) row.hidden = true;
      for (const row of rows.slice(start,end)) row.hidden = false;
    }
    showingAll = all;
    for (const bar of controls) {
      bar.hidden = false;
      bar.querySelector("span")!.textContent = all ? "All " + rows.length + " ranks" :
        "Ranks " + (start + 1) + "–" + end + " of " + rows.length;
      bar.querySelector<HTMLButtonElement>("[data-rank-prev]")!.disabled = all || start === 0;
      bar.querySelector<HTMLButtonElement>("[data-rank-next]")!.disabled = all || end === rows.length;
      bar.querySelector("[data-rank-all]")!.textContent = all ? "Show 50 at a time" : "Show all";
    }
  }
  function reveal(row: HTMLElement, focus: boolean) {
    const index = (row as HTMLTableRowElement).sectionRowIndex;
    if (rows[index] !== row) return;
    if (row.hidden || all) paint(index);
    if (focus) {
      const person = row.querySelector<HTMLElement>(".lb-person a");
      person?.focus({preventScroll:true});
      (person ?? row).scrollIntoView({block:"center",inline:"nearest"});
    }
  }
  function go(index: number) {
    const row = rows[index];
    if (!row) return;
    if (location.hash === "#" + row.id) reveal(row,true);
    else location.hash = row.id;
  }
  for (const bar of controls) {
    const field = bar.querySelector("input")!;
    field.max = String(rows.length);
    bar.querySelector("form")!.onsubmit = event => {
      event.preventDefault();
      go(field.valueAsNumber - 1);
    };
    bar.querySelector<HTMLButtonElement>("[data-rank-prev]")!.onclick = () => go(start - size);
    bar.querySelector<HTMLButtonElement>("[data-rank-next]")!.onclick = () => go(start + size);
    bar.querySelector<HTMLButtonElement>("[data-rank-all]")!.onclick = () => {
      all = !all;
      paint(start);
      if (bar === bottom) top.scrollIntoView({block:"start"});
      top.querySelector<HTMLElement>("[data-rank-all]")!.focus({preventScroll:true});
    };
  }
  paint(0);
  return {reveal, reset:() => paint(0)};
}
