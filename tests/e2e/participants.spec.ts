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

test("home participation credit stays useful without an active roster", async ({page}) => {
  await page.route("**/api/v1/board", route => route.fulfill({ status:503 }));
  await page.goto("/");
  const recent = page.locator("[data-recent-crew]");
  await expect(recent.locator("time")).toHaveText(/^\d{4}-\d\d-\d\d UTC$/);
  await expect(page.locator("[data-live-crew]")).toBeHidden();
  await recent.locator("a").last().click();
  await expect(page.locator("#latest-starters")).toBeInViewport();
  await page.goBack();
  await recent.locator("a").first().click();
  await expect(page).toHaveURL(/\/people\/[^/]+\/$/);
});

test("a live handle opens only that person's assignments and offers their published profile", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.route("**/api/v1/board", route => route.fulfill({json:{
    schema:"sphincs-board/1", generated_at:new Date().toISOString(), tasks:[
      {id:"TASK-000001",active:3,holders:["Alice-Fixture","alice-fixture2"]},
      {id:"TASK-000002",active:1,holders:["alice-fixture"]},
    ],
  }}));
  await page.goto("/");
  const person = page.locator("[data-crew-person]");
  await expect(person).toContainText("@Alice-Fixture");
  await expect(page.locator("[data-crew-label]")).toContainText("Working now");
  await person.click();
  await expect(page).toHaveURL(/\/fleet\/#participant=Alice-Fixture$/);
  const selected = page.locator("[data-fleet-selection]");
  await expect(selected).toBeInViewport();
  await expect(selected.locator("a")).toHaveAttribute("href","/people/alice-fixture/");
  await selected.locator("a").click();
  await page.getByRole("link",{name:"Check current work"}).click();
  await expect(page).toHaveURL(/\/fleet\/#participant=alice-fixture$/);
  await expect(selected).toBeInViewport();
  await expect(page.locator(".participant")).toHaveCount(1);
  await expect(page.locator(".participant")).toContainText("2 assignments");
  await selected.getByRole("button").click();
  await expect(page.locator(".participant")).toHaveCount(2);
  await expect(page).toHaveURL(/#participants$/);
  await page.goto("/fleet/#participant=left");
  await expect(page.locator("[data-fleet-summary]")).toContainText("roster may have changed");
  await expect(selected.locator("a")).toBeHidden();
  await page.getByLabel("Filter active participants").fill("fixture2");
  await expect(selected).toBeHidden();
  await expect(page.locator(".participant")).toHaveCount(1);
});

test("new arrivals take priority over existing names, then return to dated history on stale data", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  const now = Date.now();
  await page.clock.install({time:now});
  await page.setViewportSize({width:320,height:800});
  let requests = 0;
  const name = "b".repeat(39);
  await page.route("**/api/v1/board", route => {
    const i = requests++;
    const holders = i === 0 ? ["Alice"] : ["Alice", name];
    return route.fulfill({json:{schema:"sphincs-board/1",generated_at:new Date(now+(i===1 ? 60000 : 0)).toISOString(),
      tasks:[{id:"TASK-000001",active:holders.length+1,holders}]}});
  });
  await page.goto("/");
  await expect(page.locator("[data-crew-person]")).toContainText("@Alice");
  await page.clock.fastForward(60000);
  await expect(page.locator("[data-crew-label]")).toContainText("New on the roster");
  await expect(page.locator("[data-arrivals] a")).toHaveAttribute("href","/fleet/#participant="+name);
  await expect(page.locator("[data-crew-person]")).toHaveAttribute("href","/fleet/#participant="+name);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.clock.fastForward(60000);
  await expect(page.locator("[data-live-crew]")).toBeHidden();
  await expect(page.locator("[data-recent-crew]")).toBeVisible();
  expect(requests).toBe(3);
});

test("unnamed assignments stay out of the spotlight and a paused check loses its live label", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.route("**/api/v1/board", route => route.fulfill({json:{
    schema:"sphincs-board/1", generated_at:new Date().toISOString(),
    tasks:[{id:"TASK-000001",active:3,holders:[]}],
  }}));
  await page.goto("/");
  const count = page.locator("[data-fleet-count]");
  await expect(count).toHaveText("No public names · 3 leases");
  await expect(page.locator("[data-live-crew]")).toBeHidden();
  await expect(page.locator("[data-recent-crew]")).toBeVisible();
  await page.getByRole("button",{name:"Pause updates"}).click();
  await expect(count).toHaveText("Last check · No public names · 3 leases");
  await page.getByRole("button",{name:"Resume updates"}).click();
  await expect(count).toHaveText("No public names · 3 leases");
});

test("profiles link straight to published assignments if the fleet script cannot run", async ({page}) => {
  await page.route("**/js/fleet.js", route => route.abort());
  await page.goto("/people/alice-fixture/");
  const shortcut = page.getByRole("link",{name:"Published assignments"});
  await expect(shortcut).toHaveAttribute("href","#leases-h");
  await shortcut.click();
  await expect(page.locator("#leases-h")).toBeInViewport();
});

test("an unavailable board offers published work and a retry that preserves the requested person", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  let requests = 0;
  await page.setViewportSize({width:320,height:800});
  await page.route("**/api/v1/board", route => {
    requests++;
    if (requests === 1) return route.fulfill({status:503});
    return route.fulfill({json:{schema:"sphincs-board/1", generated_at:new Date().toISOString(),
      tasks:[{id:"TASK-000001",active:2,holders:["ALICE-FIXTURE","Bob"]}]}});
  });
  await page.goto("/people/alice-fixture/");
  await page.getByRole("link",{name:"Check current work"}).click();
  const fallback = page.locator("[data-fleet-fallback]");
  await expect(fallback).toBeInViewport();
  await expect(fallback.locator("a")).toHaveAttribute("href","/people/alice-fixture/#leases-h");
  await page.getByRole("button",{name:"Pause updates"}).click();
  await expect(fallback.locator("button")).toBeDisabled();
  await page.getByRole("button",{name:"Resume updates"}).click();
  await expect(fallback).toBeHidden();
  await expect(page.locator(".participant")).toHaveCount(1);
  await expect(page.locator(".participant")).toContainText("ALICE-FIXTURE");
  expect(requests).toBe(2);
});

test("a missing profile falls back to the published fleet, with manual retry", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  let healthy = false;
  await page.route("**/api/v1/board", route => healthy ? route.fulfill({json:{
    schema:"sphincs-board/1", generated_at:new Date().toISOString(),
    tasks:[{id:"TASK-000001",active:0,holders:[]}],
  }}) : route.fulfill({status:503}));
  await page.goto("/fleet/#participant=unpublished");
  const fallback = page.locator("[data-fleet-fallback]");
  await expect(fallback.locator("a")).toHaveAttribute("href","#work");
  healthy = true;
  await fallback.getByRole("button",{name:"Try again"}).click();
  await expect(fallback).toBeHidden();
  await expect(page.locator("[data-fleet-summary]")).toContainText("roster may have changed");
  await expect(page.locator("[data-fleet-view]")).toBeInViewport();
});

test("the fleet lookup includes named profiles outside the task snapshot", async ({page}) => {
  await page.goto("/fleet/");
  const profiles = JSON.parse((await page.locator("[data-fleet-view]").getAttribute("data-profiles"))!);
  await page.goto("/people/");
  const links = await page.locator("[data-people-table] a[data-person]").evaluateAll(
    els => els.map(a => a.getAttribute("href")!).filter(path => !/^\/people\/u\d+\/$/.test(path))
  );
  expect(links.length).toBeGreaterThan(0);
  for (const href of links) expect(profiles).toContainEqual([href.split("/")[2]!.toLowerCase(),href]);
});
