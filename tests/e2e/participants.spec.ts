import { test, expect } from "@playwright/test";

test("fleet groups 100 public accounts, filters, paginates, pauses and rejects old data", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled,"The published snapshot remains visible without scripts.");
  const now = Date.now();
  await page.clock.install({time:now});
  const names = Array.from({length:100},(_,i) => "fixture-" + String(i).padStart(3,"0"));
  let requests = 0;
  await page.route("**/api/v1/board", route => {
    requests++;
    return route.fulfill({ json:{schema:"sphincs-board/1", generated_at:new Date(now).toISOString(), tasks:[
      {id:"TASK-000001",active:100,holders:names},
      {id:"TASK-000002",active:2,holders:["Fixture-001"]},
    ]}});
  });
  await page.setViewportSize({width:390,height:844});
  await page.goto("/fleet/");
  await expect(page.locator("[data-fleet-count]")).toHaveText("At least 100 active accounts · 102 leases");
  const cards = page.locator(".participant");
  await expect(cards).toHaveCount(12);
  await expect(cards.nth(1)).toContainText("2 assignments");
  await page.locator("[data-fleet-next]").click();
  await expect(cards.first()).toContainText("fixture-012");
  await page.getByLabel("Filter active participants").fill("fixture-099");
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText("fixture-099");
  await expect(cards.first().locator("a")).toHaveAttribute("href","/node/TASK-000001/");
  await page.getByRole("button",{name:"Pause updates"}).click();
  await page.clock.fastForward(180000);
  expect(requests).toBe(1);
  await page.getByRole("button",{name:"Resume updates"}).click();
  await expect(page.locator("[data-fleet-time]")).toContainText("Refresh unavailable");
  await expect(cards.first()).toContainText("fixture-099");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("first tasks and hourly history are published without scripts", async ({page}) => {
  await page.goto("/");
  await expect(page.locator(".fleet-history rect")).toHaveCount(24);
  await expect(page.locator(".fleet-start").first().locator("[data-person]")).toBeVisible();
});
