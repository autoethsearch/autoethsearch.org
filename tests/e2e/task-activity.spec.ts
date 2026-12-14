import { test, expect } from "@playwright/test";

test("the fleet separates weekly starts from assignments and follows the live roster", async ({page,javaScriptEnabled}) => {
  let requests = 0;
  const holders = Array.from({length:100},(_,i) => "helper-" + i);
  await page.route("**/api/v1/board", route => {
    requests++;
    return route.fulfill({json:{schema:"sphincs-board/1", generated_at:new Date().toISOString(), tasks:[
      {id:"TASK-000001",active:100,holders}, {id:"TASK-000002",active:1,holders:[]},
      {id:"TASK-999999",active:3,holders:["other","OTHER"]},
    ]}});
  });
  await page.setViewportSize({width:320,height:820});
  await page.goto("/fleet/");
  const map = page.locator("#activity-map .task-activity");
  if (!javaScriptEnabled) {
    await expect(map).toBeHidden();
    await expect(page.locator("#week")).toBeVisible();
    await expect(page.locator("#work")).toBeVisible();
    return;
  }
  await expect(map.locator("[data-total]")).toContainText("104 active assignments");
  await expect(map.locator("[data-id]")).toHaveText("TASK-000001");
  await expect(map.locator("[data-names] a")).toHaveCount(4);
  await map.locator("[data-roster]").click();
  await expect(page.locator("[data-fleet-summary]")).toContainText("of 100 named participants");
  await map.locator("[data-tile='TASK-000002']").click();
  await expect(map.locator("[data-names]")).toHaveText("No public names listed.");
  await expect(map.locator("[data-roster]")).toBeHidden();
  await map.locator("[data-tile='TASK-999999']").click();
  await expect(map.locator("[data-task-people]")).toHaveText("1 public name · 1 assignment without a public name");
  await expect(map.locator("[data-task-link]")).toHaveAttribute("href","/board/task/#task=TASK-999999");
  await map.locator("[data-names] a").click();
  await expect(page.locator("[data-fleet-selection]")).toContainText("@other");
  await map.locator("[data-weekly]").click();
  await expect(map.locator("[data-id]")).toHaveText("TASK-999999");
  await expect(map.locator("[data-task-people]")).toHaveText("0 distinct accounts");
  await expect(map.locator("[data-total]")).toContainText("3 starts");
  await map.locator("[data-tile='TASK-000002']").click();
  await expect(map.locator("[data-count]")).toHaveText("1 start");
  await expect(map.locator("[data-task-people]")).toHaveText("1 distinct account");
  await map.locator("[data-now]").click();
  await expect(map.locator("[data-id]")).toHaveText("TASK-000002");
  await map.locator("[data-weekly]").click();
  await map.locator("[data-tile='FND-000004']").click();
  await expect(map.locator("[data-task-link]")).toHaveAttribute("href","/findings/FND-000004/");
  await map.locator("[data-tile='TASK-000002']").click();
  await expect(map.locator("[data-bars] li")).toHaveCount(7);
  await expect(map.locator("[data-bars] li").last()).toHaveAttribute("aria-label","2026-12-10 UTC · 1 start");
  await expect(map.locator("[data-names] a")).toHaveAttribute("href",/^\/people\//);
  await expect(map.locator("[data-names]")).not.toContainText("@other");
  await page.keyboard.press("Home");
  await expect(map.locator("[data-tile]").first()).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(map.locator("[data-tile]").nth(1)).toHaveAttribute("aria-pressed","true");
  await expect(map.locator('[data-tile][tabindex="0"]')).toHaveCount(1);
  expect(requests).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("expired data, pauses and outages never show idle counts as live", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  const now = Date.now();
  await page.clock.install({time:now});
  let failed = false;
  await page.route("**/api/v1/board", route => failed ? route.fulfill({status:503}) : route.fulfill({json:{
    schema:"sphincs-board/1",generated_at:new Date(now).toISOString(),
    tasks:[{id:"TASK-000001",active:1,holders:["helper"]}],
  }}));
  await page.goto("/fleet/");
  const map = page.locator("#activity-map .task-activity");
  const pause = page.locator("[data-pause-fleet]");
  await expect(map.locator("[data-names]")).toContainText("@helper");
  await pause.click();
  await expect(map.locator("[data-timing]")).toHaveText("Updates paused.");
  await expect(map.locator("[data-names] a")).toHaveCount(0);
  failed = true;
  await pause.click();
  await expect(map.locator("[data-timing]")).toHaveText("Board unavailable.");
  await expect(map.locator("[data-count]")).toHaveText("No current data");
  failed = false;
  await page.clock.fastForward(61000);
  await expect(map.locator("[data-names]")).toContainText("@helper");
  await page.locator(".participant a").first().focus();
  await page.clock.fastForward(61000);
  await expect(map.locator("[data-total]")).toHaveText("No current data");
  await expect(map.locator("[data-roster]")).toBeHidden();
  await map.locator("[data-weekly]").click();
  await expect(map.locator("[data-total]")).toContainText("3 starts");
});
