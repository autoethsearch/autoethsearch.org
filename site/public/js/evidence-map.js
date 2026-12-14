(() => {
  const atlas = document.querySelector("[data-atlas]");
  if (!atlas) return;
  const svg = atlas.querySelector("svg");
  const picker = atlas.querySelector("select");
  const details = atlas.querySelectorAll("[data-detail]");
  const nodes = [...svg.querySelectorAll("[data-node]")];
  const edges = svg.querySelectorAll("path");
  const offset = picker.querySelector("optgroup").children.length;
  const reader = atlas.querySelector("[aria-live]");
  function select(index, focus = false) {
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
    const term = search.value.toLowerCase().trim();
    svg.classList.toggle("with-records", !!recorded?.checked);
    for (const option of picker.options) {
      const index = option.index;
      const title = option.text + " " + details[index].querySelector("[data-focus]").dataset.focus;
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
  svg.addEventListener("pointerover", event => {
    const node = event.target.closest("[data-node]");
    hint.hidden = !node || node.classList.contains("selected") || event.pointerType === "touch";
    trace(hint.hidden ? -1 : Number(node.dataset.node));
    if (!hint.hidden) hint.textContent = picker.options[Number(node.dataset.node)].text;
  });
  function trace(index) {
    for (const edge of edges) {
      edge.classList.toggle("traced", Number(edge.dataset.from) === index || Number(edge.dataset.to)+offset === index);
    }
  }
  svg.addEventListener("pointerleave", () => { hint.hidden = true; trace(-1); });
  reader.addEventListener("focusin", event => trace(Number(event.target.dataset.go)));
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
  document.addEventListener("fleet-board", event => {
    const {tasks,at} = event.detail;
    const byId = new Map(tasks.map(t => [t.id,t]));
    const clock = new Date(at).toISOString().slice(11,19) + " UTC";
    for (const node of nodes.slice(0,offset)) {
      const row = byId.get(node.dataset.topic);
      const info = details[Number(node.dataset.node)].querySelector("[data-current-task]");
      node.classList.toggle("working", !!row?.active);
      info.hidden = !row?.active;
      info.textContent = row?.active ? row.active + (row.active === 1 ? " active assignment" : " active assignments") +
        (row.holders.length ? " · " + row.holders.slice(0,4).map(n => "@"+n).join(", ") : "") +
        (row.holders.length > 4 ? " +" + (row.holders.length-4) : "") + " · Checked " + clock : "";
    }
  });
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
  if (typeof ResizeObserver !== "undefined") new ResizeObserver(labelFiles).observe(svg);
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
  // Leave ordinary scrolling to the page. Zoom around the pointer on a trackpad pinch.
  svg.addEventListener("wheel", event => {
    if (!event.ctrlKey) return;
    event.preventDefault();
    const box = svg.getBoundingClientRect();
    move(0,0,Math.exp(-event.deltaY * .01),event.clientX-box.left-box.width/2,event.clientY-box.top-box.height/2);
  }, {passive:false});
  const pointers = new Map();
  let tap = null;
  const span = () => {
    const [a,b] = pointers.values();
    return b ? Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY) : 0;
  };
  svg.addEventListener("pointerdown", event => {
    if (event.button !== 0) return;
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
    if (!tap) move((event.clientX-last.clientX)/pointers.size,(event.clientY-last.clientY)/pointers.size,distance ? span()/distance : 1);
  });
  svg.addEventListener("pointerup", event => {
    const target = tap?.target.closest("[data-node]");
    if (target && pointers.has(event.pointerId)) select(Number(target.dataset.node));
    pointers.delete(event.pointerId);
    tap = null;
  });
  for (const type of ["pointercancel","lostpointercapture"]) {
    svg.addEventListener(type, event => { if (pointers.delete(event.pointerId)) tap = null; });
  }
  atlas.querySelector(".atlas-frame").hidden = false;
  // Only accept exact keys already rendered by the build. No URL input becomes markup or a link.
  const key = new URLSearchParams(location.search).get("focus");
  const initial = [...details].findIndex(item => item.querySelector("[data-focus]").dataset.focus === key);
  select(initial < 0 ? 8 : initial);
  if (initial >= 0) {
    move(0,0,2.4);
    centerSelection();
  }
  atlas.querySelector(".note").hidden = false;
})();
