// The path selects a static facet. The fragment narrows only that page's rows.
(function () {
  function init() {
    const form = document.getElementById("findings-filter");
    if (!form) return;
    const table = document.getElementById(form.dataset.filterFor);
    if (!table) return;
    const rows = table.querySelectorAll("tbody tr[data-row]");
    const selects = Array.from(form.querySelectorAll("select"));
    const pull = form.querySelector('input[name="pr"]');
    const note = form.querySelector("[data-pr-note]");
    const valid = value => /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value));
    const fold = form.closest("details");
    const summary = fold.querySelector("[data-filter-summary]");
    const out = form.querySelector("output");
    const prefix = "#filters?";
    form.hidden = false;

    const search = document.querySelector("[data-finding-search]");
    const input = search?.querySelector("input");
    const tags = document.querySelector("[data-finding-selections]");
    const pages = document.querySelector("[data-finding-pages]");
    const more = document.querySelector("[data-more-findings]");
    const pageNumber = pages?.querySelector("input");
    const size = 50;
    let matches = [], start = 0, all = false;
    const texts = new WeakMap();
    function contains(row,term) {
      if (!term) return true;
      if (/^fnd-\d{6,}$/.test(term)) return row.dataset.findingId.toLowerCase() === term;
      if (!texts.has(row)) texts.set(row,Array.from(row.cells,c=>c.textContent).join(" ").toLowerCase().replace(/\s+/g," "));
      return texts.get(row).includes(term);
    }
    function display(focus = false) {
      if (!pages || !search) return;
      const end = all ? matches.length : Math.min(start+size,matches.length);
      for (let i=0;i<matches.length;i++) {
        const hidden = i < start || i >= end;
        if (matches[i].hidden !== hidden) matches[i].hidden = hidden;
      }
      pages.hidden = matches.length <= size;
      more.hidden = end >= matches.length;
      pages.querySelector("[data-prev]").disabled = !start;
      pages.querySelector("[data-next]").disabled = more.hidden;
      pageNumber.value = String(1+start/size);
      pageNumber.max = String(all ? 1 : Math.max(1,Math.ceil(matches.length/size)));
      pageNumber.disabled = pages.querySelector('[type="submit"]').disabled = all;
      pages.querySelector("[data-total-pages]").textContent = "of " + pageNumber.max;
      pages.querySelector("[data-toggle-all]").textContent = all ? "Show 50 per page" : "Show all";
      search.querySelector('[role="status"]').textContent = !end ? "No matching findings." :
        (start+1)+"–"+end+" of "+matches.length+" matching "+(matches.length===1 ? "finding" : "findings");
      if (focus) matches[start]?.querySelector("a").focus();
    }
    function move(index) {
      if (index < 0 || index >= matches.length || !Number.isSafeInteger(index)) return;
      start = index;
      display(true);
    }
    if (search && pages) {
      search.hidden = false;
      input.addEventListener("input", update);
      search.querySelector("[data-reset-search]").addEventListener("click", () => {
        input.value = "";
        update();
        input.focus();
      });
      pages.querySelector("[data-prev]").addEventListener("click",()=>move(start-size));
      pages.querySelector("[data-next]").addEventListener("click",()=>move(start+size));
      more.addEventListener("click",()=>move(start+size));
      pages.addEventListener("submit",event=>{
        event.preventDefault();
        const n = Number(pageNumber.value);
        if (!all && Number.isSafeInteger(n)) move((n-1)*size);
      });
      pages.querySelector("[data-toggle-all]").addEventListener("click",()=>{
        all = !all;
        move(0);
      });
      table.addEventListener("click",event=>{
        const link = event.target.closest("a[href]");
        const row = link?.closest("[data-finding-id]");
        if (!row || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
        const finding = {id:row.dataset.findingId,href:link.getAttribute("href"),all};
        try { history.replaceState({...history.state,finding},""); } catch { /* Ordinary navigation still works. */ }
      });
    }

    function apply(invalid, saved) {
      const active = selects.filter(sel => sel.value);
      const number = pull.value.trim().replace(/^#/,"");
      const malformed = pull.value.trim() && !valid(number);
      if (number) active.push({name:"pr",value:number});
      note.hidden = !pull.value.trim();
      const term = input?.value.trim().toLowerCase().replace(/\s+/g," ") || "";
      if (search) search.querySelector("[data-reset-search]").hidden = !input.value;
      if (tags) {
        tags.replaceChildren();
        for (const sel of active) {
          const label = sel.name === "pr" ? "PR #" + number :
            sel.labels[0].querySelector("span").textContent + " · " + sel.selectedOptions[0].textContent;
          const remove = document.createElement("button");
          remove.type = "button";
          remove.textContent = label + " ×";
          remove.setAttribute("aria-label", "Remove " + label);
          remove.addEventListener("click", () => {
            (sel.name === "pr" ? pull : sel).value = "";
            update();
            (tags.firstElementChild || input).focus();
          });
          tags.append(remove);
        }
      }
      matches = [];
      for (const row of rows) {
        const match = !invalid && !malformed && active.every(sel =>
          (row.getAttribute("data-" + sel.name) || "").split(" ").includes(sel.value)) && contains(row,term);
        if (match) matches.push(row);
        else row.hidden = true;
        if (!pages && match) row.hidden = false;
      }
      const index = saved ? matches.findIndex(row=>row.dataset.findingId === saved.id) : -1;
      all = saved?.all === true && matches.length > size;
      start = index >= 0 && !all ? Math.floor(index/size)*size : 0;
      display();
      if (search && !term && !active.length && !invalid && !malformed && rows.length <= size) {
        search.querySelector('[role="status"]').textContent = "";
      }
      if (saved && search) {
        const target = index < 0 ? input : [...matches[index].querySelectorAll("a")].find(a=>a.getAttribute("href")===saved.href)
          ?? matches[index].querySelector("a");
        if (index < 0) search.querySelector('[role="status"]').textContent += " The previous finding is no longer in these results.";
        target.focus({preventScroll:true});
        requestAnimationFrame(()=>{ if (document.activeElement===target) target.scrollIntoView({block:"center"}); });
      }
      if (search && (invalid || malformed)) search.querySelector('[role="status"]').textContent =
        invalid ? "A linked filter is unavailable." : "Check the PR number in filters.";
      const count = matches.length + " of " + rows.length + (matches.length > size && pages && !all ? " match" : " shown");
      out.textContent = invalid ? "A linked filter is unavailable. Change or clear the filters to see results." :
        malformed ? "Enter a positive PR number, for example #123." : count;
      summary.textContent = invalid || malformed ? " · Filter unavailable" :
        active.length ? " · " + active.length + " active · " + count : "";
    }

    function restore() {
      const linked = location.hash.startsWith(prefix);
      const params = new URLSearchParams(linked ? location.hash.slice(prefix.length) : "");
      // Never silently broaden a shared view if a finder or target disappears.
      let invalid = false;
      for (const sel of selects) {
        const value = params.get(sel.name) || "";
        sel.value = value;
        if (sel.value !== value || params.getAll(sel.name).length > 1) invalid = true;
        params.delete(sel.name);
      }
      const number = params.get("pr");
      if (number !== null && (!valid(number) || params.getAll("pr").length !== 1)) invalid = true;
      pull.value = number && valid(number) ? number : "";
      params.delete("pr");
      if (input) {
        const q = params.get("q") || "";
        if (q.length > 160 || params.getAll("q").length > 1 || /[\r\n]/.test(q)) invalid = true;
        input.value = q.slice(0,160);
        params.delete("q");
      }
      if (linked && (invalid || number !== null || selects.some(sel=>sel.value) || !params.keys().next().done)) fold.open = true;
      const saved = search && history.state?.finding;
      if (saved) {
        const state = {...history.state};
        delete state.finding;
        try { history.replaceState(state,""); } catch { /* Restore even if cleanup failed. */ }
      }
      apply(invalid || !params.keys().next().done,saved);
    }

    function update() {
      const params = new URLSearchParams();
      for (const sel of selects) if (sel.value) params.set(sel.name, sel.value);
      const number = pull.value.trim().replace(/^#/,"");
      if (pull.value.trim()) params.set("pr",valid(number) ? number : "invalid");
      if (input?.value.trim()) params.set("q",input.value.trim());
      const query = params.toString();
      apply(false);
      try { history.replaceState(history.state, "", location.pathname + location.search + (query ? prefix + query : "")); }
      catch { /* Filtering still works if browser history updates are limited. */ }
    }

    pull.addEventListener("input", update);
    form.addEventListener("change", update);
    form.addEventListener("submit", event => { event.preventDefault(); update(); });
    form.querySelector("[data-clear-filters]").addEventListener("click", () => {
      pull.value = "";
      if (input) input.value = "";
      for (const sel of selects) sel.value = "";
      update();
    });
    window.addEventListener("hashchange", restore);
    window.addEventListener("pageshow", event => { if (event.persisted) restore(); });
    restore();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
