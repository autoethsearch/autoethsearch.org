// Reuse the published UTC day panels. Keep the table above the map stationary
// during playback, even when moving between empty and busy days.
export function mapReplay(atlas:HTMLElement) {
  const replay = atlas.querySelector<HTMLDetailsElement>("[data-replay]");
  const week = atlas.querySelector<HTMLDetailsElement>("[data-map-week]");
  if (!replay || !week) return;
  const days = [...week.querySelectorAll<HTMLButtonElement>("[data-map-day]")];
  const panels = [...week.querySelectorAll<HTMLElement>("[data-day-panel]")];
  if (days.length !== 7 || panels.length !== days.length) return;
  const topics = [...atlas.querySelectorAll<SVGGElement>("[data-node][data-topic]")];
  const frames = panels.map(panel => ({
    summary:panel.dataset.summary!,
    marked:new Set([...panel.querySelectorAll<HTMLElement>("[data-week-zoom]")].map(b=>Number(b.dataset.weekZoom))),
  }));
  if (!frames.some(frame => frame.marked.size) || !topics.length) return;
  const play = replay.querySelector("button")!;
  const slider = replay.querySelector("input")!;
  const status = replay.querySelector<HTMLElement>("[role=status]")!;
  const details = replay.querySelector<HTMLButtonElement>("[data-day-details]")!;
  let timer:ReturnType<typeof setInterval> | undefined;
  let index = 0;
  const end = frames.length-1;
  function paint(day:number) {
    index = day;
    const frame = frames[day]!;
    slider.value = String(day);
    slider.setAttribute("aria-valuetext",frame.summary);
    status.textContent = frame.summary;
    topics.forEach((topic,i)=>topic.classList.toggle("replayed",frame.marked.has(i)));
  }
  function stop() {
    clearInterval(timer);
    timer = undefined;
    play.textContent = index === end ? "Replay week" : index === 0 ? "Play week" : "Play";
  }
  const close = () => {
    stop();
    replay.open = false;
    atlas.classList.remove("replaying");
    for (const topic of topics) topic.classList.remove("replayed");
  };
  replay.addEventListener("toggle",()=>{
    if (!replay.open) return close();
    atlas.classList.add("replaying");
    const selected = days.findIndex(day=>day.getAttribute("aria-pressed")==="true");
    paint(selected >= 0 ? selected : end);
    stop();
  });
  play.addEventListener("click",()=>{
    if (timer !== undefined) return stop();
    if (index === end) paint(0);
    play.textContent = "Pause";
    timer = setInterval(()=>{
      if (!replay.open || document.hidden) return stop();
      paint(index+1);
      if (index === end) stop();
    },2000);
  });
  slider.addEventListener("input",()=>{paint(slider.valueAsNumber); stop();});
  document.addEventListener("visibilitychange",()=>{if (document.hidden) stop();});
  window.addEventListener("pagehide",stop);
  for (const day of days) day.addEventListener("click",close);
  week.addEventListener("toggle",()=>{if (replay.open) close();});
  details.addEventListener("click",async ()=>{
    stop();
    if (document.fullscreenElement) {
      try { await document.exitFullscreen(); }
      catch { status.textContent = "Exit full screen to view the chart."; return; }
    }
    close();
    week.open = true;
    const day = days[index]!;
    day.click();
    day.focus();
    day.scrollIntoView({block:"center"});
  });
  replay.hidden = false;
}
