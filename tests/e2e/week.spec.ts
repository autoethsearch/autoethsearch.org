import { test, expect } from "@playwright/test";

test("weekly history opens a published period, its people and tasks without the live board", async ({page,javaScriptEnabled}) => {
  await page.setViewportSize({width:320,height:740});
  await page.route("**/api/v1/board",route=>route.fulfill({status:503}));
  await page.goto("/");
  await page.locator(".fleet-week-link").click();
  const week = page.locator("#week");
  await expect(week).toBeInViewport();
  await expect(week.locator(".week-counts")).toHaveText("3 task starts · 3 accounts · 3 distinct tasks");
  await expect(week.locator(".week-empty.future")).toHaveCount(2);
  const cell = week.getByRole("link",{name:"3 task starts · 10 Dec · 08:00–12:00 UTC"});
  await cell.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/fleet\/#starts-2026-12-10T08$/);
  if (javaScriptEnabled) await expect(cell).toHaveAttribute("aria-current","time");
  await expect(week.locator(".week-detail")).toBeInViewport();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await week.getByRole("link",{name:"View period details"}).click();
  await expect(page).toHaveURL(/\/fleet\/starts\/2026-12-10T08-1\/$/);
  const log = page.locator(".week-log");
  await expect(log.locator("[data-person]")).toHaveCount(3);
  await expect(log.locator('a[href="/node/TASK-000001/"]')).toHaveCount(1);
  await expect(log.locator('a[href="/findings/FND-000004/"]')).toHaveCount(1);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await log.getByRole("link",{name:"Back to the week"}).first().click();
  await expect(week.locator(".week-detail")).toBeInViewport();
  await week.locator(".week-back").click();
  await expect(page).toHaveURL(/\/fleet\/#week$/);
});

test("links a published participant directly to their start in the timeline", async ({page}) => {
  await page.goto("/leaderboards/#latest-starters");
  const link = page.locator('[data-latest-starters] li').filter({hasText:"alice-fixture"}).locator('a[href*="#start-"]');
  await link.click();
  await expect(page.locator("li:target [data-person]")).toHaveText("alice-fixture");
  await page.locator("li:target [data-person]").click();
  const recent = page.locator(".weekly-work");
  await recent.locator("summary").click();
  await recent.locator('a[href$="#start-LSE-000003"]').click();
  await expect(page.locator("li:target")).toContainText("FND-000004");
});

test("inspect hourly accounts and reach the newest start in the published hour", async ({page,javaScriptEnabled}) => {
  await page.setViewportSize({width:320,height:780});
  await page.route("**/api/v1/board",route=>route.fulfill({status:503}));
  await page.goto("/");
  const chart = page.locator("[data-hourly]");
  await expect(chart.locator("strong")).toHaveText("3 assignments · 3 accounts");
  await expect(chart.locator("circle")).toHaveCount(1);
  const target = "/fleet/starts/2026-12-10T08-1/#start-LSE-000003";
  if (javaScriptEnabled) {
    const slider = chart.getByRole("slider");
    await expect(slider).toHaveAttribute("aria-valuetext","2026-12-10 08:00 UTC · 3 starts · 3 accounts");
    await slider.press("End");
    await expect(slider).toHaveAttribute("aria-valuetext",/12:00 UTC \(partial\) · 0 starts · 0 accounts/);
    await expect(chart.locator("[data-hour-start]")).toBeHidden();
    await chart.locator("rect.occupied").click();
    await expect(slider).toBeFocused();
    await expect(chart.locator("[data-hour-start]")).toHaveAttribute("href",target);
  }
  await chart.locator("summary").click();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await chart.locator("li a").click();
  await expect(page.locator("li:target")).toHaveAttribute("id","start-LSE-000003");
});

test("weekly search loads once on demand and links to the exact start", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.setViewportSize({width:320,height:780});
  const urls:string[] = [];
  await page.route("**/fleet/starts/search/*.json",route => {
    urls.push(route.request().url());
    return urls.length === 1 ? route.fulfill({status:503}) : route.continue();
  });
  await page.goto("/fleet/#week");
  const search = page.locator("[data-start-search]");
  const input = search.getByRole("searchbox");
  await expect(input).toBeVisible();
  expect(urls).toHaveLength(0);
  await input.fill("@carol-fixture");
  await search.getByRole("button",{name:"Retry search"}).click();
  await expect(search.locator("li")).toHaveCount(1);
  await input.fill("@bob-fixture 08:30");
  const result = search.locator("li a");
  await expect(result).toHaveAttribute("href","/fleet/starts/2026-12-10T08-1/#start-LSE-000001");
  expect(urls).toHaveLength(2);
  expect(urls.every(url=>/\/search\/[0-9a-f]{64}\.json$/.test(url))).toBe(true);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await result.click();
  await expect(page.locator("li:target [data-person]")).toHaveText("bob-fixture");
  await expect(search.getByLabel("Search scope")).toHaveValue("period");
  await input.fill("u9000001");
  await expect(search.locator("li")).toContainText("FND-000004");
  await search.getByRole("button",{name:"Clear"}).click();
  await expect(input).toBeFocused();
  await expect(search.locator("li")).toHaveCount(0);
});

test("the published start points to the exact review deadline without guessing a finding", async ({page}) => {
  await page.goto("/fleet/starts/2026-12-10T08-1/");
  await expect(page.locator("#start-LSE-000001 [data-start-evidence]")).toHaveCount(0);
  await expect(page.locator("#start-LSE-000002")).toContainText("released");
  await page.locator("#start-LSE-000003").getByRole("link",{name:"Review deadline"}).click();
  await expect(page.locator("#review-LSE-000003:target")).toContainText("FND-000004");
});
