import { test, expect } from "@playwright/test";

test("follow a mapped task through a large public roster and back", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  const names = Array.from({length:100},(_,i) => "example-" + String(i).padStart(3,"0"));
  await page.route("**/api/v1/board", route => route.fulfill({json:{
    schema:"sphincs-board/1", generated_at:new Date().toISOString(), tasks:[
      {id:"TASK-000101",active:100,holders:names},
      {id:"TASK-000109",active:2,holders:["other"]},
      {id:"TASK-000001",active:1,holders:["example-000"]},
    ],
  }}));
  await page.setViewportSize({width:320,height:820});
  await page.goto("/fleet/#map");
  const map = page.locator("[data-atlas]");
  await expect(map.locator("[data-map-total]")).toHaveText("102 active assignments on this map");
  await expect(map.locator("[data-map-jump]:visible")).toHaveCount(2);
  await expect(map.locator("[data-current-task]:visible a")).toHaveCount(1);
  await map.getByRole("searchbox").fill("no matching topic");
  await map.locator('[data-map-jump="0"]').click();
  await expect(map.locator("[data-scale]")).toHaveText("240%");
  await expect(map.locator(".selected")).toHaveAttribute("data-topic","TASK-000101");
  await expect(map.locator(".atlas-space")).toBeFocused();
  await expect(map.locator("[data-current-task]:visible a")).toHaveCount(5);
  await map.locator("[data-expand]").click();
  await expect(map.locator("[data-expand]")).toHaveText("Exit");
  await map.getByRole("link",{name:"All 100 public names"}).click();
  const selected = page.locator("[data-fleet-selection]");
  await expect(selected).toBeInViewport();
  await expect(map.locator("[data-expand]")).toHaveText("Expand");
  await map.getByRole("link",{name:"All 100 public names"}).click();
  await expect(selected).toBeInViewport();
  await expect(selected).toContainText("Participants on TASK-000101");
  await expect(selected.locator("a")).toBeHidden();
  await expect(page.locator("[data-fleet-summary]")).toHaveText("1–12 of 100 named participants");
  await expect(page.locator(".participant").first()).toContainText("1 assignment");
  await page.locator("[data-fleet-next]").click();
  await expect(page.locator(".participant").first()).toContainText("example-012");
  await page.locator(".participant").first().getByRole("link",{name:/View on map/}).click();
  await expect(page).toHaveURL(/focus=TASK-000101#map$/);
  await expect(map.locator(".selected")).toHaveAttribute("data-topic","TASK-000101");
  await map.locator("[data-current-task]:visible").getByRole("link",{name:"@example-000"}).click();
  await expect(selected).toContainText("Assignments for @example-000");
  await expect(page.locator(".participant")).toContainText("2 assignments");
  await selected.getByRole("button").click();
  await expect(page.locator("[data-fleet-summary]")).toContainText("101 named participants");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("paused, failed and expired boards remove map activity without changing the view", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  const now = Date.now();
  await page.clock.install({time:now});
  let fail = false;
  await page.route("**/api/v1/board", route => fail ? route.fulfill({status:503}) : route.fulfill({json:{
    schema:"sphincs-board/1",generated_at:new Date(now).toISOString(),
    tasks:[{id:"TASK-000109",active:1,holders:["Example"]}],
  }}));
  await page.goto("/fleet/#map");
  const info = page.locator("[data-current-task]:visible");
  const total = page.locator("[data-map-total]");
  const rings = page.locator("[data-topic].working");
  await expect(info).toContainText("@Example");
  await page.locator('[data-map-jump="8"]').click();
  const box = await page.locator(".atlas-space svg").getAttribute("viewBox");
  const pause = page.locator("[data-pause-fleet]");
  await pause.click();
  await expect(total).toHaveText("Updates paused");
  await expect(rings).toHaveCount(0);
  await expect(info).toHaveCount(0);
  fail = true;
  await pause.click();
  await expect(total).toHaveText("Map activity unavailable");
  await expect(page.locator("[data-map-jump]:visible")).toHaveCount(0);
  fail = false;
  await page.clock.fastForward(61000);
  await expect(rings).toHaveCount(1);
  // Holding keyboard focus on a participant pauses roster polling.
  await page.locator(".participant a").first().focus();
  await page.clock.fastForward(62000);
  await expect(rings).toHaveCount(0);
  await expect(total).toHaveText("Map activity unavailable");
  await expect(page.locator(".atlas-space svg")).toHaveAttribute("viewBox",box!);
});

test("the first board response keeps the home map and report in place", async ({page, javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  for (const width of [320,390,1440]) {
    for (const online of [true,false]) {
      await page.setViewportSize({width,height:900});
      let release!: () => void;
      const wait = new Promise<void>(resolve => { release = resolve; });
      await page.route("**/api/v1/board", async route => {
        await wait;
        await route.fulfill(online ? {json:{
          schema:"sphincs-board/1", generated_at:new Date().toISOString(),
          tasks:[{id:"TASK-000001",active:0,holders:[]}],
        }} : {status:503});
      }, {times:1});
      await page.goto("/");
      await page.evaluate(() => document.fonts.ready);
      const positions = () => page.evaluate(() => ["[data-atlas]", "#counters", ".fig-head"].map(selector =>
        document.querySelector(selector)!.getBoundingClientRect().top + scrollY));
      const before = await positions();
      release();
      await expect(page.locator("[data-map-total]")).toHaveText(online ? "0 active assignments on this map" : "Map activity unavailable");
      const after = await positions();
      for (const [i,y] of after.entries()) expect(Math.abs(y-before[i]!), "viewport " + width).toBeLessThanOrEqual(1);
    }
  }
});

test("mapped accounts highlight arrivals once across tasks and preserve the reader's view", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  const now = Date.now();
  await page.clock.install({time:now});
  await page.setViewportSize({width:320,height:820});
  const names = Array.from({length:100},(_,i) => "worker-" + String(i).padStart(3,"0"));
  let sample = 0;
  await page.route("**/api/v1/board", route => {
    const current = sample++;
    const holders = current ? [...names,"New-Person"] : names;
    return route.fulfill({json:{
      schema:"sphincs-board/1", generated_at:new Date(now+current*60000).toISOString(),
      tasks:[
        {id:"TASK-000101",active:holders.length+1,holders},
        {id:"TASK-000109",active:current ? 2 : 1,holders:current ? ["WORKER-000","new-person"] : ["worker-000"]},
        {id:"TASK-000001",active:1,holders:["outside"]},
      ],
    }});
  });
  await page.goto("/fleet/#map");
  const panel = page.locator("[data-map-arrivals]");
  const graph = page.locator(".atlas-space svg");
  const account = panel.locator("[data-arrival-handle]");
  await expect(panel).toContainText("1 of 100");
  await expect(panel).not.toContainText("New on the roster");
  await expect(graph.locator(".has-arrivals")).toHaveCount(0);
  const initial = await graph.getAttribute("viewBox");
  await page.mouse.move(0,0);
  await page.clock.fastForward(60000);
  await expect(panel).toContainText("1 of 101");
  await expect(panel).toContainText("Includes returning accounts");
  await expect(account).toHaveAttribute("href","/fleet/#participant=New-Person");
  await expect(graph.locator(".has-arrivals")).toHaveCount(2);
  await expect(graph).toHaveAttribute("viewBox",initial!);
  const next = panel.locator("[data-arrival-next]");
  await next.click();
  await expect(next).toBeFocused();
  await expect(account).toHaveText("@worker-000");
  await panel.locator("[data-arrival-prev]").click();
  await panel.locator("[data-arrival-zoom]").click();
  await expect(page.locator(".atlas-space")).toBeFocused();
  await expect(graph.locator(".selected")).toHaveAttribute("data-topic","TASK-000101");
  await expect(page.locator("[data-current-task]:visible a").first()).toHaveText("@New-Person");
  await expect(page.locator("[data-scale]")).toHaveText("240%");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await account.click();
  await expect(page.locator("[data-fleet-selection]")).toContainText("Assignments for @New-Person");
  await expect(page.locator(".participant")).toContainText("2 assignments");
  await page.locator("[data-pause-fleet]").click();
  await expect(panel).toBeHidden();
  await expect(graph.locator(".has-arrivals")).toHaveCount(0);
});

test("locate a followed account on every mapped topic without losing the roster", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  const names = Array.from({length:1000},(_,i) => "helper-" + i);
  await page.route("**/api/v1/board", route => route.fulfill({json:{
    schema:"sphincs-board/1", generated_at:new Date().toISOString(), tasks:[
      {id:"TASK-000101",active:names.length,holders:names},
      {id:"TASK-000109",active:1,holders:["HELPER-99"]},
    ],
  }}));
  await page.setViewportSize({width:320,height:820});
  await page.goto("/fleet/#participant=helper-99");
  const map = page.locator("[data-atlas]");
  const shortcut = page.locator("[data-follow-map]");
  await expect(shortcut).toHaveText("Show 2 topics on map");
  await shortcut.click();
  const field = map.getByLabel("Find an active participant");
  await expect(field).toHaveValue("@helper-99");
  await expect(map.locator(".account-match")).toHaveCount(2);
  await expect(map.locator("[data-arrival-position]")).toHaveText("1 of 1");
  await map.locator('[data-arrival-topic="8"]').click();
  await expect(map.locator(".selected")).toHaveAttribute("data-topic","TASK-000109");
  await expect(map.locator("[data-scale]")).toHaveText("240%");
  const view = await map.locator(".atlas-space svg").getAttribute("viewBox");
  await field.fill("HELPER-99");
  await expect(map.locator("[data-arrival-position]")).toHaveText("1 of 11");
  await field.press("ArrowLeft");
  await field.press("-");
  await expect(map.locator(".atlas-space svg")).toHaveAttribute("viewBox",view!);
  await field.fill("@absent");
  await expect(map.locator("[data-arrival-caption]")).toContainText("No matching public account");
  await expect(map.locator(".account-match")).toHaveCount(0);
  await map.locator("[data-arrival-clear]").click();
  await expect(field).toBeFocused();
  await expect(map.locator("[data-arrival-position]")).toHaveText("1 of 1000");
  await expect(page).toHaveURL(/#participant=helper-99$/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("filter mapped arrivals across bursts without losing the handle search or zoom", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  const now = Date.now();
  await page.clock.install({time:now});
  await page.setViewportSize({width:320,height:820});
  const burst = Array.from({length:100},(_,i) => "helper-" + i);
  let sample = 0;
  await page.route("**/api/v1/board", route => {
    const current = sample++;
    const holders = ["original"];
    if (current === 1 || current === 2) holders.push(...burst);
    if (current === 2) holders.push("last-helper");
    return route.fulfill({json:{
      schema:"sphincs-board/1", generated_at:new Date(now+current*60000).toISOString(),
      tasks:[
        {id:"TASK-000101",active:holders.length+1,holders},
        {id:"TASK-000109",active:1,holders:[current === 2 ? "LAST-helper" : "original"]},
      ],
    }});
  });
  await page.goto("/fleet/#map");
  const panel = page.locator("[data-map-arrivals]");
  const recent = panel.locator("[data-arrival-recent]");
  const all = panel.locator("[data-arrival-all]");
  const input = panel.locator("[data-arrival-query]");
  await expect(panel.locator("[data-arrival-handle]")).toHaveText("@original");
  await expect(recent).toBeHidden();
  await page.clock.fastForward(60000);
  await expect(recent).toHaveText("Recent arrivals · 100");
  await recent.click();
  await expect(recent).toHaveAttribute("aria-pressed","true");
  await expect(panel).toContainText("1 of 100");
  await panel.locator("[data-arrival-zoom]").click();
  const graph = page.locator(".atlas-space svg");
  const view = await graph.getAttribute("viewBox");
  await page.clock.fastForward(60000);
  await expect(recent).toHaveText("Recent arrivals · 101");
  await expect(all).toHaveText("All active · 102");
  await expect(page.locator("[data-current-task]:visible a").first()).toHaveText("@last-helper");
  await input.fill("@LAST-helper");
  await expect(panel).toContainText("1 of 1");
  await expect(panel.locator("[data-arrival-topics]")).toBeVisible();
  await input.fill("orig");
  await expect(panel).toContainText("No matching arrivals");
  await expect(all).toHaveText("All active · 1");
  await panel.locator("[data-arrival-clear]").click();
  await page.clock.fastForward(60000);
  await expect(recent).toHaveText("Recent arrivals · 0");
  await expect(panel.locator("[data-arrival-controls]")).toBeHidden();
  await all.click();
  await expect(panel.locator("[data-arrival-handle]")).toHaveText("@original");
  await expect(graph).toHaveAttribute("viewBox",view!);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("filter first tasks by mapped topic and keep the zoom target through a refresh", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  const now = Date.parse("2026-12-10T12:00Z");
  await page.clock.install({time:now});
  await page.setViewportSize({width:320,height:820});
  let sample = 0;
  await page.route("**/api/v1/board", route => {
    const n = sample++;
    const holders = n ? ["returning","newcomer","NEWCOMER"] : ["newcomer","NEWCOMER"];
    return route.fulfill({json:{
      schema:"sphincs-board/1", generated_at:new Date(now+n*60000).toISOString(),
      first_starts:n < 2 ? ["Newcomer","outside","other"].map(login=>({login,at:new Date(now-480000).toISOString()})) : [],
      tasks:[
        {id:"TASK-000101",active:2,holders:["other","Newcomer"]},
        {id:"TASK-000109",active:holders.length+1,holders},
        {id:"TASK-999999",active:1,holders:["outside"]},
      ],
    }});
  });
  await page.goto("/fleet/#map");
  const panel = page.locator("[data-map-arrivals]");
  const first = panel.locator("[data-arrival-first]");
  const topic = panel.locator("[data-arrival-scope-topic]");
  const account = panel.locator("[data-arrival-handle]");
  await expect(first).toHaveText("First tasks · 2");
  await first.click();
  await expect(topic.locator('option[value="8"]')).toHaveAttribute("label",/^1 account · /);
  await topic.selectOption("8");
  await expect(first).toHaveText("First tasks · 1");
  await expect(account).toHaveAttribute("href","/fleet/#participant=Newcomer");
  await expect(panel.locator("[data-arrival-first-note] a")).toHaveAttribute("href","/fleet/#first-starts");
  await expect(panel.locator('[data-arrival-topic="0"]')).toBeVisible();
  await panel.locator("[data-arrival-zoom]").click();
  await expect(page.locator("[data-topic].selected")).toHaveAttribute("data-topic","TASK-000109");
  const view = await page.locator(".atlas-space svg").getAttribute("viewBox");
  await page.clock.fastForward(60000);
  await expect(panel.locator("[data-arrival-recent]")).toHaveText("Recent arrivals · 2");
  await expect(topic.locator('option[value="8"]')).toHaveAttribute("label",/^2 accounts · /);
  await expect(page.locator("[data-current-task]:visible a")).toHaveCount(2);
  await expect(first).toHaveText("First tasks · 1");
  await account.focus();
  await page.clock.fastForward(60000);
  await expect(first).toHaveText("First tasks · 0");
  await expect(panel.locator("[data-arrival-query]")).toBeFocused();
  await expect(panel).toContainText("No matching first tasks");
  await panel.locator("[data-arrival-all]").click();
  await expect(account).toHaveText("@returning");
  await expect(topic).toHaveValue("8");
  await expect(page.locator(".atlas-space svg")).toHaveAttribute("viewBox",view!);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("exact map searches follow a public participant across topic changes and off the map", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  const now = Date.now();
  await page.clock.install({time:now});
  await page.setViewportSize({width:320,height:820});
  let sample = 0;
  await page.route("**/api/v1/board", route => {
    const ids = ["TASK-000101","TASK-000109","TASK-000999"];
    const current = ids[sample++] ?? "TASK-000999";
    return route.fulfill({json:{
      schema:"sphincs-board/1", generated_at:new Date(now+(sample-1)*60000).toISOString(),
      tasks:ids.map(id => id === current ? {id,active:2,holders:["Public-helper"]} : {id,active:0,holders:[]}),
    }});
  });
  await page.goto("/fleet/#map");
  const map = page.locator("[data-atlas]");
  const input = map.locator("[data-arrival-query]");
  const zoom = map.locator("[data-arrival-zoom]");
  const link = map.locator("[data-arrival-elsewhere]");
  await input.fill("@PUBLIC-helper");
  await zoom.click();
  const view = await map.locator(".atlas-space svg").getAttribute("viewBox");
  await zoom.focus();
  await page.clock.fastForward(60000);
  await expect(map.locator(".account-match")).toHaveAttribute("data-topic","TASK-000109");
  await expect(input).toBeFocused();
  await page.clock.fastForward(60000);
  await expect(map.locator(".account-match")).toHaveCount(0);
  await expect(map.locator(".atlas-space svg")).toHaveAttribute("viewBox",view!);
  await expect(link).toHaveAttribute("href","/fleet/#participant=Public-helper");
  await expect(map.locator("[data-arrival-caption]")).toContainText("outside the map");
  await input.fill("@unknown");
  await expect(link).not.toHaveAttribute("href",/.+/);
  await input.fill("@public-helper");
  await link.click();
  await expect(page.locator("[data-fleet-selection]")).toContainText("Assignments for @Public-helper");
  await page.locator("[data-pause-fleet]").click();
  await expect(link).toBeHidden();
  await expect(link).not.toHaveAttribute("href",/.+/);
});

test("topic bars compare distinct public accounts and zoom to recent arrivals", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  const now = Date.now();
  await page.clock.install({time:now});
  await page.setViewportSize({width:320,height:820});
  let sample = 0;
  await page.route("**/api/v1/board", route => {
    const current = sample++;
    const names = current ? ["original","other","fresh","FRESH"] : ["original","other"];
    return route.fulfill({json:{
      schema:"sphincs-board/1",generated_at:new Date(now+current*60000).toISOString(),
      tasks:[
        {id:"TASK-000101",active:names.length+1,holders:names},
        {id:"TASK-000109",active:1,holders:[current ? "Fresh" : "original"]},
        {id:"TASK-000001",active:1,holders:["outside"]},
      ],
    }});
  });
  await page.goto("/fleet/#map");
  const chart = page.locator("[data-map-participation]");
  await expect(chart.locator("summary")).toContainText("2 accounts · 0 recent");
  await chart.locator("summary").click();
  const first = chart.locator('[data-participation-row="0"]');
  const second = chart.locator('[data-participation-row="8"]');
  await expect(chart.locator("[data-participation-row]:visible")).toHaveCount(2);
  await expect(second.locator("[data-participation-bar]")).toHaveAttribute("width","50%");
  await expect(second.locator("[data-participation-recent]")).toBeDisabled();
  await page.clock.fastForward(60000);
  await expect(chart.locator("summary")).toContainText("3 accounts · 1 recent");
  await expect(first.locator("[data-participation-count]")).toHaveText("3");
  await expect(first.locator("[data-participation-bar]")).toHaveAttribute("width","100%");
  await expect(second.locator("[data-participation-stripe]")).toHaveAttribute("width",/^33\.33/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await second.locator("[data-participation-recent]").click();
  await expect(page.locator("[data-arrival-scope-topic]")).toHaveValue("8");
  await expect(page.locator("[data-arrival-recent]")).toHaveAttribute("aria-pressed","true");
  await expect(page.locator("[data-arrival-handle]")).toHaveText("@fresh");
  await expect(page.locator(".atlas-space")).toBeFocused();
  await expect(page.locator(".atlas-space .selected")).toHaveAttribute("data-topic","TASK-000109");
  await first.locator("[data-participation-all]").click();
  await expect(page.locator("[data-arrival-position]")).toContainText("1 of 3");
  await page.locator("[data-pause-fleet]").click();
  await expect(chart).toBeHidden();
});

test("quiet topics require reported space, even with no public names", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  const base = {active:0,holders:[],state:"open",slots:3,fulfilled:2};
  await page.route("**/api/v1/board", route => route.fulfill({json:{
    schema:"sphincs-board/1", generated_at:new Date().toISOString(), tasks:[
      {...base,id:"TASK-000101"}, {...base,id:"TASK-000102",active:1},
      {...base,id:"TASK-000103",state:"paused"}, {...base,id:"TASK-000104",fulfilled:3},
      {...base,id:"TASK-000105",slots:0}, {...base,id:"TASK-000106",fulfilled:-1},
      {id:"TASK-000107",active:0,holders:[]}, {...base,id:"TASK-000001"},
    ],
  }}));
  await page.setViewportSize({width:320,height:820});
  await page.goto("/fleet/#map");
  const quiet = page.locator("[data-quiet-topics]");
  await expect(quiet.locator("summary")).toContainText("2 topics");
  await quiet.locator("summary").click();
  await expect(quiet.locator("[data-quiet-topic]:visible")).toHaveCount(2);
  await expect(quiet.locator("[data-quiet-scope]")).toContainText("Occupancy only");
  await expect(quiet).toContainText("1 free slot · 2 submitted");
  await expect(quiet).toContainText("No slot limit · 2 submitted");
  expect(await quiet.evaluate(el=>el.scrollWidth <= el.clientWidth)).toBe(true);
  await quiet.getByRole("button",{name:/Zoom to Q5/}).click();
  await expect(page.locator("[data-atlas] .selected")).toHaveAttribute("data-topic","TASK-000105");
  await expect(page.locator(".atlas-space")).toBeFocused();
  await page.evaluate(()=>document.dispatchEvent(new CustomEvent("fleet-unavailable")));
  await expect(quiet).toBeHidden();
});

test("quiet topics use dispatcher counts and discard an inconsistent pool without losing activity", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.clock.install({time:new Date("2030-01-02T00:00:00Z")});
  const base = {active:0,holders:[],state:"open",slots:3,fulfilled:0};
  const tasks = [{...base,id:"TASK-000101"}, {...base,id:"TASK-000102"},
    {...base,id:"TASK-000103",active:1,holders:["helper"]}, {...base,id:"TASK-000104",slots:0}];
  let free = 1;
  await page.route("**/api/v1/board", route => route.fulfill({json:{
    schema:"sphincs-board/1",generated_at:free === 1 ? "2030-01-02T00:00:00Z" : "2030-01-02T00:01:00Z",
    tasks,assignment_capacity:{free,uncapped:1},assignment_slots:[["TASK-000102",1],["TASK-000104",0]],
  }}));
  await page.goto("/fleet/#map");
  const quiet = page.locator("[data-quiet-topics]");
  await quiet.locator("summary").click();
  await expect(quiet.locator("[data-quiet-scope]")).toContainText("automatic assignment pool");
  await expect(quiet.locator("[data-quiet-topic]:visible")).toHaveCount(2);
  await expect(quiet.locator("[data-quiet-topic]:visible").first()).toContainText("TASK-000102");
  await expect(quiet).toContainText("1 free slot · 0 submitted");
  free = 2;
  await page.clock.fastForward(60000);
  await expect(quiet).toBeHidden();
  await expect(page.locator("[data-map-total]")).toContainText("1 active assignment");
});

test("fit a participant's topics again after a live change without moving the reader", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.clock.install({time:new Date("2030-01-02T00:00:00Z")});
  let moved = false;
  await page.route("**/api/v1/board", route => route.fulfill({json:{
    schema:"sphincs-board/1",generated_at:moved ? "2030-01-02T00:01:00Z" : "2030-01-02T00:00:00Z",
    tasks:["TASK-000101","TASK-000102","TASK-000107","TASK-000113"].map((id,i) => {
      const assigned = moved === (i >= 2);
      return {id,active:assigned ? 1 : 0,holders:assigned ? ["roamer"] : []};
    }),
  }}));
  await page.setViewportSize({width:320,height:820});
  await page.goto("/fleet/#participant=roamer");
  await page.locator("[data-follow-map]").click();
  const map = page.locator("[data-atlas]");
  const svg = map.locator(".atlas-space svg");
  const fit = map.getByRole("button",{name:"Fit all 2 topics for @roamer"});
  const ringsInside = () => svg.evaluate(el => {
    const {x,y,width,height} = (el as SVGSVGElement).viewBox.baseVal;
    const matches = el.querySelectorAll<SVGGElement>(".account-match");
    return matches.length === 2 && [...matches].every(node => {
      const {e,f} = node.transform.baseVal.getItem(0).matrix;
      return e-27 >= x && e+27 <= x+width && f-27 >= y && f+27 <= y+height;
    });
  });
  await expect(map.locator("[data-scale]")).toHaveText("240%");
  expect(await ringsInside()).toBe(true);
  const view = await svg.getAttribute("viewBox");
  moved = true;
  await page.clock.fastForward(60000);
  await expect(svg.locator('[data-topic="TASK-000113"]')).toHaveClass(/account-match/);
  await expect(svg).toHaveAttribute("viewBox",view!);
  expect(await ringsInside()).toBe(false);
  await fit.focus();
  await page.keyboard.press("Enter");
  await expect(map.locator(".atlas-space")).toBeFocused();
  expect(await ringsInside()).toBe(true);
  await expect(map.locator("[data-arrival-status]")).toContainText("Showing all 2 topics for @roamer");
  await expect(map.locator("[data-arrival-query]")).toHaveValue("@roamer");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("search a first assignment beyond the board preview on the map and roster", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  const now = Date.now();
  const names = Array.from({length:125},(_,i) => "helper-" + i);
  await page.route("**/api/v1/board", route => route.fulfill({json:{
    schema:"sphincs-board/1", generated_at:new Date(now).toISOString(),
    first_start_count:names.length,
    first_starts:names.slice(0,100).map((login,i)=>({login,at:new Date(now-i*1000).toISOString()})),
    first_start_ages:names.slice(100).map((login,i)=>[login,(100+i)*1000]),
    first_tasks:[["helper-124","TASK-000109"]],
    tasks:[{id:"TASK-000101",active:names.length,holders:names},{id:"TASK-000109",active:1,holders:["helper-124"]}],
  }}));
  await page.goto("/fleet/#map");
  const panel = page.locator("[data-map-arrivals]");
  const first = panel.locator("[data-arrival-first]");
  await expect(first).toHaveText("First tasks · 125");
  await first.click();
  await panel.locator("[data-arrival-query]").fill("helper-124");
  await expect(panel.locator("[data-arrival-handle]")).toHaveText("@helper-124");
  await expect(panel.locator("[data-first-limit]")).toBeHidden();
  await expect(panel.locator("[data-arrival-caption]")).toContainText("Started on");
  await panel.locator("[data-arrival-zoom]").click();
  await expect(page.locator("[data-topic].selected")).toHaveAttribute("data-topic","TASK-000109");
  await panel.locator("[data-arrival-first-note] a").click();
  await expect(page.locator("[data-fleet-summary]")).toContainText("1–12 of 125 first tasks");
  await page.getByRole("searchbox", { name: "Filter active participants", exact: true }).fill("helper-124");
  await expect(page.getByRole("button",{name:"Follow @helper-124"})).toBeVisible();
  await expect(page.locator("[data-fleet-grid] .participant-topic").first()).toContainText("First task ·");
});

test("browse six mapped participants at a time and frame all topics for one person", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  const names = Array.from({length:13},(_,i) => "helper-" + String(i).padStart(2,"0"));
  await page.route("**/api/v1/board", route => route.fulfill({json:{
    schema:"sphincs-board/1", generated_at:new Date().toISOString(), tasks:[
      {id:"TASK-000101",active:13,holders:names},
      {id:"TASK-000109",active:1,holders:["HELPER-07"]},
    ],
  }}));
  await page.setViewportSize({width:320,height:820});
  await page.goto("/fleet/#map");
  const map = page.locator("[data-atlas]");
  const group = map.locator("[data-arrival-group]");
  await expect(group.locator("summary")).toContainText("1–6 of 13");
  await group.locator("summary").click();
  const cards = group.locator("[data-map-person]:visible");
  await expect(cards).toHaveCount(6);
  const svg = map.locator(".atlas-space svg").first();
  const initial = await svg.getAttribute("viewBox");
  const jump = group.getByLabel("Page",{exact:true});
  await expect(jump).toHaveAttribute("max","3");
  await group.locator("[data-group-last]").click();
  await expect(cards.first()).toContainText("@helper-12");
  await expect(group.locator("[data-group-last]")).toBeDisabled();
  await expect(jump).toHaveValue("3");
  await jump.fill("4");
  await jump.press("Enter");
  await expect(cards.first()).toContainText("@helper-12");
  await jump.fill("2");
  await jump.press("Enter");
  await expect(cards.first()).toBeFocused();
  await expect(cards.first()).toContainText("@helper-06");
  await expect(svg).toHaveAttribute("viewBox",initial!);
  await cards.nth(1).press("Enter");
  await expect(svg).toBeInViewport({ratio:0.9});
  await expect(map.locator(".atlas-space")).toBeFocused();
  await expect(map.locator(".account-match")).toHaveCount(2);
  await expect(map.locator("[data-arrival-handle]")).toHaveAttribute("href","/fleet/#participant=helper-07");
  await group.locator("[data-group-next]").click();
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText("@helper-12");
  await group.locator("[data-group-start]").click();
  await expect(cards.first()).toContainText("@helper-00");
  await map.locator("[data-arrival-query]").fill("@helper-07");
  await expect(group).toBeHidden();
  await expect(map.locator("[data-arrival-position]")).toContainText("1 of 1");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("an incomplete refresh never creates a false departure or arrival", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  const now = Date.now();
  await page.clock.install({time:now});
  const rows = [
    {id:"TASK-000101",active:1,holders:["stays"]},
    {id:"TASK-000102",active:1,holders:["also-stays"]},
  ];
  let step = 0;
  await page.route("**/api/v1/board", route => route.fulfill({json:{
    schema:"sphincs-board/1",generated_at:new Date(now+step*60000).toISOString(),
    tasks:step === 1 ? [rows[0],{id:"TASK-000103",active:0,holders:[]}] : rows,
  }}));
  await page.goto("/fleet/");
  const total = page.locator("[data-map-total]");
  const count = page.locator("[data-fleet-count]");
  await expect(total).toContainText("2 active assignments");
  step++;
  await page.clock.fastForward(60000);
  await expect(page.locator("[data-fleet-time]")).toContainText("Incomplete board");
  await expect(count).toHaveText("Last check · 2 active accounts · 2 leases");
  await expect(total).toHaveText("Map activity unavailable");
  step++;
  await page.clock.fastForward(60000);
  await expect(total).toContainText("2 active assignments");
  await expect(count).toHaveText("2 active accounts · 2 leases");
  await expect(page.locator("[data-arrivals]")).toBeHidden();
  await expect(page.locator(".atlas-space .has-arrivals")).toHaveCount(0);
});

test("a board delay keeps the last reading and guards manual retries and resume", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  const now = Date.parse("2030-01-02T00:00:00Z");
  await page.clock.install({time:now-1000});
  await page.clock.pauseAt(now);
  let reads = 0;
  await page.route("**/api/v1/board", route => ++reads === 2
    ? route.fulfill({status:429,headers:{"Retry-After":"90"}})
    : route.fulfill({json:{schema:"sphincs-board/1",generated_at:new Date(now+(reads===1?0:150000)).toISOString(),
      tasks:[{id:"TASK-000101",active:1,holders:["helper"]}]}}));
  await page.goto("/fleet/");
  const count = page.locator("[data-fleet-count]");
  await expect(count).toContainText("1 active account");
  await page.clock.fastForward(60000);
  const retry = page.locator("[data-roster-retry]");
  await expect(retry).toHaveAttribute("aria-disabled","true");
  await expect(retry).toContainText("00:02:30 GMT");
  await retry.evaluate(button => (button as HTMLButtonElement).click());
  const pause = page.locator("[data-pause-fleet]");
  await pause.click();
  await pause.click();
  await page.clock.fastForward(60000);
  await expect(count).toContainText("Last check");
  await expect(page.locator("[data-fleet-time]")).toContainText("Last check 00:00:00 UTC");
  expect(reads).toBe(2);
  await page.clock.fastForward(31000);
  await retry.click();
  await expect(retry).toBeHidden();
  expect(reads).toBe(3);
});

test("map counts public accounts once per area and lets people browse recent arrivals", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  const now = Date.now();
  await page.clock.install({time:now});
  await page.setViewportSize({width:320,height:820});
  const names = Array.from({length:100},(_,i) => "helper-" + i);
  let sample = 0;
  await page.route("**/api/v1/board", route => {
    const n = sample++;
    return route.fulfill({ json:{
      schema:"sphincs-board/1", generated_at:new Date(now+n*60000).toISOString(),
      tasks:[
        {id:"TASK-000101",active:103,holders:[...names,"Helper-1"]},
        {id:"TASK-000102",active:2,holders:["helper-1",...(n ? ["late"] : [])]},
        {id:"TASK-000106",active:3,holders:[]},
        {id:"TASK-000109",active:2,holders:["HELPER-0",...(n ? ["Late"] : [])]},
        {id:"TASK-000001",active:1,holders:["elsewhere"]},
      ],
    }});
  });
  await page.goto("/fleet/#map");
  const map = page.locator("[data-atlas]");
  const people = map.locator("[data-map-people]");
  const arrivals = map.locator("[data-map-recent]");
  const groups = map.locator("[data-area-count]");
  const count = map.locator('[data-topic="TASK-000101"] [data-topic-count]');
  await expect(people).toHaveText("100 active public accounts");
  await expect(arrivals).toBeHidden();
  await expect(groups).toHaveText(["100 accounts","0 accounts","1 account"]);
  await expect(map.locator("[data-map-total]")).toHaveText("110 active assignments on this map");
  await expect(count).toBeHidden();
  const signing = map.getByRole("button",{name:"Signing",exact:true});
  await expect(signing).toHaveAccessibleDescription("100 accounts");
  await signing.click();
  await expect(count).toBeVisible();
  await expect(count).toHaveText("100");
  await expect(map.locator('[data-topic="TASK-000106"] [data-topic-count]')).toBeHidden();
  const graph = map.locator(".atlas-space > svg");
  const view = await graph.getAttribute("viewBox");
  await page.clock.fastForward(60000);
  await expect(people).toHaveText("101 active public accounts");
  await expect(arrivals).toHaveText("1 arrival · 10 min");
  await expect(groups).toHaveText(["101 accounts","0 accounts","2 accounts"]);
  await arrivals.click();
  await expect(map.locator("[data-arrival-recent]")).toBeFocused();
  await expect(map.locator("[data-arrival-handle]")).toHaveText("@late");
  await expect(map.locator("[data-arrival-position]")).toContainText("1 of 1");
  await people.click();
  await expect(map.locator("[data-arrival-query]")).toBeFocused();
  await expect(map.locator("[data-arrival-position]")).toContainText("of 101");
  await expect(graph).toHaveAttribute("viewBox",view!);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(320);
  await page.locator("[data-pause-fleet]").click();
  await expect(people).toBeHidden();
  await expect(groups).toHaveText(["","",""]);
  await expect(count).toHaveText("");
  await expect(signing).not.toHaveAttribute("aria-describedby");
});
