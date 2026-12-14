(() => {
  const atlas = document.querySelector("[data-atlas]");
  if (!atlas) return;
  const svg = atlas.querySelector("svg");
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
  let previous;
  function closeConnection() {
    if (!connection) return;
    connection.hidden = true;
    picker.hidden = false;
    svg.classList.remove("inspecting");
    previous = null;
  }
  function select(index, focus = false) {
    closeConnection();
    empty.hidden = hint.hidden = true;
    trace(-1);
    picker.selectedIndex = index;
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
    reader.scrollTop = 0;
    labelFiles();
    if (focus) picker.focus({preventScroll:true});
  }
  picker.addEventListener("change", () => { select(picker.selectedIndex); centerSelection(); });
  reader.addEventListener("click", event => {
    const button = event.target.closest("[data-go]");
    if (button) { select(Number(button.dataset.go), true); centerSelection(); }
    const traceButton = event.target.closest("[data-trace]");
    if (traceButton) inspect(edgeFor(picker.selectedIndex,related(traceButton)),traceButton);
  });
  const search = atlas.querySelector('input[type="search"]');
  const recorded = atlas.querySelector("[data-show-records]");
  const readout = atlas.querySelector(".atlas-readout");
  const hint = atlas.querySelector(".atlas-hint");
  const space = atlas.querySelector(".atlas-space");
  function clearSearch() {
    search.value = "";
    if (recorded) recorded.checked = false;
    svg.classList.remove("with-records");
    for (const option of picker.options) option.hidden = false;
  }
  function filter() {
    closeConnection();
    const term = search.value.toLowerCase().trim();
    svg.classList.toggle("with-records", !!recorded?.checked);
    for (const option of picker.options) {
      const index = option.index;
      const title = option.text + " " + focusKey(index);
      option.hidden = !title.toLowerCase().includes(term) || !!recorded?.checked && !nodes[index].hasAttribute("data-records");
    }
    const match = [...picker.options].findIndex(o => !o.hidden);
    if (match >= 0) { select(match); centerSelection(); }
    else {
      picker.selectedIndex = -1;
      readout.textContent = "";
      for (const element of [...nodes,...edges]) element.classList.remove("selected","lit");
      details.forEach(el => { el.hidden = true; });
      reader.prepend(empty);
    }
    empty.hidden = match >= 0;
  }
  search.addEventListener("input", filter);
  recorded?.addEventListener("change", filter);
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
    if (!previous) previous = {index:picker.selectedIndex, x,y,scale, button, scroll:reader.scrollTop};
    hint.hidden = empty.hidden = true;
    trace(-1);
    picker.hidden = true;
    picker.selectedIndex = -1;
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
    if (rows) records.append(rows.cloneNode(true));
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
    (view.button || picker).focus({preventScroll:true});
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
  reader.addEventListener("focusout", () => trace(-1));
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
  function zoomToNode(index) {
    clearSearch();
    select(index);
    move(0,0,2.4/scale);
    centerSelection();
    space.focus({preventScroll:true});
    space.scrollIntoView({block:"center"});
  }
  for (const jump of jumps) {
    jump.addEventListener("click", () => zoomToNode(Number(jump.dataset.mapJump)));
  }
  let expiry;
  function showActivity(tasks, at, message) {
    clearTimeout(expiry);
    const byId = new Map(tasks.map(t => [t.id,t]));
    const clock = at ? new Date(at).toISOString().slice(11,19) + " UTC" : "";
    let total = 0;
    for (const [i,node] of nodes.slice(0,offset).entries()) {
      const row = byId.get(node.dataset.topic);
      const info = details[i].querySelector("[data-current-task]");
      const jump = jumps[i];
      node.classList.toggle("working", !!row?.active);
      if (jump) {
        if (!row?.active && document.activeElement === jump) space.focus({preventScroll:true});
        jump.hidden = !row?.active;
        if (row?.active) {
          jump.querySelector("span").textContent = row.active;
          jump.setAttribute("aria-label", node.querySelector("text").textContent + " " + assignments(row.active) + " · " + jump.title);
        }
      }
      const focused = info.contains(document.activeElement) ? document.activeElement.href : null;
      info.hidden = !row?.active;
      info.replaceChildren();
      if (row?.active) {
        total += row.active;
        info.append(assignments(row.active));
        for (const [j,login] of row.holders.slice(0,4).entries()) {
          const link = document.createElement("a");
          link.href = "/fleet/#participant=" + encodeURIComponent(login);
          link.textContent = "@" + login;
          info.append(j ? ", " : " · ",link);
        }
        if (row.holders.length > 4) {
          const all = document.createElement("a");
          all.href = "/fleet/#task=" + row.id;
          all.textContent = "All " + row.holders.length + " public names";
          info.append(" · ",all);
        }
        info.append(" · Checked " + clock);
      }
      if (focused) {
        const replacement = [...info.querySelectorAll("a")].find(a => a.href === focused);
        (replacement || space).focus({preventScroll:true});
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
    const {tasks,at} = event.detail;
    showActivity(tasks,at);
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
      pos:node.transform.baseVal.getItem(0).matrix,
      radius:node.hasAttribute("data-topic") ? 16 : 8,
      color:getComputedStyle(node).color,
    }));
    for (const dot of dots) {
      ctx.fillStyle = dot.color;
      ctx.beginPath();
      ctx.arc(dot.pos.e,dot.pos.f,dot.radius,0,2*Math.PI);
      ctx.fill();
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
    if (!labels.length) return;
    if (scale < 2) {
      labels.forEach(label => label.classList.remove("show"));
      return;
    }
    const pixels = scale * Math.min(svg.clientWidth,svg.clientHeight) / 540;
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
    const next = Math.min(6, Math.max(1, scale * factor));
    const limit = 270 * (1 - 1 / next);
    const clamp = n => Math.max(-limit, Math.min(limit, n));
    const unit = 540 / Math.min(svg.clientWidth, svg.clientHeight);
    x = clamp(x + unit * (cx * (1 / scale - 1 / next) - dx / scale));
    y = clamp(y + unit * (cy * (1 / scale - 1 / next) - dy / scale));
    const resized = scale !== next;
    scale = next;
    atlas.querySelector("[data-scale]").textContent = Math.round(scale * 100) + "%";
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
  space.addEventListener("keydown", event => {
    const controls = {ArrowLeft:[50,0,1],ArrowRight:[-50,0,1],ArrowUp:[0,50,1],ArrowDown:[0,-50,1],
      "+":[0,0,1.4], "=":[0,0,1.4], "-":[0,0,1/1.4], Escape:[0,0,0]};
    if (!Object.hasOwn(controls,event.key) || event.ctrlKey || event.metaKey || event.altKey) return;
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
  // Overlay public authorship independently of the live roster and topic
  // selection. Only a record's own credited task and exact citations qualify.
  const template = atlas.querySelector("template[data-map-authors]");
  if (template && template.content.querySelectorAll("option").length > 1) {
    const panel = template.content.firstElementChild.cloneNode(true);
    const publications = JSON.parse(template.dataset.publications);
    const person = panel.querySelector("#map-author");
    const records = panel.querySelector("[data-publication]");
    const view = panel.querySelector("[data-author-view]");
    const profile = panel.querySelector("[data-profile-link]");
    const share = panel.querySelector("[data-author-share]");
    const summary = panel.querySelector(".authors-summary");
    const jump = panel.querySelector("[data-author-jump]");
    const clear = panel.querySelector("[data-author-clear]");
    template.replaceWith(panel);
    const message = panel.querySelector("[data-author-message]");
    let list = [];
    function render(reset) {
      message.hidden = true;
      const current = list.find(r => r.id === records.value);
      const marked = new Set((current ? [current] : list).flatMap(r => r.nodes));
      nodes.forEach((node,i) => node.classList.toggle("authored",marked.has(i)));
      view.hidden = records.hidden = share.hidden = clear.hidden = !list.length;
      if (!list.length) return;
      const chosen = person.selectedOptions[0];
      const url = new URL(chosen.dataset.link,location.origin);
      if (current) url.searchParams.set("record",current.id);
      share.href = url.href;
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
        clearSearch();
        select(indices[0]);
        move(0,0,0);
      }
    }
    function choose(requested,reset=true) {
      const chosen = person.selectedOptions[0];
      list = chosen.dataset.indices ? chosen.dataset.indices.split(",").map(i => publications[i]) : [];
      profile.href = chosen.dataset.profile || "/people/";
      profile.textContent = list.length ? "Profile ↗" : "All contributors →";
      records.replaceChildren(new Option("All mapped records (" + list.length + ")",""));
      for (const row of list) records.add(new Option(row.date + " · " + row.id + " · " + row.title,row.id));
      if (list.some(row => row.id === requested)) records.value = requested;
      render(reset);
    }
    person.addEventListener("change", () => choose());
    records.addEventListener("change", () => render(true));
    jump.addEventListener("change", () => {
      if (!jump.value) return;
      const index = Number(jump.value);
      jump.value = "";
      zoomToNode(index);
    });
    clear.addEventListener("click", () => {
      person.value = "";
      choose();
      person.focus();
    });
    const requested = params.get("author");
    person.value = requested || "";
    if (person.selectedIndex < 0) person.value = "";
    const record = params.get("record");
    choose(record,initial < 0);
    if ((requested && !person.value) || (record && !records.value)) {
      message.textContent = list.length ? "This record isn’t mapped to that contributor. Showing all their mapped work." :
        "This contributor link is unavailable in the published map.";
      message.hidden = false;
    }
  }
  atlas.querySelector(".note").hidden = false;
})();
