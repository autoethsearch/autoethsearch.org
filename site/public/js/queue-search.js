// Keep the published queue and all deep links intact. Search only rows already
// rendered here, without sending queries or account names to another service.
(() => {
  const panel = document.getElementById("queue-search");
  if (!panel) return;
  const input = panel.querySelector("input");
  const section = panel.querySelector("select");
  const clear = panel.querySelector("[data-clear-queue]");
  const lookup = panel.querySelector("[data-queue-lookup]");
  const findingLink = panel.querySelector("[data-lookup-findings]");
  const results = panel.querySelector("ul");
  const status = panel.querySelector('[role="status"]');
  const pager = panel.querySelector(".queue-pager");
  const [prev,next] = pager.querySelectorAll("button");
  const jump = pager.querySelector("[data-queue-page]");
  const number = jump?.querySelector("input");
  const items = [...document.querySelectorAll("[data-queue-kind]")].map(row => {
    const {queueLabel:label,queueKind:kind,queueAuthors:authors,queueCheck:check,queueWait:wait} = row.dataset;
    const title = row.querySelector(".verbatim")?.textContent ?? "";
    const text = [row.id,label,authors,row.textContent].join(" ").toLowerCase().replace(/\s+/g," ");
    return {row,label,kind,authors,title,text,check,wait,attention:row.hasAttribute("data-attention")};
  });
  // Keep approaching deadlines visible even with 100 delayed requests.
  const priority = ["lease","awaiting","incomplete","accepted","pull"];
  const attention = items.filter(item => item.attention)
    .sort((a,b) => priority.indexOf(a.kind)-priority.indexOf(b.kind));
  const windows = items.filter(item => item.row.dataset.queueCutoff)
    .sort((a,b) => a.row.dataset.queueCutoff.localeCompare(b.row.dataset.queueCutoff) || a.row.id.localeCompare(b.row.id));
  const size = 8;
  let matches = [], start = 0;
  const back = document.createElement("button");
  back.type = "button";
  back.className = "btn queue-back";
  back.textContent = "Back to results ↑";
  let origin, selected;
  // Save just this history entry on ordinary navigation. Links stay shareable
  // without including the search text or a page number that can go stale.
  function remember(id, detail) {
    const queue = {id,detail,query:input.value,section:section.value,start};
    try { history.replaceState({...history.state,queue},""); }
    catch { /* The fragment link works even without history access. */ }
  }
  function plainClick(event) {
    return !(event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button);
  }
  document.addEventListener("click", event => {
    if (!selected || !plainClick(event)) return;
    const link = event.target.closest("a[href]");
    if (link && selected.contains(link) && !link.target && !link.hasAttribute("download")) remember(selected.id,true);
  });
  back.addEventListener("click", () => {
    const target = origin?.isConnected ? origin : input;
    target.focus({preventScroll:true});
    target.scrollIntoView({block:"center"});
    back.remove();
    selected = null;
  });

  function show() {
    back.remove();
    selected = null;
    origin = null;
    if (number) {
      number.max = String(Math.max(1,Math.ceil(matches.length/size)));
      number.value = String(1+start/size);
      jump.querySelector("span").textContent = "of " + number.max;
    }
    const end = Math.min(start + size,matches.length);
    const active = input.value.trim() || section.value;
    status.textContent = !active ? "" : !end ? "No matching queue items." :
      (start+1)+"–"+end+" of "+matches.length+(matches.length === 1 ? " queue item" : " queue items");
    pager.hidden = matches.length <= size;
    prev.disabled = start === 0;
    next.disabled = end >= matches.length;
    results.replaceChildren(...matches.slice(start,end).map(({row,label,authors,title,check,wait}) => {
      const item = document.createElement("li");
      const link = document.createElement("a");
      link.href = "#"+row.id;
      const cutoff = row.dataset.queueCutoff;
      link.textContent = cutoff ? "Cutoff " + cutoff + " UTC · " + label : label;
      if (authors) link.append(" · "+authors);
      if (wait) link.append(" · "+wait);
      if (check) link.append(" · "+check);
      if (title) {
        const name = document.createElement("span");
        name.className = "verbatim";
        name.textContent = title;
        link.append(name);
      }
      link.addEventListener("click", event => {
        if (!plainClick(event)) return;
        remember(row.id,false);
        selected = row;
        origin = link;
        row.append(back);
      });
      item.append(link);
      return item;
    }));
  }
  function filter(saved) {
    const scope = section.value;
    const term = input.value.trim().toLowerCase().replace(/\s+/g," ");
    // Exact PR numbers must not hit a longer number or a contributor title.
    const pr = /^#\d+$/.test(term);
    lookup.hidden = !/^#[1-9]\d*$/.test(term) || !Number.isSafeInteger(Number(term.slice(1)));
    if (!lookup.hidden) {
      findingLink.href = "/findings/#filters?pr=" + encodeURIComponent(term.slice(1));
      findingLink.textContent = "Search all finding records for " + term + " →";
    }
    const pool = scope === "attention" ? attention : scope === "model" ? windows : items;
    function inSection(item) {
      if (scope.startsWith("stage-")) return item.kind === "awaiting" && item.row.dataset.queueStage === scope.slice(6);
      switch (scope) {
        case "": case "attention": case "model": return true;
        case "zero": return item.kind === "awaiting" && item.row.dataset.queueVotes === "0";
        case "check": return !!item.check;
        case "wait": return !!item.wait;
        default: return item.kind === scope;
      }
    }
    matches = !term && !scope ? [] : pool.filter(item => {
      if (!inSection(item)) return false;
      if (pr) return item.label.split(" ").includes(term);
      if (term.startsWith("@")) return [item.label,item.authors].join(" ").toLowerCase().includes(term);
      return item.text.includes(term);
    });
    const index = saved ? matches.findIndex(item => item.row.id === saved.id) : -1;
    const last = Math.max(0,Math.floor((matches.length-1)/size)*size);
    start = index >= 0 ? Math.floor(index/size)*size : Math.min(saved?.start ?? 0,last);
    show();
    if (!saved) return;
    let target = input;
    if (index < 0) {
      status.textContent += " The previous item is no longer in these results.";
    } else {
      origin = results.children[index-start].querySelector("a");
      target = origin;
      if (saved.detail && location.hash === "#" + saved.id) {
        selected = matches[index].row;
        selected.append(back);
        target = back;
      }
    }
    target.focus({preventScroll:true});
    requestAnimationFrame(() => {
      if (document.activeElement === target) target.scrollIntoView({block:"center"});
    });
  }
  function restore() {
    const saved = history.state?.queue;
    if (!saved || typeof saved.id !== "string" || typeof saved.query !== "string" || saved.query.length > 160 ||
        typeof saved.section !== "string" || !Number.isSafeInteger(saved.start) || saved.start < 0 || saved.start % size) return;
    const state = {...history.state};
    delete state.queue;
    try { history.replaceState(state,""); } catch { /* Still restore the visible results. */ }
    if (!items.length) return;
    input.value = saved.query;
    section.value = saved.section;
    if (section.selectedIndex < 0) section.value = "";
    filter(saved);
  }
  window.addEventListener("pageshow",restore);
  window.addEventListener("popstate",restore);
  function page(delta) {
    start += delta;
    show();
    results.querySelector("a").focus();
  }
  prev.addEventListener("click", () => page(-size));
  next.addEventListener("click", () => page(size));
  jump?.addEventListener("submit",event => {
    event.preventDefault();
    const value = Number(number.value);
    if (Number.isSafeInteger(value) && value >= 1 && (value-1)*size < matches.length) page((value-1)*size-start);
  });
  input.addEventListener("input",() => filter());
  section.addEventListener("change",() => filter());
  clear.addEventListener("click", () => {
    input.value = section.value = "";
    filter();
    input.focus();
  });
  filter();
  panel.hidden = !items.length;
})();
