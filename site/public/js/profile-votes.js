(() => {
  const panel = document.querySelector("[data-vote-filter]");
  if (!panel) return;
  const period = panel.querySelector("[data-vote-period]");
  const result = panel.querySelector("[data-vote-result]");
  const status = panel.querySelector('[role="status"]');
  const share = panel.querySelector("[data-vote-share]");
  const rows = [...document.querySelectorAll("[data-vote-periods]")];
  const table = panel.nextElementSibling;
  function fragment() {
    return period.value === "any" && result.value === "any" ? "#r-h" :
      "#reviews-" + period.value + "-" + result.value;
  }
  function show() {
    if (share) share.hash = fragment();
    let count = 0, matched = 0, decided = 0;
    for (const row of rows) {
      const vote = row.dataset.vote;
      const resolved = vote === "matched" || vote === "mismatched";
      const inPeriod = period.value === "any" || row.dataset.votePeriods.split(" ").includes(period.value);
      // Result selection changes the visible evidence, never the denominator.
      if (inPeriod && resolved) decided++;
      if (inPeriod && vote === "matched") matched++;
      row.hidden = !inPeriod || !(result.value === "any" || (result.value === "decided" ? resolved : result.value === vote));
      if (!row.hidden) count++;
    }
    table.hidden = count === 0;
    const visible = !count ? "No reviews match these filters." :
      count + (count === 1 ? " record shown" : " records shown");
    status.textContent = visible + (decided ? " · Period total · " + matched + " of " + decided +
      (decided === 1 ? " decided review matched" : " decided reviews matched") : "");
  }
  function update() {
    show();
    try { history.replaceState(history.state,"",fragment()); } catch { /* The filters work without history. */ }
  }
  function restore() {
    // Leaderboards link to decided reviews. Explicit filter links can also
    // show pending or excluded votes, including when none match.
    const match = /^#reviews-(all|30d|7d|any)(?:-(any|decided|matched|mismatched|pending|not-counted))?$/.exec(location.hash);
    period.value = match?.[1] ?? "any";
    result.value = match?.[2] ?? (match ? "decided" : "any");
    show();
    if (match?.[2]) panel.scrollIntoView({block:"start"});
  }
  panel.addEventListener("change", update);
  panel.querySelector("button").addEventListener("click", () => {
    period.value = result.value = "any";
    update();
  });
  for (const button of document.querySelectorAll("[data-inspect-votes]")) {
    button.hidden = false;
    button.addEventListener("click", () => {
      period.value = button.dataset.inspectVotes;
      result.value = "any";
      update();
      result.focus({preventScroll:true});
      panel.scrollIntoView({block:"start"});
    });
  }
  window.addEventListener("hashchange", restore);
  window.addEventListener("pageshow",event => { if (event.persisted) restore(); });
  panel.hidden = false;
  restore();
})();
