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
    empty.hidden = true;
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
    nodes.forEach((node,i) => node.classList.toggle("lit", lit.has(i)));
    reader.scrollTop = 0;
    labelFiles();
    if (focus) picker.focus({preventScroll:true});
  }
  picker.addEventListener("change", () => select(picker.selectedIndex));
  reader.addEventListener("click", event => {
    const button = event.target.closest("[data-go]");
    if (button) select(Number(button.dataset.go), true);
  });
  const search = atlas.querySelector("input");
  const hint = atlas.querySelector(".atlas-hint");
  const space = atlas.querySelector(".atlas-space");
  function clearSearch() {
    search.value = "";
    for (const option of picker.options) option.hidden = false;
  }
  search.addEventListener("input", () => {
    const term = search.value.toLowerCase().trim();
    for (const option of picker.options) option.hidden = !option.text.toLowerCase().includes(term);
    const match = [...picker.options].findIndex(o => !o.hidden);
    if (match >= 0) { select(match); move(0,0,0); }
    else {
      picker.selectedIndex = -1;
      details.forEach(el => { el.hidden = true; });
      reader.prepend(empty);
    }
    empty.hidden = match >= 0;
  });
  const empty = document.createElement("p");
  empty.textContent = "No matches. Try Lean or EVM.";
  svg.addEventListener("pointerover", event => {
    const node = event.target.closest("[data-node]");
    hint.hidden = !node || event.pointerType === "touch";
    if (!hint.hidden) hint.textContent = picker.options[Number(node.dataset.node)].text;
  });
  svg.addEventListener("pointerleave", () => { hint.hidden = true; });
  let x = 0, y = 0, scale = 1;
  // Position file names in graph units. Give selected connections first choice of space.
  function labelFiles() {
    const labels = [...svg.querySelectorAll(".file-label")];
    const used = [];
    labels.sort((a,b) => Number(b.parentNode.classList.contains("lit")) - Number(a.parentNode.classList.contains("lit")));
    for (const label of labels) {
      label.classList.remove("show");
      if (scale < 2) continue;
      const pos = label.parentNode.transform.baseVal.getItem(0).matrix;
      const half = label.getComputedTextLength()/2 + 2;
      for (const dy of [-8,12]) {
        const cy = pos.f + dy;
        if (used.some(box => Math.abs(cy-box.y) < 8 && Math.abs(pos.e-box.x) < half+box.half)) continue;
        used.push({x:pos.e,y:cy,half});
        label.setAttribute("y",dy);
        label.classList.add("show");
        break;
      }
    }
  }
  function move(dx, dy, factor, cx = 0, cy = 0) {
    const next = Math.min(6, Math.max(1, scale * factor));
    const limit = 270 * (1 - 1 / next);
    const clamp = n => Math.max(-limit, Math.min(limit, n));
    const unit = 540 / Math.min(svg.clientWidth, svg.clientHeight);
    x = clamp(x + unit * (cx * (1 / scale - 1 / next) - dx / scale));
    y = clamp(y + unit * (cy * (1 / scale - 1 / next) - dy / scale));
    scale = next;
    atlas.querySelector("[data-scale]").textContent = Math.round(scale * 100) + "%";
    labelFiles();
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
  select(8);
  atlas.querySelector(".note").hidden = false;
})();
