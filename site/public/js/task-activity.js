(() => {
  const map = document.querySelector("#activity-map .task-activity");
  const catalogue = document.querySelector("[data-fleet-view]");
  if (!map || !catalogue) return;
  const get = selector => map.querySelector(selector);
  const history = new Map(JSON.parse(map.dataset.history).map(([id,days,people,accounts,url]) =>
    [id,{days,people,accounts,url,count:days.reduce((a,b) => a+b,0)}]));
  const dates = JSON.parse(map.dataset.dates);
  const now = get("[data-now]"), weekly = get("[data-weekly]");
  const tiles = get("[data-tiles]");
  const rows = new Map();
  const tracks = new Map();
  let selected, live = !weekly, chosen = false, sample, expiry;
  const quantity = (n,word) => n + " " + word + (n === 1 ? "" : "s");
  function add(id,title,track,url) {
    if (rows.has(id)) return;
    if (!tracks.has(track)) {
      const label = document.createElement("h4");
      label.textContent = track.replaceAll("-"," ");
      const group = document.createElement("div");
      group.className = "ta-track";
      tracks.set(track,group);
      tiles.append(label,group);
    }
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.tile = id;
    const short = id === "unsolicited-finding" ? "Other" : id.replace(/^TASK-0*(?=\d)/,"");
    const badge = document.createElement("span");
    button.append(short," ",badge);
    button.tabIndex = -1;
    button.setAttribute("aria-pressed","false");
    button.addEventListener("click", () => {
      chosen = true;
      show(id);
    });
    tracks.get(track).append(button);
    rows.set(id,{button,title,url,short,badge});
  }
  for (const [id,title,track,url] of JSON.parse(catalogue.dataset.tasks).sort(([a],[b]) => a.localeCompare(b))) {
    add(id,title,track,url);
  }
  for (const [id,past] of history) if (!rows.has(id)) add(id,id,"Other",past.url);

  // One tab stop, in visual order even when tracks wrap to different widths.
  tiles.addEventListener("keydown", event => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const buttons = [...tiles.querySelectorAll("button")];
    const index = buttons.indexOf(event.target);
    if (index < 0) return;
    const keys = {ArrowRight:index+1,ArrowLeft:index-1,Home:0,End:buttons.length-1};
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const current = event.target.getBoundingClientRect();
      let best = Infinity;
      buttons.forEach((b,i) => {
        const pos = b.getBoundingClientRect();
        const distance = (pos.top-current.top)*(event.key === "ArrowDown" ? 1 : -1);
        const score = distance*1000 + Math.abs(pos.left-current.left);
        if (distance > 0 && score < best) { best = score; keys[event.key] = i; }
      });
    }
    if (!Object.hasOwn(keys,event.key)) return;
    event.preventDefault();
    const next = buttons[keys[event.key]];
    if (next) { next.focus(); next.click(); }
  });
  const chart = get("[data-bars]");
  const columns = dates.map(date => {
    const li = document.createElement("li");
    const count = document.createElement("span");
    const svg = document.createElementNS("http://www.w3.org/2000/svg","svg");
    svg.setAttribute("viewBox","0 0 28 40");
    svg.setAttribute("preserveAspectRatio","none");
    svg.setAttribute("aria-hidden","true");
    const rect = document.createElementNS(svg.namespaceURI,"rect");
    rect.setAttribute("width","28");
    rect.setAttribute("rx","3");
    svg.append(rect);
    li.append(count,svg,date.slice(-2));
    chart.append(li);
    return {li,count,rect};
  });
  function show(id) {
    if (!rows.has(id)) return;
    if (selected) {
      rows.get(selected).button.setAttribute("aria-pressed","false");
      rows.get(selected).button.tabIndex = -1;
    }
    selected = id;
    const {button,title,url,label} = rows.get(id);
    button.tabIndex = 0;
    button.setAttribute("aria-pressed","true");
    get("[data-id]").textContent = id;
    get("[data-title]").textContent = title;
    get("[data-count]").textContent = label;
    const link = get("[data-task-link]");
    link.href = url || "/board/task/#task=" + encodeURIComponent(id);
    link.textContent = url ? (id.startsWith("FND-") ? "Open finding →" : "Open task →") : "Live task details →";
    const current = sample?.get(id);
    const past = history.get(id);
    const list = get("[data-names]");
    // The board lists names per assignment. One person can hold multiple slots.
    const distinct = new Map();
    if (live && current) for (const login of current.holders) {
      const key = login.toLowerCase();
      if (!distinct.has(key)) distinct.set(key,login);
    }
    const unnamed = current ? current.active - current.holders.length : 0;
    get("[data-task-people]").textContent = live
      ? current ? quantity(distinct.size,"public name") + (unnamed ? " · " + quantity(unnamed,"assignment") + " without a public name" : "") : ""
      : quantity(past?.accounts ?? 0,"distinct account");
    const people = live ? [...distinct.values()].slice(0,4).map(login =>
      ["@" + login, "#participant=" + encodeURIComponent(login)]) : past?.people || [];
    const roster = get("[data-roster]");
    roster.hidden = !live || !current?.holders.length;
    if (!roster.hidden) roster.href = "#task=" + id;
    else roster.removeAttribute("href");
    const focused = list.contains(document.activeElement) && document.activeElement.href;
    list.replaceChildren();
    if (people.length) {
      list.append(live ? "On this task" : "Recent contributors");
      for (const [name,href] of people) {
        const a = document.createElement("a");
        a.textContent = name;
        a.href = href;
        list.append(a);
      }
    } else if (live && current?.active) list.textContent = "No public names listed.";
    if (focused) ([...list.children].find(a => a.href === focused) || button).focus({preventScroll:true});
    chart.hidden = live;
    if (live) return;
    const days = past?.days ?? dates.map(() => 0);
    const peak = Math.max(1,...days);
    columns.forEach(({li,rect,count},i) => {
      const n = days[i];
      li.title = dates[i] + " UTC · " + quantity(n,"start");
      li.setAttribute("aria-label",li.title);
      count.textContent = n;
      const height = n && Math.max(4,n*40/peak);
      rect.setAttribute("height",String(height));
      rect.setAttribute("y",String(40-height));
    });
  }
  function render(reset) {
    now.setAttribute("aria-pressed",String(live));
    weekly?.setAttribute("aria-pressed",String(!live));
    map.classList.toggle("ta-live",live);
    if (weekly) get("[data-cutoff]").hidden = live;
    get("[data-timing]").hidden = !live;
    let total = 0, best, high = -1;
    for (const [id,row] of rows) {
      const count = live ? sample?.get(id)?.active : (history.get(id)?.count ?? 0);
      row.label = count === undefined ? "No current data" : quantity(count,live ? "active assignment" : "start");
      row.button.title = id + " · " + row.title + " · " + row.label;
      row.badge.textContent = count ? "×" + count : "";
      row.button.setAttribute("aria-label",row.button.textContent.trim() + " · " + row.button.title);
      row.button.dataset.level = count === undefined ? "" : count >= 5 ? "3" : count >= 2 ? "2" : String(count);
      if ((count ?? -1) > high) { best = id; high = count; }
      total += count || 0;
    }
    get("[data-total]").textContent = live && !sample ? "No current data" :
      quantity(total,live ? "active assignment" : "start") + " · " + quantity(live ? sample.size : rows.size,"task");
    map.hidden = !rows.size;
    show((reset && best) || selected || rows.keys().next().value);
    if (reset && selected) {
      const box = tiles.parentElement;
      const top = rows.get(selected).button.getBoundingClientRect().top - box.getBoundingClientRect().top;
      if (top < 0 || top + 50 > box.clientHeight) box.scrollTop += top - box.clientHeight/2;
    }
  }
  function change(period) {
    if (period === live) return;
    // A selected tile stays put when comparing the two periods.
    live = period;
    render(!chosen);
    chosen = true;
  }
  now.onclick = () => change(true);
  if (weekly) weekly.onclick = () => change(false);
  function unavailable(message) {
    clearTimeout(expiry);
    sample = undefined;
    now.querySelector("span").textContent = "";
    get("[data-timing]").textContent = message;
    if (live) render(false);
  }
  // Reuse the roster's validated response. No extra per-task or per-person polling.
  document.addEventListener("fleet-board", ({detail:{tasks,at}}) => {
    clearTimeout(expiry);
    const active = tasks.reduce((sum,t) => sum + t.active,0);
    sample = new Map(tasks.map(t => [t.id,t]));
    const size = rows.size;
    for (const t of tasks) add(t.id,t.id,"Other",null);
    now.querySelector("span").textContent = active;
    get("[data-timing]").textContent = "Board checked " + new Date(at).toISOString().slice(11,19) + " UTC · Active assignments";
    if (!chosen && active && !map.contains(document.activeElement)) live = true;
    if (live || rows.size !== size) render(!chosen && !map.contains(document.activeElement));
    expiry = setTimeout(() => unavailable("Board check expired."),Math.max(0,at+120000-Date.now()));
  });
  document.addEventListener("fleet-unavailable", () => unavailable("Board unavailable."));
  document.addEventListener("fleet-pause", e => unavailable(e.detail ? "Updates paused." : "Checking the board…"));
  get("[data-timing]").textContent = "Checking the board…";
  render(true);
})();
