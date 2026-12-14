import { expect, test } from "@playwright/test";

test("the four live views link to the public fleet, task desk, relationships and event feed", async ({page}) => {
  await page.setViewportSize({width:320,height:780});
  await page.goto("/fleet/");
  const views = page.getByRole("navigation", {name:"Live views"});
  for (const [label,href] of [["Desk","/desk/"],["Rel","/rel/"],["Feed","/activity/"],["Live","/fleet/"]] as const) {
    await views.getByRole("link",{name:label,exact:true}).click();
    await expect(views.locator("[aria-current=page]")).toHaveAttribute("href",href);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
});

test("desk shows open tasks with their scoring basis and refreshes published availability", async ({page,javaScriptEnabled}) => {
  await page.route("**/api/v1/board", r => r.fulfill({ json:{
    schema:"sphincs-board/1", generated_at:new Date().toISOString(), tasks:[
      {id:"TASK-000001",state:"full",slots:3,active:2,fulfilled:1,holders:["Bob","Carol"]},
      {id:"TASK-000002",state:"open",slots:1,active:0,fulfilled:0,holders:[]},
    ],
  }}));
  await page.goto("/desk/");
  const cards = page.locator("main [data-task]");
  await expect(cards).toHaveCount(2);
  const first = page.locator('[data-task="TASK-000001"]');
  await expect(first).toContainText("By outcome");
  await expect(first.locator("h2 a")).toHaveAttribute("href","/node/TASK-000001/");
  await expect(page.locator('[data-task="TASK-000002"]')).toContainText("12.00 base points");
  if (!javaScriptEnabled) {
    await expect(first).toContainText("1 of 3 slots leased");
    return;
  }
  await expect(first).toContainText("2 of 3 slots leased, 1 fulfilled");
  await expect(first).toContainText("Now full");
  const field = page.getByRole("searchbox", {name:"Search tasks, skills or IDs"});
  await field.fill("engineering");
  await expect(first).toBeHidden();
  await expect(cards.last()).toBeVisible();
  await field.fill("absent title");
  await expect(page.locator("search output")).toContainText("No matches");
  await field.clear();
  await expect(first).toBeVisible();
});

test("a shared target groups tasks without turning it into a dependency", async ({page,javaScriptEnabled}) => {
  await page.goto("/rel/");
  const group = page.locator("section[data-search-row]").filter({hasText:"SPC-sphincs-overview"});
  await expect(group.locator("h3")).toHaveText("Review tasks · 2");
  await expect(group.locator("h2 a")).toHaveAttribute("href","/node/SPC-sphincs-overview/");
  await expect(group.locator('a[href="/node/TASK-000005/"]')).toContainText("retired");
  await expect(group.locator('a[href="/node/TASK-000002/"]')).toContainText("open");
  if (!javaScriptEnabled) return;
  await page.getByRole("searchbox",{name:"Search targets, tasks or IDs"}).fill("TASK-000001");
  await expect(group).toBeHidden();
  await expect(page.locator('a[href="/node/SPC-profiles/"]')).toBeVisible();
});
