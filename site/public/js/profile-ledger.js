(() => {
  const panel = document.querySelector("[data-ledger-filter]");
  if (!panel) return;
  const track = panel.querySelector("[data-ledger-track]");
  const period = panel.querySelector("[data-ledger-period]");
  const status = panel.querySelector('[role="status"]');
  const board = panel.querySelector("[data-ledger-board]");
  const table = panel.nextElementSibling;
  const rows = [...table.querySelectorAll("tr[data-cp]")];
  const known = (select,value) => [...select.options].some(option => option.value === value);
  const points = n => (n < 0 ? "−" : "") + Math.floor(Math.abs(n)/100) + "." + String(Math.abs(n)%100).padStart(2,"0");
  function show() {
    let count = 0, net = 0;
    for (const row of rows) {
      row.hidden = (track.value !== "overall" && row.dataset.track !== track.value) ||
        !row.dataset.periods.split(" ").includes(period.value);
      if (row.hidden) continue;
      net += Number(row.dataset.cp);
      count++;
    }
    table.hidden = !count;
    status.textContent = count ? points(net) + " points · " + count + (count === 1 ? " entry" : " entries") :
      "No posted entries for this track and period.";
    board.hidden = track.value === "other";
    if (!board.hidden) {
      board.href = "/leaderboards/" + encodeURIComponent(track.value) + "/" +
        encodeURIComponent(period.value) + "/#account=" + encodeURIComponent(panel.dataset.holder);
    }
  }
  function save() {
    const url = new URL(location.href);
    if (track.value === "overall" && period.value === "all") {
      url.searchParams.delete("track");
      url.searchParams.delete("period");
    } else {
      url.searchParams.set("track",track.value);
      url.searchParams.set("period",period.value);
    }
    url.hash = "l-h";
    try { history.replaceState(history.state,"",url); } catch { /* Filtering still works locally. */ }
  }
  function restore() {
    const params = new URLSearchParams(location.search);
    const t = params.get("track") ?? "overall", p = params.get("period") ?? "all";
    const valid = known(track,t) && known(period,p) && params.getAll("track").length <= 1 && params.getAll("period").length <= 1;
    track.value = valid ? t : "overall";
    period.value = valid ? p : "all";
    show();
    if (!valid) status.textContent = "Linked filter unavailable. Showing the full ledger. " + status.textContent;
    // A linked correction or subject balance may point outside this period.
    // Keep the original URL so Back can restore the board's exact selection.
    if (!/^#entry-\d+$/.test(location.hash)) return;
    const target = document.getElementById(location.hash.slice(1));
    if (!target || !target.hidden) return;
    track.value = "overall";
    period.value = "all";
    show();
    status.textContent = "Showing the full ledger to include the linked entry. " + status.textContent;
    target.focus({preventScroll:true});
    target.scrollIntoView({block:"center"});
  }
  panel.addEventListener("change",()=>{show();save();});
  panel.querySelector("button").addEventListener("click",()=>{
    track.value = "overall";
    period.value = "all";
    show();
    save();
  });
  window.addEventListener("hashchange",restore);
  window.addEventListener("pageshow",event=>{ if (event.persisted) restore(); });
  panel.hidden = false;
  restore();
})();
