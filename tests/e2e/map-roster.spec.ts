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
  await map.getByRole("link",{name:"@example-000"}).click();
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
      const positions = () => page.evaluate(() => ["[data-atlas]", "#counters"].map(selector =>
        document.querySelector(selector)!.getBoundingClientRect().top + scrollY));
      const before = await positions();
      release();
      await expect(page.locator("[data-map-total]")).toHaveText(online ? "0 active assignments on this map" : "Map activity unavailable");
      const after = await positions();
      for (const [i,y] of after.entries()) expect(Math.abs(y-before[i]!), "viewport " + width).toBeLessThanOrEqual(1);
    }
  }
});
