(() => {
  const atlas = document.querySelector("[data-atlas]");
  if (!atlas) return;
  const svg = atlas.querySelector(".atlas-space svg");
  const picker = atlas.querySelector("#map-picker");
  const details = atlas.querySelectorAll("[data-detail]");
  const nodes = [...svg.querySelectorAll("[data-node]")];
  const edges = [...svg.querySelectorAll("path[data-from]")];
  const byLine = new Map(edges.map(edge => [edge.id,edge]));
  const offset = picker.querySelector("optgroup").children.length;
  const reader = atlas.querySelector("[aria-live]");
  const connection = reader.querySelector("[data-connection]");
  // HTML and scripts have different cache lifetimes. Keep node navigation
  // working while the previous layout or script is still in a visitor's cache.
  atlas.classList.toggle("has-tracing",!!connection);
  const focusKey = index => details[index].querySelector("[data-focus]").dataset.focus;
  const sourceIndex = edge => Number(edge.dataset.to) + offset;
  const topicIndex = edge => Number(edge.dataset.from);
  const edgeFor = (a,b) => edges.find(e => topicIndex(e) === Math.min(a,b) && sourceIndex(e) === Math.max(a,b));
  const reviewTopics = atlas.querySelectorAll("[data-review-topic]");
  function highlightTopic(index) {
    for (const link of reviewTopics) {
      if (Number(link.dataset.reviewTopic) === index) link.setAttribute("aria-current","true");
      else link.removeAttribute("aria-current");
    }
  }
  let previous;
  function closeConnection() {
    if (!connection) return;
    connection.hidden = true;
    picker.hidden = false;
    svg.classList.remove("inspecting");
    previous = null;
  }
  // A deferred publication must not reset a view the reader has changed.
  let mapInteracted = false;
  function select(index, focus = false) {
    mapInteracted = true;
    closeConnection();
    empty.hidden = hint.hidden = true;
    trace(-1);
    picker.selectedIndex = index;
    highlightTopic(index);
    if (picker.options[index]?.hidden) clearSearch();
    details.forEach((element,i) => { element.hidden = i !== index; });
    const lit = new Set([index]);
    for (const edge of edges) {
      const from = Number(edge.dataset.from), to = Number(edge.dataset.to) + offset;
      const match = index === from || index === to;
      edge.classList.toggle("lit", match);
      if (match) { lit.add(from); lit.add(to); }
    }
    nodes.forEach((node,i) => {
      node.classList.toggle("lit", lit.has(i));
      node.classList.toggle("selected", index === i);
    });
    readout.textContent = picker.options[index].text;
    showResults();
    updateStepper();
    reader.scrollTop = 0;
    labelFiles();
    if (focus) picker.focus();
  }
  picker.addEventListener("change", () => { select(picker.selectedIndex); centerSelection(); });
  reader.addEventListener("click", event => {
    const button = event.target.closest("[data-go]");
    if (button) { select(Number(button.dataset.go), true); centerSelection(); }
    const traceButton = event.target.closest("[data-trace]");
    if (traceButton) inspect(edgeFor(picker.selectedIndex,related(traceButton)),traceButton);
  });
  const search = atlas.querySelector('input[type="search"]');
  const clearTerm = atlas.querySelector("[data-clear-search]");
  const browse = atlas.querySelector("[data-browse-count]");
  const recorded = atlas.querySelector("[data-show-records]");
  const onlyAuthor = atlas.querySelector("[data-show-author]");
  const authorFilter = atlas.querySelector("[data-author-filter]");
  let highlights = new Set();
  let updateAuthorLink;
  const readout = atlas.querySelector(".atlas-readout");
  const hint = atlas.querySelector(".atlas-hint");
  const space = atlas.querySelector(".atlas-space");
  const resultPosition = atlas.querySelector("[data-result-position]");
  const resultPrev = atlas.querySelector("[data-result-prev]");
  const resultNext = atlas.querySelector("[data-result-next]");
  const matches = () => nodes.map((_,i) => i).filter(i => !picker.options[i].hidden);
  function showResults() {
    updateAuthorLink?.();
    if (!resultPosition) return;
    const visible = matches();
    if (clearTerm) clearTerm.hidden = !search.value;
    if (browse) {
      picker.disabled = !visible.length;
      browse.textContent = visible.length === nodes.length ? "Browse all " + nodes.length :
        visible.length ? "Browse " + visible.length + (visible.length === 1 ? " match" : " matches") : "0 matches";
    }
    const pos = visible.indexOf(picker.selectedIndex);
    resultPrev.hidden = resultNext.hidden = pos < 0 || visible.length < 2;
    resultPosition.hidden = pos < 0;
    resultPosition.textContent = pos < 0 ? "" : (pos+1) + " of " + visible.length + (onlyAuthor?.checked ? " · Highlights" : "");
  }
  function stepResult(direction) {
    const visible = matches();
    const pos = visible.indexOf(picker.selectedIndex);
    if (pos < 0 || visible.length < 2) return;
    select(visible[(pos + direction + visible.length) % visible.length]);
    centerSelection();
  }
  resultPrev?.addEventListener("click", () => stepResult(-1));
  resultNext?.addEventListener("click", () => stepResult(1));
  function clearSearch() {
    search.value = "";
    if (recorded) recorded.checked = false;
    if (onlyAuthor) onlyAuthor.checked = false;
    svg.classList.remove("with-records","with-author");
    for (const option of picker.options) option.hidden = false;
  }
  function filter(preferred) {
    mapInteracted = true;
    closeConnection();
    const terms = search.value.toLowerCase().trim().split(/\s+/);
    svg.classList.toggle("with-records", !!recorded?.checked);
    svg.classList.toggle("with-author", !!onlyAuthor?.checked);
    for (const option of picker.options) {
      const index = option.index;
      // E1 and X1 on the graph are spelled out in the native picker.
      const short = index < offset ? nodes[index].querySelector("text").textContent : "";
      const title = (option.text + " " + focusKey(index) + " " + short).toLowerCase();
      option.hidden = !terms.every(term => title.includes(term)) ||
        (!!recorded?.checked && !nodes[index].hasAttribute("data-records")) ||
        (!!onlyAuthor?.checked && !highlights.has(index));
    }
    const match = Number.isInteger(preferred) && picker.options[preferred] && !picker.options[preferred].hidden
      ? preferred : [...picker.options].findIndex(o => !o.hidden);
    if (match >= 0) { select(match); centerSelection(); }
    else {
      picker.selectedIndex = -1;
      highlightTopic(-1);
      updateStepper();
      readout.textContent = "";
      showResults();
      for (const element of [...nodes,...edges]) element.classList.remove("selected","lit");
      details.forEach(el => { el.hidden = true; });
      empty.textContent = onlyAuthor?.checked ? "No matching highlights. Clear the search or turn off the contributor filter." : "No matches. Try Lean or EVM.";
      reader.prepend(empty);
    }
    empty.hidden = match >= 0;
  }
  search.addEventListener("input", filter);
  function resetTerm() {
    search.value = "";
    filter(picker.selectedIndex);
    search.focus({preventScroll:true});
  }
  clearTerm?.addEventListener("click", resetTerm);
  search.addEventListener("keydown", event => {
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === "Escape" && search.value) {
      event.preventDefault();
      resetTerm();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      stepResult(event.key === "ArrowDown" ? 1 : -1);
    } else if (event.key === "Enter" && picker.selectedIndex >= 0) {
      event.preventDefault();
      details[picker.selectedIndex].querySelector("h3")?.focus();
    }
  });
  recorded?.addEventListener("change", filter);
  onlyAuthor?.addEventListener("change", () => filter(picker.selectedIndex));
  const empty = document.createElement("p");
  empty.textContent = "No matches. Try Lean or EVM.";
  function related(button) {
    return Number(button.closest(".atlas-relation")?.querySelector("[data-go]").dataset.go);
  }
  function pairName(edge) {
    return nodes[topicIndex(edge)].querySelector("text").textContent + " ↔ " + focusKey(sourceIndex(edge));
  }
  function inspect(edge,button) {
    if (!connection || !edge) return;
    const topic = topicIndex(edge), file = sourceIndex(edge);
    highlightTopic(topic);
    if (!previous) previous = {index:picker.selectedIndex, x,y,scale, button, scroll:reader.scrollTop};
    hint.hidden = empty.hidden = true;
    trace(-1);
    picker.hidden = true;
    picker.selectedIndex = -1;
    updateStepper();
    for (const detail of details) detail.hidden = true;
    svg.classList.add("inspecting");
    for (const line of edges) line.classList.toggle("lit",line === edge);
    nodes.forEach((node,i) => {
      node.classList.toggle("lit",i === topic || i === file);
      node.classList.toggle("selected",i === file);
    });
    const inCard = name => connection.querySelector("[data-"+name+"]");
    const name = pairName(edge);
    readout.textContent = name;
    showResults();
    const title = inCard("connection-title");
    const short = nodes[topic].querySelector("text").textContent;
    title.textContent = "Why this file matters to " + short;
    const topicButton = inCard("open-topic"), fileButton = inCard("open-file");
    topicButton.querySelector("span").textContent = picker.options[topic].text;
    fileButton.querySelector("span").textContent = focusKey(file);
    const fileCount = details[topic].querySelectorAll("[data-go]").length;
    const topicCount = details[file].querySelectorAll("[data-go]").length;
    const citations = Number(nodes[file].dataset.records || 0);
    topicButton.querySelector("small").textContent = "View question · " + fileCount + (fileCount === 1 ? " pinned file" : " pinned files") + " →";
    fileButton.querySelector("small").textContent = "View file · " + topicCount + (topicCount === 1 ? " question" : " questions") +
      " · " + citations + (citations === 1 ? " record" : " records") + " →";
    topicButton.onclick = () => { select(topic,true); centerSelection(); };
    fileButton.onclick = () => { select(file,true); centerSelection(); };
    const rows = reader.querySelector('template[data-matches="'+edge.id+'"]')?.content;
    const records = inCard("connection-records");
    records.replaceChildren();
    if (rows) {
      records.append(rows.cloneNode(true));
      const more = records.querySelector("[data-more-matches]");
      if (more) {
        let matches;
        more.addEventListener("click", async () => {
          if (more.getAttribute("aria-disabled") === "true") return;
          const publications = await loadIndex(more);
          if (!publications || !more.isConnected) return;
          matches ??= publications.filter(row => row.nodes.includes(topic) && row.nodes.includes(file));
          const list = records.querySelector("ol");
          const start = list.children.length;
          for (const row of matches.slice(start,start+5)) {
            const item = document.createElement("li");
            const link = document.createElement("a");
            link.href = row.href;
            link.textContent = row.id + " · " + row.title;
            item.append(link);
            list.append(item);
          }
          if (document.activeElement === more) list.children[start]?.querySelector("a").focus();
          more.hidden = list.children.length >= matches.length;
          more.textContent = "Show more · " + list.children.length + " of " + matches.length;
        });
      }
    }
    inCard("connection-summary").textContent = short + " lists this revision in its review scope. " +
      (rows ? "These records cite the file and credit this task." : !citations ? "No published records cite this revision yet." :
        citations === 1 ? "One record cites the file without crediting this task." :
        "None of the records citing this file credits this task.");
    inCard("connection-question").href = details[topic].querySelector("[data-assessment]").href;
    inCard("connection-source").href = details[file].querySelector("[data-source]").href;
    inCard("connection-url").href = "/fleet/?focus="+encodeURIComponent(focusKey(topic))+"&file="+encodeURIComponent(focusKey(file))+"#map";
    connection.hidden = false;
    reader.scrollTop = 0;
    if (button) title.focus();
    const a = nodes[topic].transform.baseVal.getItem(0).matrix;
    const b = nodes[file].transform.baseVal.getItem(0).matrix;
    x = (a.e+b.e)/2;
    y = (a.f+b.f)/2;
    const span = Math.max(Math.abs(a.e-b.e),Math.abs(a.f-b.f));
    move(0,0,Math.min(3,410/(span+50))/scale);
    labelFiles();
  }
  function back() {
    if (!previous) return;
    const view = previous;
    if (view.index < 0) filter();
    else select(view.index);
    x = view.x;
    y = view.y;
    move(0,0,view.scale/scale);
    reader.scrollTop = view.scroll;
    (view.button || picker).focus();
  }
  connection?.querySelector("[data-return]").addEventListener("click",back);
  connection?.addEventListener("keydown", event => { if (event.key === "Escape") back(); });
  svg.addEventListener("pointerover", event => {
    const line = byLine.get(event.target.dataset.hit);
    if (line && event.pointerType !== "touch" && !pointers.size) {
      hint.textContent = pairName(line);
      hint.hidden = false;
      trace(-1,line);
      return;
    }
    const node = event.target.closest("[data-node]");
    hint.hidden = !node || node.classList.contains("selected") || event.pointerType === "touch";
    trace(hint.hidden ? -1 : Number(node.dataset.node));
    if (!hint.hidden) hint.textContent = picker.options[Number(node.dataset.node)].text;
  });
  function trace(index,line) {
    for (const edge of edges) {
      edge.classList.toggle("traced", line ? edge === line : topicIndex(edge) === index || sourceIndex(edge) === index);
    }
  }
  svg.addEventListener("pointerleave", () => { hint.hidden = true; trace(-1); });
  reader.addEventListener("focusin", event => trace(-1,edgeFor(picker.selectedIndex,related(event.target))));
  const frame = atlas.querySelector(".atlas-frame");
  const expand = atlas.querySelector("[data-expand]");
  if (document.fullscreenEnabled && frame.requestFullscreen) {
    expand.hidden = false;
    expand.addEventListener("click", async () => {
      try {
        if (document.fullscreenElement === frame) await document.exitFullscreen();
        else await frame.requestFullscreen();
      } catch { expand.hidden = true; }
    });
    document.addEventListener("fullscreenchange", () => {
      expand.textContent = document.fullscreenElement === frame ? "Exit" : "Expand";
    });
  }
  // Match only the 15 topic IDs rendered in this build. The fleet validates and
  // shares one board response across the roster, notes and map.
  const activity = atlas.querySelector("[data-map-activity]");
  // Reserve the activity strip while the first board request is in flight.
  if (activity) activity.hidden = false;
  const jumps = atlas.querySelectorAll("[data-map-jump]");
  // Keep the published topic order stable even when the roster changes.
  // Counts include unnamed assignments. Never advance on a background refresh.
  const stepper = atlas.querySelector("[data-active-topics]");
  const readTopic = stepper?.querySelector("[data-active-read]");
  const stepPosition = stepper?.querySelector("[data-active-position]");
  let activeTopics = [], returnHeading;
  function visibleTopics() {
    return activeTopics.filter(topic => !picker.options[topic.index].hidden);
  }
  function updateStepper() {
    if (!stepper) return;
    const visible = visibleTopics();
    const pos = visible.findIndex(topic => topic.index === picker.selectedIndex);
    const selected = visible[pos];
    if ((!visible.length && stepper.contains(document.activeElement)) ||
        (!selected && document.activeElement === readTopic)) space.focus({preventScroll:true});
    stepper.hidden = !visible.length;
    readTopic.hidden = !selected;
    const count = visible.length + (visible.length === 1 ? " active topic" : " active topics");
    const text = selected ? topicName(selected.index) + " · " + (pos+1) + " of " + count + " · " + assignments(selected.active) : count;
    if (stepPosition.textContent !== text) stepPosition.textContent = text;
    if (selected) readTopic.textContent = "Read " + topicName(selected.index) + " ↓";
  }
  function stepTopic(direction) {
    const visible = visibleTopics();
    if (!visible.length) return;
    const current = picker.selectedIndex;
    const next = direction > 0
      ? visible.find(topic => topic.index > current) ?? visible[0]
      : visible.findLast(topic => topic.index < current) ?? visible.at(-1);
    select(next.index);
    const pos = nodes[next.index].transform.baseVal.getItem(0).matrix;
    x = pos.e;
    y = pos.f;
    move(0,0,Math.max(1,2.4/scale));
  }
  stepper?.querySelector("[data-active-prev]").addEventListener("click", () => stepTopic(-1));
  stepper?.querySelector("[data-active-next]").addEventListener("click", () => stepTopic(1));
  readTopic?.addEventListener("click", () => {
    if (readTopic.hidden || picker.selectedIndex < 0) return;
    returnHeading = details[picker.selectedIndex].querySelector("h3");
    returnHeading.focus();
  });
  reader.addEventListener("focusout", event => {
    trace(-1);
    if (event.target === returnHeading) returnHeading = null;
  });
  function selectAfterReset(index, authorOnly = false) {
    clearSearch();
    if (authorOnly && onlyAuthor) {
      onlyAuthor.checked = true;
      filter(index);
    } else select(index);
  }
  function zoomToNode(index, authorOnly = false) {
    selectAfterReset(index,authorOnly);
    move(0,0,2.4/scale);
    centerSelection();
    space.focus({preventScroll:true});
    (group?.open ? svg : space).scrollIntoView({block:"center"});
  }
  for (const link of reviewTopics) {
    link.addEventListener("click", event => {
      if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      zoomToNode(Number(link.dataset.reviewTopic));
    });
  }
  for (const jump of jumps) {
    jump.addEventListener("click", () => zoomToNode(Number(jump.dataset.mapJump)));
  }
  const quiet = atlas.querySelector("[data-quiet-topics]");
  const quietRows = atlas.querySelectorAll("[data-quiet-topic]");
  for (const row of quietRows) {
    row.querySelector("button").addEventListener("click", () => zoomToNode(Number(row.dataset.quietTopic)));
  }
  function showQuietTopics(byId, pool) {
    if (!quietRows.length) return;
    let count = 0, lostFocus = false;
    quiet.querySelector("[data-quiet-scope]").textContent = pool
      ? "These topics have space in the automatic assignment pool."
      : "Occupancy only. Paused or scheduled topics may appear here.";
    for (const row of quietRows) {
      const task = byId.get(nodes[Number(row.dataset.quietTopic)].dataset.topic);
      // The public roster can omit names and older boards can omit slot data.
      const show = task?.state === "open" && task.active === 0 &&
        (pool === undefined || pool?.has(task.id) === true) &&
        Number.isSafeInteger(task.slots) && task.slots >= 0 &&
        Number.isSafeInteger(task.fulfilled) && task.fulfilled >= 0 &&
        (task.slots === 0 || task.fulfilled < task.slots);
      if (!show && row.contains(document.activeElement)) lostFocus = true;
      row.hidden = !show;
      if (!show) continue;
      count++;
      const free = pool?.get(task.id) ?? task.slots - task.fulfilled;
      const limit = task.slots === 0 ? "No slot limit" : free + (free === 1 ? " free slot" : " free slots");
      row.querySelector("[data-quiet-count]").textContent = limit + " · " + task.fulfilled + " submitted";
    }
    if (!count && (lostFocus || quiet.contains(document.activeElement))) space.focus({preventScroll:true});
    else if (lostFocus) quiet.querySelector("summary").focus({preventScroll:true});
    quiet.hidden = count === 0;
    quiet.querySelector("[data-quiet-total]").textContent = count + (count === 1 ? " topic" : " topics");
  }
  // Historical starts are independent of live polling and author credit.
  for (const week of atlas.querySelectorAll("[data-map-week]")) {
    const days = [...week.querySelectorAll("[data-map-day]")];
    const panels = [...week.querySelectorAll("[data-day-panel]")];
    const date = atlas.querySelector("[data-history-date]");
    if (!days.length || days.length !== panels.length || !date) continue;
    let selected = panels.findLastIndex(panel => panel.querySelector("[data-week-zoom]"));
    if (selected < 0) continue;
    function displayDay(index) {
      selected = index;
      const panel = panels[index];
      days.forEach((day,i) => day.setAttribute("aria-pressed",String(index === i)));
      panels.forEach((row,i) => row.hidden = i !== index);
      const marked = new Set([...panel.querySelectorAll("[data-week-zoom]")].map(b => Number(b.dataset.weekZoom)));
      nodes.forEach((node,i) => node.classList.toggle("started",week.open && marked.has(i)));
      week.querySelector("[data-day-status]").textContent = panel.dataset.summary;
      date.hidden = !week.open;
      date.textContent = "Task starts · " + panel.dataset.summary;
    }
    days.forEach((day,i) => day.addEventListener("click",() => displayDay(i)));
    for (const button of week.querySelectorAll("[data-week-zoom]")) {
      button.addEventListener("click",() => zoomToNode(Number(button.dataset.weekZoom)));
    }
    week.addEventListener("toggle",() => displayDay(selected));
    week.hidden = false;
    const dateKey = new URLSearchParams(location.search).get("day");
    const requested = dateKey ? days.findIndex(day => day.dataset.date === dateKey) : -1;
    if (requested >= 0) week.open = true;
    displayDay(requested >= 0 ? requested : selected);
  }
  const panel = atlas.querySelector("[data-map-arrivals]");
  const nextAccount = panel?.querySelector("[data-arrival-next]");
  const prevAccount = panel?.querySelector("[data-arrival-prev]");
  const zoom = panel?.querySelector("[data-arrival-zoom]");
  const handle = panel?.querySelector("[data-arrival-handle]");
  const announcement = panel?.querySelector("[data-arrival-status]");
  const query = panel?.querySelector("[data-arrival-query]");
  const clear = panel?.querySelector("[data-arrival-clear]");
  const controls = panel?.querySelector("[data-arrival-controls]");
  const filters = panel?.querySelector("[data-arrival-filters]");
  const allAccounts = panel?.querySelector("[data-arrival-all]");
  const recentAccounts = panel?.querySelector("[data-arrival-recent]");
  const firstAccounts = panel?.querySelector("[data-arrival-first]");
  const firstNote = panel?.querySelector("[data-arrival-first-note]");
  const topicScope = panel?.querySelector("[data-arrival-scope-topic]");
  const scopedTopic = () => topicScope?.value ? Number(topicScope.value) : null;
  const primaryTopic = person => scopedTopic() ?? person.origin ?? person.index;
  let mode = "all";
  const caption = panel?.querySelector("[data-arrival-caption]");
  const elsewhere = panel?.querySelector("[data-arrival-elsewhere]");
  // Only names from the current public board may become participant links.
  const publicNames = new Map();
  let freshBoard = false;
  const moreTopics = panel?.querySelector("[data-arrival-topics]");
  const fitTopics = panel?.querySelector("[data-arrival-fit]");
  let fittedAccount;
  const topicButtons = atlas.querySelectorAll("[data-arrival-topic]");
  const topicName = index => nodes[index].querySelector("text").textContent;
  let roster = [], accounts = [], position = 0;
  // Keep the roster fragment and its return path intact. No handle is sent
  // with the board request or added to the page's query string.
  const followMap = query && document.querySelector("[data-follow-map]");
  function followedAccount() {
    const key = /^#participant=([\w-]{1,39})$/.exec(location.hash)?.[1].toLowerCase();
    return key && roster.find(a => a.key === key);
  }
  function updateShortcut() {
    if (!followMap) return;
    const person = followedAccount();
    if (!person && document.activeElement === followMap) document.querySelector("[data-fleet-view]")?.focus({preventScroll:true});
    followMap.hidden = !person;
    if (person) followMap.textContent = "Show " + person.topics.length + (person.topics.length === 1 ? " topic" : " topics") + " on map";
  }
  if (followMap) {
    window.addEventListener("hashchange", updateShortcut);
    followMap.addEventListener("click", () => {
      const person = followedAccount();
      if (!person) return;
      mode = "all";
      if (topicScope) topicScope.value = "";
      query.value = "@" + person.login;
      filterAccounts(false,true);
      frameAccount(person);
    });
  }
  // Fit the full set in the square SVG viewBox, including the outer rings.
  // Only an explicit action moves the camera. Polls update highlights in place.
  function frameAccount(person) {
    if (person.topics.length === 1) return zoomToNode(person.index);
    fittedAccount = person.key;
    showAccount();
    clearSearch();
    select(person.topics.includes(picker.selectedIndex) ? picker.selectedIndex : primaryTopic(person));
    frameNodes(person.topics);
    announcement.textContent = "Showing all " + person.topics.length + " topics for @" + person.login;
  }
  function frameNodes(indices) {
    const points = indices.map(i => nodes[i].transform.baseVal.getItem(0).matrix);
    const xs = points.map(p => p.e), ys = points.map(p => p.f);
    const left = Math.min(...xs), right = Math.max(...xs);
    const top = Math.min(...ys), bottom = Math.max(...ys);
    x = (left + right) / 2;
    y = (top + bottom) / 2;
    const span = Math.max(right - left, bottom - top) + 2 * 40;
    move(0,0,Math.min(2.4,540 / span) / scale);
    space.focus({preventScroll:true});
    (group?.open ? svg : space).scrollIntoView({block:"center"});
  }
  fitTopics?.addEventListener("click", () => {
    if (accounts[position]) frameAccount(accounts[position]);
  });
  function filterAccounts(retain, announce = false) {
    if (!retain) fittedAccount = undefined;
    const current = accounts[position];
    const term = query?.value.trim().toLowerCase() || "";
    const exact = term.startsWith("@");
    const key = exact ? term.slice(1) : term;
    const topic = scopedTopic();
    if (topicScope) topicScope.hidden = false;
    const scoped = topic === null ? roster : roster.filter(a => a.topics.includes(topic));
    const matches = !term ? scoped : scoped.filter(a => exact ? a.key === key : a.key.includes(key));
    const arrivals = matches.filter(a => a.at);
    const first = arrivals.filter(a => a.first);
    accounts = mode === "first" ? first : mode === "recent" ? arrivals : matches;
    if (filters) {
      // Keep the way back visible when the last arrival expires or the search misses.
      filters.hidden = mode === "all" && !roster[0]?.at && !filters.contains(document.activeElement);
      allAccounts.textContent = "All active · " + matches.length;
      recentAccounts.textContent = "Recent arrivals · " + arrivals.length;
      allAccounts.setAttribute("aria-pressed", String(mode === "all"));
      recentAccounts.setAttribute("aria-pressed", String(mode === "recent"));
      if (firstAccounts) {
        firstAccounts.hidden = mode !== "first" && !roster.some(a => a.first);
        firstAccounts.textContent = "First tasks · " + first.length;
        firstAccounts.setAttribute("aria-pressed", String(mode === "first"));
      }
      if (firstNote) firstNote.hidden = mode !== "first";
    }
    position = retain && current ? accounts.findIndex(a => a.key === current.key) : -1;
    if (position < 0) position = term ? Math.max(0, accounts.findIndex(a => a.key === key)) : 0;
    showAccount();
    if (announce) announcement.textContent = accounts.length ? handle.textContent + " · " +
      (position + 1) + " of " + accounts.length + " matches" : caption.textContent;
  }
  for (const [button,filter] of [[allAccounts,"all"],[recentAccounts,"recent"],[firstAccounts,"first"]]) {
    button?.addEventListener("click", () => {
      mode = filter;
      filterAccounts(false,true);
    });
  }
  topicScope?.addEventListener("change", () => filterAccounts(false,true));
  query?.addEventListener("input", () => filterAccounts(false,true));
  clear?.addEventListener("click", () => {
    query.value = "";
    query.focus({preventScroll:true});
    filterAccounts(false);
    announcement.textContent = mode === "first" ? "Showing " + accounts.length + " first tasks" :
      mode === "recent" ? "Showing " + accounts.length + " recent arrivals" :
      "Showing " + accounts.length + " mapped accounts";
  });
  for (const button of topicButtons) {
    button.addEventListener("click", () => zoomToNode(Number(button.dataset.arrivalTopic)));
  }
  // Reuse a bounded set of controls for the same filtered, deduplicated
  // accounts as the single-person picker. Polling must never move the camera.
  const cards = [...atlas.querySelectorAll("[data-map-person]")];
  const group = panel?.querySelector("[data-arrival-group]");
  const jump = group?.querySelector("[data-group-jump]");
  const pageInput = group?.querySelector("[data-group-page]");
  const last = group?.querySelector("[data-group-last]");
  const lastGroup = () => Math.floor((accounts.length-1)/cards.length)*cards.length;
  const groupStart = () => Math.floor(position/cards.length)*cards.length;
  function showGroup() {
    if (!group || !cards.length) return;
    const active = document.activeElement;
    const focusedKey = cards.includes(active) ? active.dataset.account : null;
    // A refresh can shrink the list and hide the active control before
    // focus is restored. Capture its location before changing visibility.
    const inside = group.contains(active);
    group.hidden = accounts.length < 2;
    const start = groupStart();
    const end = Math.min(start+cards.length,accounts.length);
    group.querySelector("[data-group-range]").textContent = accounts.length ? (start+1)+"–"+end+" of "+accounts.length : "";
    const pages = group.querySelector("[data-group-pages]");
    pages.hidden = accounts.length <= cards.length;
    group.querySelector("[data-group-prev]").disabled = group.querySelector("[data-group-start]").disabled = !start;
    group.querySelector("[data-group-next]").disabled = end === accounts.length;
    if (last) {
      last.hidden = false;
      last.disabled = end === accounts.length;
    }
    if (jump && pageInput) {
      jump.hidden = false;
      const total = Math.max(1,Math.ceil(accounts.length/cards.length));
      pageInput.max = String(total);
      group.querySelector("[data-group-total]").textContent = "of " + total;
      if (pages.hidden || !jump.contains(active)) pageInput.value = String(1 + start/cards.length);
    }
    for (const [i,card] of cards.entries()) {
      const person = group.hidden ? undefined : accounts[start+i];
      card.hidden = !person;
      card.dataset.account = person?.key ?? "";
      card.setAttribute("aria-current",String(!!person && position === start+i));
      card.querySelector("strong").textContent = person ? "@" + person.login : "";
      card.querySelector("span").textContent = person ? topicName(primaryTopic(person)) +
        (person.topics.length > 1 ? " + " + (person.topics.length-1) + " more" : "") : "";
      card.querySelector("small").textContent = !person ? "" : person.at ?
        (person.first ? "First task · " : "Seen · ") + new Date(person.at).toISOString().slice(11,16) : "Active";
    }
    if (inside) {
      const same = focusedKey && cards.find(card => card.dataset.account === focusedKey);
      if (group.hidden) (accounts.length ? handle : query).focus({preventScroll:true});
      else if (focusedKey) (same || group.querySelector("summary")).focus({preventScroll:true});
      else if (pages.contains(active) && (pages.hidden || active.disabled)) cards[0].focus({preventScroll:true});
    }
  }
  for (const [i,card] of cards.entries()) {
    card.addEventListener("click", () => {
      const index = groupStart()+i;
      const person = accounts[index];
      if (!person || person.key !== card.dataset.account) return;
      position = index;
      fittedAccount = person.key;
      if (person.topics.length > 1) return frameAccount(person);
      showAccount();
      zoomToNode(person.index);
      announcement.textContent = "Showing " + topicName(person.index) + " for @" + person.login;
    });
  }
  if (group && cards.length) {
    function moveGroup(index) {
      if (!Number.isSafeInteger(index) || !accounts[index]) return;
      position = index;
      fittedAccount = undefined;
      if (pageInput) pageInput.value = String(1 + index/cards.length);
      showAccount();
      cards[0].focus();
      announcement.textContent = group.querySelector("[data-group-range]").textContent + " participants";
    }
    for (const [name,target] of [
      ["start",()=>0], ["prev",()=>groupStart()-cards.length],
      ["next",()=>groupStart()+cards.length], ["last",lastGroup],
    ]) {
      group.querySelector("[data-group-"+name+"]")?.addEventListener("click", () => moveGroup(target()));
    }
    jump?.addEventListener("submit",event => {
      event.preventDefault();
      const page = Number(pageInput.value);
      if (Number.isSafeInteger(page)) moveGroup((page-1)*cards.length);
    });
  }
  function showAccount() {
    if (!panel) return;
    const person = accounts[position];
    if (person?.key !== fittedAccount) fittedAccount = undefined;
    const searching = !!fittedAccount || !!query?.value.trim() || scopedTopic() !== null || mode === "first";
    announcement.textContent = "";
    if (query) {
      panel.querySelector("[data-arrival-search]").hidden = false;
      clear.hidden = !query.value;
      controls.hidden = !person;
      moreTopics.hidden = !person || person.topics.length < 2;
    }
    for (let i=0; i<offset; i++) {
      nodes[i].classList.toggle("account-match", !!person && searching && person.topics.includes(i));
    }
    overview();
    showGroup();
    if (fitTopics && person) {
      fitTopics.textContent = "Fit all " + person.topics.length + " topics";
      fitTopics.setAttribute("aria-label",fitTopics.textContent + " for @" + person.login);
    }
    for (const button of topicButtons) {
      const i = Number(button.dataset.arrivalTopic);
      button.hidden = !person || primaryTopic(person) === i || !person.topics.includes(i);
      if (!button.hidden) button.setAttribute("aria-label","Zoom to " + topicName(i) + " for @" + person.login);
    }
    const term = query?.value.trim().toLowerCase().replace(/^@/,"");
    const outside = !person && term && publicNames.get(term);
    if (elsewhere) {
      elsewhere.hidden = !outside;
      if (outside) {
        elsewhere.href = "/fleet/#participant=" + encodeURIComponent(outside);
        elsewhere.textContent = "See assignments for @" + outside + " →";
      } else {
        elsewhere.removeAttribute("href");
        elsewhere.textContent = "";
      }
    }
    if (!person) {
      const hide = !freshBoard || (!publicNames.size && !query?.value && !panel.contains(document.activeElement));
      if (hide && panel.contains(document.activeElement)) space.focus({preventScroll:true});
      panel.hidden = hide;
      caption.textContent = outside ? (roster.some(a => a.key === term)
        ? "This participant is active outside the selected filters."
        : "This participant is working on tasks outside the map.")
        : !roster.length && !term ? "No public accounts on mapped topics. Search by exact handle to check the full roster."
        : mode === "first" ? "No matching first tasks in this preview. Try All active or change the topic." :
        mode === "recent"
        ? "No matching arrivals in the last 10 minutes. Choose All active to see earlier participants."
        : "No matching public account on these topics. Try a shorter name or check the full roster.";
      handle.removeAttribute("href");
      handle.textContent = "";
      handle.removeAttribute("title");
      zoom.removeAttribute("aria-label");
      return;
    }
    const topic = topicName(primaryTopic(person));
    panel.hidden = false;
    handle.href = "/fleet/#participant=" + encodeURIComponent(person.login);
    handle.textContent = "@" + person.login;
    handle.title = "Follow @" + person.login;
    caption.textContent = person.first ? "First recorded assignment · Last 10 minutes" : person.at
      ? "New on the roster · Last 10 minutes · Includes returning accounts"
      : "Working on mapped topics · Public accounts";
    panel.querySelector("[data-arrival-position]").textContent =
      (position + 1) + " of " + accounts.length + (person.at ? (person.first ? " · Started " : " · Seen ") + new Date(person.at).toISOString().slice(11,16) + " UTC" : "");
    if (person.first && person.origin !== undefined) caption.textContent += " · Started on " + topicName(person.origin);
    else if (person.first && person.offMapStart) caption.textContent += " · Started outside the map";
    if (searching) caption.textContent += " · Solid rings show this account’s topics";
    zoom.textContent = "Zoom · " + topic;
    zoom.setAttribute("aria-label","Zoom to " + topic + " for @" + person.login);
    if (accounts.length === 1 && [nextAccount,prevAccount].includes(document.activeElement)) handle.focus({preventScroll:true});
    nextAccount.hidden = prevAccount.hidden = accounts.length === 1;
  }
  function stepAccount(step) {
    if (!accounts.length) return;
    fittedAccount = undefined;
    position = (position + step + accounts.length) % accounts.length;
    showAccount();
    // Announce explicit navigation without reading background updates aloud.
    announcement.textContent = handle.textContent + " · " + zoom.textContent + " · " + (position + 1) + " of " + accounts.length;
  }
  nextAccount?.addEventListener("click", () => stepAccount(1));
  prevAccount?.addEventListener("click", () => stepAccount(-1));
  zoom?.addEventListener("click", () => {
    if (accounts[position]) zoomToNode(primaryTopic(accounts[position]));
  });
  // Keep the map totals independent of the current participant search.
  const presence = atlas.querySelector("[data-map-presence]");
  const people = presence?.querySelector("[data-map-people]");
  const recent = presence?.querySelector("[data-map-recent]");
  const areas = [...atlas.querySelectorAll("[data-area-count]")];
  function openRoster(filter) {
    if (!roster.length) return;
    query.value = topicScope.value = "";
    mode = filter;
    filterAccounts(false,true);
    const target = mode === "recent" ? recentAccounts : query;
    target.focus({preventScroll:true});
    target.scrollIntoView({block:"center"});
  }
  people?.addEventListener("click", () => openRoster("all"));
  recent?.addEventListener("click", () => openRoster("recent"));
  function showPresence(counts) {
    if (!presence) return;
    const arrivals = roster.filter(person => person.at).length;
    if (!roster.length && presence.contains(document.activeElement)) space.focus({preventScroll:true});
    else if (!arrivals && document.activeElement === recent) people.focus({preventScroll:true});
    presence.hidden = !roster.length;
    people.textContent = roster.length ? roster.length + (roster.length === 1 ? " active public account" : " active public accounts") : "";
    recent.hidden = !arrivals;
    recent.textContent = arrivals ? arrivals + (arrivals === 1 ? " arrival" : " arrivals") + " · 10 min" : "";
    for (const label of areas) {
      const area = label.dataset.areaCount;
      const n = roster.reduce((n,person) => n + Number(person.topics.some(i => nodes[i].dataset.area === area)),0);
      label.hidden = !roster.length;
      label.textContent = roster.length ? n + (n === 1 ? " account" : " accounts") : "";
      if (roster.length) label.parentElement.setAttribute("aria-describedby",label.id);
      else label.parentElement.removeAttribute("aria-describedby");
    }
    for (const [i,{named}] of counts.entries()) {
      // Keep oversized labels out of the node. Exact totals remain in the roster.
      const node = nodes[i];
      const count = node.querySelector("[data-topic-count]");
      node.classList.toggle("has-count", named > 0 && named < 1000);
      count.textContent = named ? String(named) : "";
    }
  }
  // Topic counts use the same deduplicated holders as the account picker.
  // Keep the topic order fixed so refreshes never move a button under a pointer.
  const participation = atlas.querySelector("[data-map-participation]");
  const bars = [...atlas.querySelectorAll("[data-participation-row]")].map(row => {
    const index = Number(row.dataset.participationRow);
    const all = row.querySelector("[data-participation-all]");
    const recent = row.querySelector("[data-participation-recent]");
    function choose(filter) {
      query.value = "";
      topicScope.value = String(index);
      mode = filter;
      filterAccounts(false,true);
      zoomToNode(index);
    }
    all.addEventListener("click",() => choose("all"));
    recent.addEventListener("click",() => choose("recent"));
    return {row,index,all,recent};
  });
  function compareTopics(counts) {
    if (!participation || !bars.length || !topicScope || !query) return;
    const summary = participation.querySelector("summary");
    if (!roster.length && participation.contains(document.activeElement)) space.focus({preventScroll:true});
    participation.hidden = !roster.length;
    const peak = Math.max(1,...counts.map(c => c.named));
    const arrivals = roster.filter(person => person.at).length;
    participation.querySelector("[data-participation-total]").textContent =
      roster.length + (roster.length === 1 ? " account" : " accounts") + " · " + arrivals + " recent";
    for (const {row,index,all,recent} of bars) {
      const {named,recent:n} = counts[index];
      if (!named && roster.length && row.contains(document.activeElement)) summary.focus({preventScroll:true});
      else if (named && !n && document.activeElement === recent) all.focus({preventScroll:true});
      row.hidden = !named;
      row.querySelector("[data-participation-count]").textContent = named;
      row.querySelector("[data-participation-bar]").setAttribute("width",100*named/peak+"%");
      row.querySelector("[data-participation-stripe]").setAttribute("width",100*n/peak+"%");
      recent.disabled = !n;
      recent.textContent = n + " recent";
      const topic = topicName(index) + " · " + jumps[index].title;
      all.setAttribute("aria-label",topic + " · " + named + (named === 1 ? " active account" : " active accounts"));
      recent.setAttribute("aria-label",n + (n === 1 ? " recent arrival" : " recent arrivals") + " · " + topic);
    }
  }
  let expiry;
  function showActivity(tasks, at, message, joined = new Map(), firstStarts = new Map(), firstTasks = new Map(), pool) {
    clearTimeout(expiry);
    freshBoard = at !== null && at !== undefined;
    publicNames.clear();
    if (freshBoard && panel) {
      for (const task of tasks) {
        for (const login of task.holders) publicNames.set(login.toLowerCase(),login);
      }
    }
    const byId = new Map(tasks.map(t => [t.id,t]));
    showQuietTopics(byId,pool);
    activeTopics = nodes.slice(0,offset).map((node,index) => ({index,active:byId.get(node.dataset.topic)?.active}))
      .filter(topic => topic.active > 0);
    updateStepper();
    const clock = at ? new Date(at).toISOString().slice(11,19) + " UTC" : "";
    const mapped = new Map();
    const counts = [];
    let total = 0;
    for (const [i,node] of nodes.slice(0,offset).entries()) {
      const row = byId.get(node.dataset.topic);
      const info = details[i].querySelector("[data-current-task]");
      const jump = jumps[i];
      node.classList.toggle("working", !!row?.active);
      // Keep every distinct topic under a single case-insensitive handle.
      let recent = 0, named = 0;
      const arrivalsPreview = [], regularPreview = [];
      if (row?.active && panel) {
        for (const login of row.holders) {
          const key = login.toLowerCase();
          const person = mapped.get(key);
          if (person?.topics.at(-1) === i) continue;
          named++;
          const account = person ?? {key,login,index:i,topics:[],at:joined.get(key) ?? 0,first:firstStarts.has(key)};
          account.topics.push(i);
          if (!person) mapped.set(key,account);
          if (firstTasks.get(key) === row.id) account.origin = i;
          if (joined.has(key)) {
            // The board order can be unrelated to arrival time. Keep just the newest four.
            recent++;
            const issued = joined.get(key);
            const before = arrivalsPreview.findIndex(name => joined.get(name.toLowerCase()) < issued);
            if (before >= 0) arrivalsPreview.splice(before,0,login);
            else if (arrivalsPreview.length < 4) arrivalsPreview.push(login);
            if (arrivalsPreview.length > 4) arrivalsPreview.pop();
          } else if (regularPreview.length < 4) regularPreview.push(login);
        }
      }
      counts.push({named,recent});
      const option = topicScope?.options?.[i+1];
      if (option) {
        option.label = named + (named === 1 ? " account · " : " accounts · ") + option.text;
        option.disabled = !named && scopedTopic() !== i;
      }
      node.classList.toggle("has-arrivals", recent > 0);
      if (jump) {
        jump.classList.toggle("has-arrivals", recent > 0);
        if (!row?.active && document.activeElement === jump) space.focus({preventScroll:true});
        jump.hidden = !row?.active;
        if (row?.active) {
          jump.querySelector("span").textContent = row.active;
          const update = recent ? " · " + recent + " recent " + (recent === 1 ? "arrival" : "arrivals") : "";
          jump.setAttribute("aria-label", node.querySelector("text").textContent + " " + assignments(row.active) + update + " · " + jump.title);
        }
      }
      const focused = info.contains(document.activeElement) ? document.activeElement.href : null;
      info.hidden = !row?.active;
      info.replaceChildren();
      if (row?.active) {
        total += row.active;
        info.append(assignments(row.active));
        const names = panel ? arrivalsPreview.concat(regularPreview) : row.holders;
        for (const [j,login] of names.slice(0,4).entries()) {
          const link = document.createElement("a");
          link.href = "/fleet/#participant=" + encodeURIComponent(login);
          link.textContent = "@" + login;
          info.append(j ? ", " : " · ",link);
        }
        const publicCount = panel ? named : row.holders.length;
        if (publicCount > 4) {
          const all = document.createElement("a");
          all.href = "/fleet/#task=" + row.id;
          all.textContent = "All " + publicCount + " public names";
          info.append(" · ",all);
        }
        info.append(" · Checked " + clock);
      }
      if (focused) {
        const replacement = [...info.querySelectorAll("a")].find(a => a.href === focused);
        (replacement || space).focus({preventScroll:true});
      }
    }
    if (panel) {
      const current = accounts[position];
      const focused = panel.contains(document.activeElement);
      const retain = !!fittedAccount || position > 0 || focused || panel.matches(":hover") || !!query?.value.trim();
      const focusedButton = focused ? document.activeElement : null;
      const readingAccount = focused && (controls?.contains(focusedButton) || moreTopics?.contains(focusedButton));
      for (const account of mapped.values()) {
        account.offMapStart = firstTasks.has(account.key) && account.origin === undefined;
      }
      roster = [...mapped.values()].sort((a,b) => b.at-a.at || a.key.localeCompare(b.key));
      updateShortcut();
      showPresence(counts);
      compareTopics(counts);
      filterAccounts(retain);
      // Never leave focus on a hidden link or silently retarget it to another person.
      if (focusedButton && !panel.hidden && !group?.contains(focusedButton)) {
        const updated = accounts[position];
        const changedZoom = focusedButton === zoom && current && updated && primaryTopic(current) !== primaryTopic(updated);
        if (readingAccount && (current?.key !== updated?.key || changedZoom)) {
          (query || space).focus({preventScroll:true});
          announcement.textContent = updated ? handle.textContent + " · " + zoom.textContent : caption.textContent;
        }
        else if (focusedButton.hidden || (moreTopics?.hidden && moreTopics.contains(focusedButton))) {
          (accounts.length ? handle : query || space).focus({preventScroll:true});
        }
      }
    }
    if (activity) {
      activity.hidden = false;
      activity.querySelector("[data-map-total]").textContent = message || assignments(total) + " on this map";
      activity.querySelector("[data-map-checked]").textContent = clock ? "Checked " + clock : "";
    }
  }
  function assignments(count) {
    return count + (count === 1 ? " active assignment" : " active assignments");
  }
  const unavailable = () => showActivity([],null,"Map activity unavailable");
  document.addEventListener("fleet-board", event => {
    const {tasks,at,arrivals,firstStarts,firstTotal,firstTasks} = event.detail;
    const limit = panel?.querySelector("[data-first-limit]");
    if (limit) limit.hidden = !(firstStarts?.size === 100 && (firstTotal === null || firstTotal === undefined || firstTotal > 100));
    showActivity(tasks,at,null,arrivals,firstStarts,firstTasks,event.detail.assignmentSlots);
    // Reading an open roster can suspend polling. Never keep showing old rings.
    expiry = setTimeout(unavailable, Math.max(0,at + 120000 - Date.now()));
  });
  document.addEventListener("fleet-unavailable", unavailable);
  document.addEventListener("fleet-pause", e => showActivity([],null,e.detail ? "Updates paused" : "Checking assignments…"));
  // Recenter only for an explicit lookup, never for a background board update.
  function centerSelection() {
    const node = nodes[picker.selectedIndex];
    if (!node || scale === 1) return;
    const pos = node.transform.baseVal.getItem(0).matrix;
    x = pos.e;
    y = pos.f;
    move(0,0,1);
  }
  let x = 0, y = 0, scale = 1;
  // The inset shares the graph's coordinates. Include the extra width or height
  // shown by SVG's default aspect ratio when drawing the visible rectangle.
  const inset = atlas.querySelector("[data-overview]");
  const ctx = inset?.getContext("2d");
  let dots;
  function overview() {
    if (!ctx) return;
    inset.hidden = scale <= 1;
    if (inset.hidden || !inset.clientWidth) return;
    const w = svg.clientWidth, h = svg.clientHeight;
    if (!w || !h) return;
    const units = 540 / (scale * Math.min(w,h));
    const left = Math.max(-270,x-w*units/2), top = Math.max(-270,y-h*units/2);
    const width = Math.min(270,x+w*units/2)-left, height = Math.min(270,y+h*units/2)-top;
    ctx.setTransform(.3,0,0,.3,90,90);
    ctx.clearRect(-300,-300,600,600);
    dots ??= nodes.map(node => ({
      node, pos:node.transform.baseVal.getItem(0).matrix,
      radius:node.hasAttribute("data-topic") ? 16 : 8,
      color:getComputedStyle(node).color,
    }));
    for (const [index,dot] of dots.entries()) {
      ctx.fillStyle = dot.color;
      ctx.beginPath();
      ctx.arc(dot.pos.e,dot.pos.f,dot.radius,0,2*Math.PI);
      ctx.fill();
      if (highlights.has(index)) {
        ctx.beginPath();
        ctx.arc(dot.pos.e,dot.pos.f,dot.radius + 3,0,2*Math.PI);
        ctx.strokeStyle = "#ffda74";
        ctx.lineWidth = 8;
        ctx.stroke();
      }
      if (dot.node.classList.contains("account-match")) {
        ctx.beginPath();
        ctx.arc(dot.pos.e,dot.pos.f,27,0,2*Math.PI);
        ctx.strokeStyle = "#fff";
        ctx.lineWidth = 9;
        ctx.stroke();
      }
    }
    ctx.fillStyle = "#ffffff21";
    ctx.fillRect(left,top,width,height);
    ctx.lineWidth = 10;
    ctx.strokeStyle = "white";
    ctx.strokeRect(left,top,width,height);
  }
  // Keep the text readable on a phone. Prefer hiding overlapping labels to shrinking type.
  const labels = [...svg.querySelectorAll(".file-label")];
  const priority = label => label.parentNode.classList.contains("selected") ? 2 :
    label.parentNode.classList.contains("lit") ? 1 : 0;
  let lastSize = 0;
  function labelFiles() {
    svg.classList.toggle("close-up",scale >= 2);
    // A eleven-unit number needs at least 13 CSS pixels, even on a narrow phone.
    const pixels = scale * Math.min(svg.clientWidth,svg.clientHeight) / 540;
    svg.classList.toggle("show-counts",pixels >= 1.19);
    if (!labels.length) return;
    if (scale < 2) {
      labels.forEach(label => label.classList.remove("show"));
      return;
    }
    const size = Math.min(12,Math.max(3,14 / pixels));
    if (size !== lastSize) {
      for (const label of labels) label.setAttribute("font-size",size);
      lastSize = size;
    }
    const used = nodes.map(node => {
      const pos = node.transform.baseVal.getItem(0).matrix;
      const r = node.hasAttribute("data-topic") ? 17 : 5;
      return {x:pos.e,y:pos.f,half:r,h:r};
    });
    labels.sort((a,b) => priority(b) - priority(a));
    const widths = labels.map(label => label.getComputedTextLength()/2 + 2.5);
    labels.forEach((label,i) => {
      const pos = label.parentNode.transform.baseVal.getItem(0).matrix;
      const half = widths[i], h = size * .56;
      label.classList.remove("show");
      for (const dy of [-7-h,7+h]) {
        const cy = pos.f + dy;
        if (used.some(box => Math.abs(cy-box.y) < box.h+h && Math.abs(pos.e-box.x) < half+box.half)) continue;
        used.push({x:pos.e,y:cy,half,h});
        label.setAttribute("y",dy + size*.33);
        label.classList.add("show");
        break;
      }
    });
  }
  if (typeof ResizeObserver !== "undefined") new ResizeObserver(() => { labelFiles(); overview(); }).observe(svg);
  function move(dx, dy, factor, cx = 0, cy = 0) {
    mapInteracted = true;
    const next = Math.min(6, Math.max(1, scale * factor));
    const limit = 270 * (1 - 1 / next);
    const clamp = n => Math.max(-limit, Math.min(limit, n));
    const unit = 540 / Math.min(svg.clientWidth, svg.clientHeight);
    x = clamp(x + unit * (cx * (1 / scale - 1 / next) - dx / scale));
    y = clamp(y + unit * (cy * (1 / scale - 1 / next) - dy / scale));
    const resized = scale !== next;
    scale = next;
    if (resized) atlas.querySelector("[data-scale]").textContent = Math.round(scale * 100) + "%";
    if (resized) labelFiles();
    const r = 270 / scale;
    svg.setAttribute("viewBox", [x-r,y-r,2*r,2*r].join(" "));
    overview();
  }
  for (const button of atlas.querySelectorAll("[data-zoom]")) {
    const direction = Number(button.dataset.zoom);
    button.addEventListener("click", () => move(0,0,direction ? 1.4 ** direction : 0));
  }
  for (const button of atlas.querySelectorAll("[data-center]")) {
    button.addEventListener("click", () => {
      [x,y] = button.dataset.center.split(",").map(Number);
      move(0,0,2.4/scale);
    });
  }
  reader.addEventListener("keydown", event => {
    if (event.key === "Escape" && event.target.closest("[data-detail] h3")) {
      event.preventDefault();
      if (event.target === returnHeading && !stepper.hidden && !readTopic.hidden) readTopic.focus();
      else space.focus();
    }
  });
  space.addEventListener("keydown", event => {
    if (event.target !== space || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.shiftKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
      event.preventDefault();
      stepResult(event.key === "ArrowRight" ? 1 : -1);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (previous) connection.querySelector("[data-connection-title]").focus();
      else if (picker.selectedIndex >= 0) details[picker.selectedIndex].querySelector("h3").focus();
      else search.focus();
      return;
    }
    const controls = {ArrowLeft:[50,0,1],ArrowRight:[-50,0,1],ArrowUp:[0,50,1],ArrowDown:[0,-50,1],
      "+":[0,0,1.4], "=":[0,0,1.4], "-":[0,0,1/1.4], Escape:[0,0,0]};
    if (!Object.hasOwn(controls,event.key)) return;
    event.preventDefault();
    move(...controls[event.key]);
  });
  function zoomAt(clientX, clientY, factor, dx = 0, dy = 0) {
    const box = svg.getBoundingClientRect();
    move(dx,dy,factor,clientX-box.left-box.width/2,clientY-box.top-box.height/2);
  }
  // Leave ordinary scrolling to the page. In full screen the wheel belongs to the map.
  svg.addEventListener("wheel", event => {
    if (!event.ctrlKey && document.fullscreenElement !== frame) return;
    event.preventDefault();
    const units = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? svg.clientHeight : 1;
    const delta = event.deltaY * units * (event.ctrlKey ? .01 : .003);
    zoomAt(event.clientX,event.clientY,Math.exp(-Math.max(-1,Math.min(1,delta))));
  }, {passive:false});
  svg.addEventListener("dblclick", event => {
    event.preventDefault();
    zoomAt(event.clientX,event.clientY,event.shiftKey ? .5 : 2);
  });
  const pointers = new Map();
  let tap = null;
  const span = () => {
    const [a,b] = pointers.values();
    return b ? Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY) : 0;
  };
  svg.addEventListener("pointerdown", event => {
    if (event.button !== 0 || pointers.size >= 2) return;
    pointers.set(event.pointerId,event);
    tap = pointers.size === 1 ? event : null;
    svg.setPointerCapture(event.pointerId);
  });
  svg.addEventListener("pointermove", event => {
    const last = pointers.get(event.pointerId);
    if (!last) return;
    if (tap && Math.hypot(event.clientX-tap.clientX,event.clientY-tap.clientY) > 5) tap = null;
    const distance = span();
    pointers.set(event.pointerId,event);
    if (tap) return;
    const dx = (event.clientX-last.clientX)/pointers.size;
    const dy = (event.clientY-last.clientY)/pointers.size;
    const [a,b] = pointers.values();
    // move() takes the new focal point and how far it travelled since the last event.
    if (b && distance) zoomAt((a.clientX+b.clientX)/2,(a.clientY+b.clientY)/2,span()/distance,dx,dy);
    else move(dx,dy,1);
  });
  svg.addEventListener("pointerup", event => {
    if (!pointers.has(event.pointerId)) return;
    const target = tap?.target.closest("[data-node]");
    if (target) select(Number(target.dataset.node));
    else if (tap) inspect(byLine.get(tap.target.dataset.hit));
    pointers.delete(event.pointerId);
    tap = null;
  });
  for (const type of ["pointercancel","lostpointercapture"]) {
    svg.addEventListener(type, event => { if (pointers.delete(event.pointerId)) tap = null; });
  }
  atlas.querySelector(".atlas-frame").hidden = false;
  // Only accept exact keys already rendered by the build. No URL input becomes markup or a link.
  const params = new URLSearchParams(location.search);
  const key = params.get("focus");
  const initial = nodes.findIndex((_,i) => focusKey(i) === key);
  select(initial < 0 ? 8 : initial);
  if (initial >= 0) {
    move(0,0,2.4);
    centerSelection();
    const file = nodes.findIndex((_,i) => i >= offset && focusKey(i) === params.get("file"));
    if (initial < offset && file >= offset) inspect(edgeFor(initial,file));
  }
  mapInteracted = false;
  // Page the same publication index used for contributor credit. A shared
  // record must belong to this exact node, even if it is mapped elsewhere.
  function evidencePages(publications, sharedIndex = -1) {
    const groups = new Map();
    for (const record of publications) {
      for (const index of record.nodes) {
        if (!groups.has(index)) groups.set(index,[]);
        groups.get(index).push(record);
      }
    }
    const requested = params.get("evidence");
    const pageSize = 5;
    details.forEach((detail,index) => {
      const area = detail.querySelector(".atlas-records");
      const records = groups.get(index) ?? [];
      const link = detail.querySelector("[data-focus]");
      // Rebuild local bookmarks from the rendered node and its indexed records.
      // The query string selects a record but never supplies a link destination.
      const share = record => "/fleet/?focus=" + encodeURIComponent(focusKey(index)) +
        (record ? "&evidence=" + encodeURIComponent(record.id) : "") + "#map";
      const target = index === sharedIndex ? params.get("record") :
        index === initial && !params.has("file") ? requested : null;
      const match = target && records.find(row => row.id === target);
      if (target && !match) {
        const note = document.createElement("p");
        note.className = "note";
        note.textContent = "The linked record is unavailable for this selection.";
        link.after(note);
      }
      if (!area || !records.length) return;
      const tools = area.querySelector("[data-record-tools]");
      const list = area.querySelector("ol");
      function highlight(record) {
        const item = [...list.children].find(li => li.dataset.mapRecord === record.id);
        if (!item) return;
        item.setAttribute("aria-current","true");
        link.href = share(record);
        // Scroll only the inner reader. Never move focus or the page on load.
        if (reader.scrollHeight > reader.clientHeight && !detail.hidden) {
          const top = item.getBoundingClientRect().top - reader.getBoundingClientRect().top;
          if (top + item.offsetHeight > reader.clientHeight) reader.scrollTop += top - 12;
        }
      }
      if (!tools || !records.every(r => Array.isArray(r.authors))) {
        if (match) highlight(match);
        return;
      }
      const input = tools.querySelector("input");
      const range = tools.querySelector("[data-record-range]");
      const [prev,next] = tools.querySelectorAll("button");
      const anchor = (label,url) => {
        const a = document.createElement("a");
        a.textContent = label;
        a.href = url;
        return a;
      };
      let rows = records;
      let start = match ? Math.floor(records.indexOf(match)/pageSize)*pageSize : 0;
      function render() {
        const page = rows.slice(start,start+pageSize);
        const end = start+page.length;
        range.textContent = end ? (start+1)+"–"+end+" of "+rows.length : "No matches";
        prev.disabled = start === 0;
        next.disabled = end >= rows.length;
        list.start = start+1;
        list.replaceChildren(...page.map(r => {
          const item = document.createElement("li");
          item.dataset.mapRecord = r.id;
          const meta = document.createElement("small");
          meta.textContent = r.label+" · "+r.date;
          const authors = document.createElement("div");
          for (const [name,url] of r.authors) authors.append(anchor(name,url));
          item.append(meta,anchor(r.id+" · "+r.title,r.href),authors);
          return item;
        }));
        // Bookmarks use a stable ID, never a page number or search string.
        link.href = share(start || input.value ? page[0] : null);
      }
      input.addEventListener("input", () => {
        const term = input.value.trim().toLowerCase();
        rows = records.filter(r => r.id.toLowerCase().includes(term) ||
          r.authors.some(([name]) => ("@"+name.toLowerCase()).includes(term)));
        start = 0;
        render();
      });
      function turn(delta) {
        start += delta;
        render();
        list.querySelector("a").focus();
      }
      prev.addEventListener("click", () => turn(-pageSize));
      next.addEventListener("click", () => turn(pageSize));
      area.querySelector("[data-record-preview]").hidden = true;
      tools.hidden = false;
      render();
      if (match) highlight(match);
    });
  }
  // Overlay public authorship independently of the live roster and topic
  // selection. Only a record's own credited task and exact citations qualify.
  const template = atlas.querySelector("template[data-map-authors]");
  // Only materialize one page of options. A bookmark or a prior selection
  // outside that page stays selectable without changing the map while typing.
  function choicePages(select, controls, makeOption, matches, keyOf) {
    const size = 50;
    const input = controls?.querySelector("input");
    const status = controls?.querySelector("span");
    const [prev,next] = controls?.querySelectorAll?.("button") ?? [];
    let all = [], rows = [], start = 0, placeholder;
    function draw(value) {
      const selected = value && all.find(row => keyOf(row) === value);
      const page = rows.slice(start,start+size);
      const retained = selected && !page.includes(selected);
      select.replaceChildren(new Option(placeholder,""));
      if (retained) select.add(makeOption(selected));
      for (const row of page) select.add(makeOption(row));
      select.value = selected ? keyOf(selected) : "";
      const end = start+page.length;
      prev.setAttribute("aria-disabled",String(!start));
      next.setAttribute("aria-disabled",String(end >= rows.length));
      status.textContent = (end ? (start+1)+"–"+end+" of "+rows.length : "No matches") +
        (retained ? " · Selection retained" : "");
    }
    function filter() {
      const term = input.value.trim().toLowerCase();
      rows = term ? all.filter(row => matches(row,term)) : all;
      start = 0;
      draw(select.value);
    }
    function turn(delta) {
      if (start+delta < 0 || start+delta >= rows.length) return;
      start += delta;
      draw(select.value);
    }
    if (prev && next) {
      input.addEventListener("input",filter);
      input.addEventListener("keydown",event => {
        if (event.key !== "Enter" || event.isComposing || !rows.length) return;
        event.preventDefault();
        if (rows.length === 1 && select.value !== keyOf(rows[0])) {
          select.value = keyOf(rows[0]);
          select.dispatchEvent(new Event("change",{bubbles:true}));
        }
        select.focus();
      });
      prev.addEventListener("click",() => turn(-size));
      next.addEventListener("click",() => turn(size));
      select.addEventListener("change",() => { if (!controls.hidden) draw(select.value); });
    }
    return (items,label,value) => {
      if (!prev || !next) {
        select.replaceChildren(new Option(label,""));
        for (const row of items) select.add(makeOption(row));
        select.value = value || "";
        if (select.selectedIndex < 0) select.value = "";
        return;
      }
      placeholder = label;
      all = rows = items;
      start = 0;
      input.value = "";
      controls.hidden = items.length <= size;
      draw(value);
    };
  }
  function mountPublications(publications,contributors = []) {
    if (!template || (!contributors.length && template.content.querySelectorAll("option").length <= 1)) {
      if (publications.length) evidencePages(publications);
      return;
    }
    const panel = template.content.firstElementChild.cloneNode(true);

    const person = panel.querySelector("#map-author");
    const people = contributors.length ? contributors : [...person.options].slice(1).map(o => ({
      name:o.text, key:o.value, profile:o.dataset.profile, link:o.dataset.link, indices:o.dataset.indices,
    }));
    const byKey = new Map(people.map(c => [c.key,c]));
    const populatePeople = choicePages(person,panel.querySelector('[data-map-choices="contributors"]'),c => {
      const numeric = c.profile === "/people/"+c.key+"/" && c.name !== c.key;
      return new Option(c.name + (numeric ? " · ID "+c.key.slice(1) : ""),c.key);
    }, (c,term) => term.startsWith("#") ? c.key === "u"+term.slice(1) :
      c.name.toLowerCase().includes(term.replace(/^@/,"")), c => c.key);
    const records = panel.querySelector("[data-publication]");
    const populateRecords = choicePages(records,panel.querySelector('[data-map-choices="records"]'),
      r => new Option(r.date+" · "+r.id+" · "+r.title,r.id),
      (r,term) => (r.id+" "+r.title+" "+r.date).toLowerCase().includes(term), r => r.id);
    const view = panel.querySelector("[data-author-view]");
    const profile = panel.querySelector("[data-profile-link]");
    const share = panel.querySelector("[data-author-share]");
    const summary = panel.querySelector(".authors-summary");
    const jump = panel.querySelector("[data-author-jump]");
    const fit = panel.querySelector("[data-author-fit]");
    // The filter lives inside the frame so it also works in full screen.
    fit?.addEventListener("click", () => {
      if (!highlights.size) return;
      selectAfterReset(picker.selectedIndex,true);
      frameNodes([...highlights]);
    });
    const clear = panel.querySelector("[data-author-clear]");
    template.replaceWith(panel);
    const message = panel.querySelector("[data-author-message]");
    // Keep searches and camera coordinates local. Rebuild the link from
    // known contributor, record and node keys when the selection changes.
    let baseLink;
    updateAuthorLink = () => {
      if (!baseLink) return;
      const url = new URL(baseLink);
      const index = picker.selectedIndex;
      const scoped = onlyAuthor?.checked && highlights.has(index);
      if (scoped) url.searchParams.set("highlight",focusKey(index));
      share.href = url.href;
      share.textContent = scoped ? "Link to this highlight" : "Link to view";
    };
    let list = [];
    function render(reset) {
      message.hidden = true;
      const current = list.find(r => r.id === records.value);
      const marked = new Set((current ? [current] : list).flatMap(r => r.nodes));
      highlights = marked;
      nodes.forEach((node,i) => node.classList.toggle("authored",marked.has(i)));
      overview();
      if (authorFilter) {
        authorFilter.hidden = !marked.size;
        if (marked.size) atlas.querySelector("[data-author-filter-label]").textContent =
          "Only highlights for " + byKey.get(person.value).name + " (" + marked.size + ")";
      }
      view.hidden = records.hidden = share.hidden = clear.hidden = !list.length;
      if (!list.length) {
        baseLink = undefined;
        share.removeAttribute("href");
        if (onlyAuthor?.checked) {
          onlyAuthor.checked = false;
          filter(picker.selectedIndex);
        }
        return;
      }
      const url = new URL(byKey.get(person.value).link,location.origin);
      if (current) url.searchParams.set("record",current.id);
      baseLink = url.href;
      updateAuthorLink();
      const indices = [...marked].sort((a,b) => a-b);
      const questions = indices.filter(i => i < offset).length;
      const files = indices.length - questions;
      const count = questions + (questions === 1 ? " credited question" : " credited questions") +
        " · " + files + (files === 1 ? " cited file" : " cited files");
      summary.textContent = count + " ";
      if (current) {
        const link = document.createElement("a");
        link.href = current.href;
        link.textContent = "Read " + current.id + " →";
        summary.append(link);
      }
      jump.replaceChildren(new Option("Zoom to a highlighted item…",""));
      for (const i of indices) jump.add(new Option(picker.options[i].text, String(i)));
      if (reset) {
        selectAfterReset(indices[0],onlyAuthor?.checked);
        move(0,0,0);
      }
    }
    function choose(requested,reset=true) {
      const chosen = byKey.get(person.value);
      const indices = chosen?.indices ?? [];
      list = (Array.isArray(indices) ? indices : indices.split(",")).map(i => publications[i]);
      profile.href = chosen?.profile || "/people/";
      profile.textContent = list.length ? "Profile ↗" : "All contributors →";
      populateRecords(list, "All mapped records (" + list.length + ")",requested);
      render(reset);
    }
    person.addEventListener("change", () => choose());
    records.addEventListener("change", () => render(true));
    jump.addEventListener("change", () => {
      if (!jump.value) return;
      const index = Number(jump.value);
      jump.value = "";
      zoomToNode(index,true);
    });
    clear.addEventListener("click", () => {
      populatePeople(people,"Choose a contributor","");
      choose();
      person.focus();
    });
    const requested = params.get("author");
    populatePeople(people,"Choose a contributor",requested);
    const record = params.get("record");
    const highlight = params.get("highlight");
    const untouched = !mapInteracted && initial < 0;
    choose(record,untouched);
    let sharedIndex = -1;
    if ((requested && !person.value) || (record && !records.value)) {
      message.textContent = list.length ? "This record isn’t mapped to that contributor. Showing all their mapped work." :
        "This contributor link is unavailable in the published map.";
      message.hidden = false;
    } else if (highlight && person.value && untouched) {
      // Recheck the node after the publication loads. A file shared by
      // several questions does not transfer authorship between questions.
      sharedIndex = nodes.findIndex((_,i) => highlights.has(i) && focusKey(i) === highlight);
      if (sharedIndex >= 0) {
        selectAfterReset(sharedIndex,true);
        move(0,0,2.4/scale);
        centerSelection();
      } else {
        message.textContent = "This item is no longer highlighted for the selected work. Showing the available highlights.";
        message.hidden = false;
      }
    }
    if (publications.length) evidencePages(publications,sharedIndex);
    return person;
  }
  // The graph and previews remain usable while this optional index loads.
  // Verify the exact build before pairing its numeric offsets with these nodes.
  const path = template?.dataset.indexUrl;
  const prompt = atlas.querySelector("[data-index-prompt]");
  const triggers = atlas.querySelectorAll("[data-load-index]");
  let pendingIndex;
  async function fetchIndex() {
    const expected = /^\/fleet\/publications\/([a-f0-9]{64})\.json$/.exec(path)?.[1];
    if (!expected) throw Error();
    const response = await fetch(path,{credentials:"omit",redirect:"error",signal:AbortSignal.timeout(15000)});
    if (!response.ok) throw Error();
    const data = await response.arrayBuffer();
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256",data));
    if (Array.from(digest,b => b.toString(16).padStart(2,"0")).join("") !== expected) throw Error();
    const {records,contributors} = JSON.parse(new TextDecoder().decode(data));
    const active = document.activeElement;
    const person = mountPublications(records,contributors);
    if (active?.matches?.("[data-load-index]")) {
      const input = active.closest(".atlas-records")?.querySelector("input");
      (input ?? person)?.focus();
    }
    prompt.hidden = true;
    for (const button of triggers) button.hidden = true;
    return records;
  }
  async function loadIndex(button) {
    const label = button.textContent;
    button.setAttribute("aria-disabled","true");
    button.textContent = "Loading records…";
    try {
      pendingIndex ??= fetchIndex();
      return await pendingIndex;
    } catch {
      pendingIndex = null;
      button.textContent = "Records unavailable · Retry";
      prompt.querySelector("[data-index-status]").textContent = "Could not load the full index. Published previews remain available.";
      return null;
    } finally {
      button.removeAttribute("aria-disabled");
      if (button.textContent === "Loading records…") button.textContent = label;
    }
  }
  if (path && prompt) {
    prompt.hidden = false;
    for (const button of triggers) {
      button.hidden = false;
      button.addEventListener("click", () => {
        if (button.getAttribute("aria-disabled") !== "true") void loadIndex(button);
      });
    }
    if (params.has("author") || params.has("evidence")) void loadIndex(prompt.querySelector("button"));
  } else mountPublications(template?.dataset.publications ? JSON.parse(template.dataset.publications) : []);
  atlas.querySelector("[data-map-help]").hidden = false;
})();
