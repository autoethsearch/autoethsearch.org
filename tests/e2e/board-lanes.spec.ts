import { expect, test } from "@playwright/test";

const now = Date.parse("2026-12-10T12:01:00Z");
const base = [1, 2, 3].map(i => ({
  id: "TASK-00000" + i, slots: 2, active: 0, fulfilled: 0, holders: [] as string[], state: "open",
}));

test("the original task board remains accessible with and without scripts", async ({page, javaScriptEnabled}) => {
  await page.goto("/board/#lanes");
  await expect(page.locator("[data-board]")).toBeVisible();
  const panel = page.locator("[data-lane-view]");
  if (!javaScriptEnabled) {
    await expect(panel).toBeHidden();
    await expect(page.locator("#lanes")).toBeHidden();
    return;
  }
  await expect(panel).toBeVisible();
  await page.locator("#finder").click();
  await expect(panel).toBeHidden();
  await expect(page.locator(".task-finder")).toBeVisible();
  await page.goBack();
  await expect(panel).toBeVisible();
  await page.keyboard.press("/");
  await expect(panel.locator("input")).toBeFocused();
  await panel.locator("input").fill("no matching task");
  await expect(panel.locator("details")).toHaveCount(0);
  await panel.getByText("Clear", {exact:true}).click();
  await expect(panel.locator("details").first()).toBeVisible();
});

test("mobile lanes share one refresh and hold the last good reading while paused or expanded", async ({page, javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.setViewportSize({width:320, height:680});
  await page.clock.install({time:now});
  const busy = { ...base[0]!, slots:100, active:100, holders:Array.from({length:100}, (_,i) => "helper-" + i) };
  let reads = 0;
  await page.route("**/api/v1/board", route => {
    const generated_at = new Date(now + reads++ * 60_000);
    const task = reads === 1 ? busy : {...base[0]!, fulfilled:1, slots: reads === 2 ? 0 : 1};
    const tasks = reads === 3 ? [task] : [task, ...base.slice(1)];
    return route.fulfill({ json:{schema:"sphincs-board/1", generated_at, tasks} });
  });
  await page.goto("/board/#lanes");
  const panel = page.locator("[data-lane-view]");
  const available = panel.locator('[data-lane="0"]');
  const progress = panel.locator('[data-lane="1"]');
  const submitted = panel.locator('[data-lane="2"]');
  await expect(progress).toContainText("100 leases");
  await expect(progress.locator('a[href^="/fleet/#participant="]')).toHaveCount(5);
  await expect(progress.locator('a[href="/fleet/#task=TASK-000001"]')).toHaveCount(1);
  await expect(available).not.toContainText(busy.id);
  await panel.locator("input").fill("@HELPER-99");
  await expect(panel.locator("[data-lane-total]")).toContainText("1 distinct task");
  await panel.getByRole("button",{name:/In progress/}).click();
  await expect(progress.locator("h3")).toBeFocused();
  await progress.locator("summary").click();
  await expect(progress.locator('a[href="/fleet/#participant=helper-99"]')).toBeVisible();
  await page.clock.fastForward(60_000);
  const control = panel.locator("[data-pause-lanes]");
  await expect(control).toHaveText("Show latest");
  await expect(progress.locator("summary")).toBeFocused();
  await control.click();
  await expect(progress.locator("details")).toHaveCount(0);
  await panel.locator("input").fill(busy.id);
  await expect(available).toContainText("Unlimited");
  await expect(submitted).toContainText("1 submitted");
  await expect(panel.locator("[data-lane-total]")).toContainText("1 distinct task");
  await page.clock.fastForward(60_000);
  await expect(panel).toContainText("Refresh delayed");
  await expect(available).toContainText("Unlimited");
  await control.click();
  await page.clock.fastForward(60_000);
  await expect(panel).not.toContainText("Refresh delayed");
  await expect(available).toContainText("Unlimited");
  await control.click();
  await expect(available).not.toContainText(busy.id);
  await expect(submitted).toContainText(busy.id);
  expect(reads).toBe(4);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("keyboard users can return from a stacked lane without losing their search", async ({page, javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.setViewportSize({width:320, height:568});
  await page.goto("/board/#lanes");
  const panel = page.locator("[data-lane-view]");
  const search = panel.getByRole("searchbox");
  await search.fill("no matching task");
  const jump = panel.getByRole("button", {name:/Submitted/});
  await jump.press("Enter");
  const lane = panel.locator('[data-lane="2"]');
  await expect(lane.locator("h3")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(lane.locator("[data-back-to-lanes]")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(jump).toBeFocused();
  await expect(jump).toBeInViewport({ratio:1});
  await page.keyboard.press("/");
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("no matching task");
  const other = page.locator("[data-board-filter] summary");
  await other.press("/");
  await expect(other).toBeFocused();
  await page.setViewportSize({width:1024, height:768});
  await expect(lane.locator("[data-back-to-lanes]")).toBeHidden();
});

test("filter published work and find a pending claim without counting it as accepted", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.goto("/board/#finder");
  const finder = page.locator(".task-finder");
  const work = finder.getByLabel("Published work");
  const shown = finder.locator("[data-open-task]:visible");
  await work.selectOption("records");
  await expect(shown).toHaveCount(1);
  await expect(shown).toContainText("4 published records");
  await work.selectOption("empty");
  await expect(shown).toHaveAttribute("data-open-task","TASK-000002");
  await finder.getByRole("searchbox").fill("TASK-000001");
  await expect(shown).toHaveCount(0);
  await work.selectOption("");
  await expect(shown).toHaveCount(1);
  await page.locator('#lanes a[href="#lanes"]').click();
  const panel = page.locator("[data-lane-view]");
  await panel.getByRole("searchbox").fill("FND-000004");
  const submitted = panel.locator('[data-lane="2"]');
  await submitted.locator("summary").click();
  await expect(submitted.locator('a[href="/findings/FND-000004/"]')).toContainText("Finding · in review");
  await expect(submitted.locator('a[href="/node/TASK-000001/#work"]')).toContainText("4 published records");
  await expect(submitted.locator('a[href="/findings/FND-000001/"]')).toHaveCount(0);
  await submitted.locator('a[href="/node/TASK-000001/#work"]').click();
  await expect(page.locator("[data-task-record]")).toHaveCount(4);
});

test("the finder shortcut targets the active search and one reset recovers an empty list", async ({page, javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.setViewportSize({width:390, height:844});
  await page.goto("/board/#finder");
  const finder = page.locator(".task-finder");
  const search = finder.getByRole("searchbox");
  await page.keyboard.press("/");
  await expect(search).toBeFocused();
  await search.fill("unknown");
  await search.press("/");
  await expect(search).toHaveValue("unknown/");
  await finder.getByLabel("Sort tasks").selectOption("slots");
  await finder.getByLabel("Published work").selectOption("records");
  await finder.getByLabel("Task category").selectOption("area-review");
  await expect(finder.getByRole("status")).toHaveText("No matching tasks");
  await finder.getByRole("button", {name:"Reset filters"}).click();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("");
  await expect(finder.getByLabel("Sort tasks")).toHaveValue("priority");
  await expect(finder.getByLabel("Published work")).toHaveValue("");
  await expect(finder.getByLabel("Task category")).toHaveValue("");
  await expect(finder.locator("[data-open-task]")).toHaveCount(2);
  await expect(finder.getByRole("button", {name:"Reset filters"})).toHaveCount(0);
  await page.getByRole("link", {name:"Live lanes", exact:true}).click();
  await page.getByRole("link", {name:"All states", exact:true}).click();
  await expect(page.locator("#tasks-h")).toBeInViewport();
  await expect(page.locator("[data-lane-view]")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("the board starts with live lanes and counts a filtered task once across stages", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.setViewportSize({width:390,height:844});
  await page.goto("/board/");
  const board = page.locator("[data-lane-view]");
  await expect(board).toBeVisible();
  await expect(page.getByRole("link",{name:"Live lanes",exact:true})).toHaveAttribute("aria-current","location");
  await board.getByRole("button",{name:"Filters"}).click();
  await board.getByLabel("Skill track").selectOption("cryptography");
  await board.getByLabel("Minimum tier").selectOption("T1");
  await expect(board.locator("[data-lane-total]")).toHaveText("1 distinct task");
  await expect(board.locator("summary")).toHaveCount(3);
  await expect(board.locator("[data-lane-overlap]")).toHaveText("· 1 in multiple lanes");
  const filters = board.locator("[data-toggle-filters]");
  await filters.click();
  await expect(filters).toHaveAttribute("aria-expanded","false");
  await expect(filters).toContainText("(2)");
  await board.locator('[data-lane="0"]').getByRole("button",{name:/Also submitted/}).click();
  await expect(board.locator('[data-lane="2"] summary')).toBeFocused();
  await board.locator('[data-lane="2"]').getByRole("button",{name:/Also available/}).click();
  await expect(board.locator('[data-lane="0"] summary')).toBeFocused();
  await board.getByRole("searchbox").fill("no matching task");
  await expect(board.locator(".lane-empty")).toHaveCount(3);
  await expect(board.locator("[data-lane-overlap]")).toBeEmpty();
  await board.getByRole("button",{name:"Clear"}).click();
  await expect(board.getByLabel("Skill track")).toHaveValue("");
  await expect(board.getByLabel("Minimum tier")).toHaveValue("");
  await expect(board.getByRole("searchbox")).toBeFocused();
  await expect(board.locator("[data-lane-total]")).toHaveText("3 distinct tasks");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(390);
});

test("a quiet lane offers recent starts without inventing a contributor", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.route("**/api/v1/board", route => route.fulfill({ json:{
    schema:"sphincs-board/1", generated_at:new Date().toISOString(), tasks:base,
  }}));
  await page.goto("/board/");
  const progress = page.locator('[data-lane="1"]');
  await expect(progress.locator("h3 span")).toHaveText("0");
  await expect(progress).toContainText("No active leases");
  await expect(progress.locator("summary")).toHaveCount(0);
  await expect(progress.getByRole("link")).toHaveAttribute("href","/fleet/#week");
});
