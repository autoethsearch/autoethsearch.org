import { expect, test } from "@playwright/test";

const snapshot = "2026-12-10T12:00:00Z";
const now = Date.parse(snapshot) + 60_000;
const tasks = [
  { id: "TASK-000001", slots: 3, active: 1, fulfilled: 2, holders: ["alice-fixture"], state: "full" },
  { id: "TASK-000002", slots: 1, active: 0, fulfilled: 0, holders: [], state: "open" },
  { id: "TASK-000003", slots: 2, active: 0, fulfilled: 0, holders: [], state: "open" },
];

test.beforeEach(async ({ page, javaScriptEnabled }) => {
  test.skip(!javaScriptEnabled, "The static board and rankings are covered by board-pages.spec.ts");
  await page.clock.install({ time: now });
  await page.route("**/data/content-manifest.json", (route) => route.fulfill({
    json: { schema: "sphincs-content-manifest/1", generated_from_snapshot: snapshot },
  }));
});

for (const path of ["/board/", "/board/state/open/"]) {
  test(`new holders without published profiles link to their filtered assignments on ${path}`, async ({page}) => {
    await page.route("**/api/v1/board", route => route.fulfill({ json: {
      schema: "sphincs-board/1", generated_at: new Date(now),
      tasks: [{...tasks[0], holders:["first-visitor"]}, ...tasks.slice(1)],
    } }));
    await page.goto(path);
    const link = page.locator('[data-task="TASK-000001"] [data-holders] a');
    await expect(link).toHaveAttribute("href", "/fleet/#participant=first-visitor");
    await link.click();
    await expect(page.locator(".participant")).toContainText("@first-visitor");
  });

  test(`updates slot totals, names and changed state without moving the reader on ${path}`, async ({ page }) => {
    let request = 0;
    await page.route("**/api/v1/board", (route) => {
      request++;
      const updated = { ...tasks[0], active: 0, holders: [], state: "open" };
      const current = request === 1 ? tasks : request === 2 ? [updated] : [updated, ...tasks.slice(1)];
      return route.fulfill({ json: { schema: "sphincs-board/1", generated_at: new Date(now + (request - 1) * 60_000), tasks: current } });
    });
    await page.goto(path);
    const row = page.locator('[data-task="TASK-000001"]');
    const summary = page.locator("[data-board-count]");
    await expect(row.locator("[data-holders] a")).toHaveAttribute("href", "/people/alice-fixture/");
    await expect(row).toContainText("Now full");
    await expect(summary).toContainText(/1 of \d+ slots leased · 2 fulfilled/);
    await expect(page.locator("[data-slot-update]")).toContainText("12:01 UTC");
    await expect(page.locator("[data-new-snapshot]")).toBeHidden();
    await row.locator('a[href="/node/TASK-000001/"]').focus();
    await page.clock.fastForward(60_000);
    await expect(page.locator("[data-slot-update]")).toContainText("Refresh delayed");
    await expect(row).toContainText("alice-fixture");
    await page.clock.fastForward(60_000);
    await expect(summary).toContainText(/0 of \d+ slots leased · 2 fulfilled/);
    await expect(row.locator("[data-holders] a")).toHaveCount(0);
    await expect(row).not.toContainText("Now full");
    await expect(row.locator('a[href="/node/TASK-000001/"]')).toBeFocused();
  });
}

test("leaderboard signals a newer publication without polling leases or reordering scores", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (r) => requests.push(new URL(r.url()).pathname));
  await page.goto("/leaderboards/");
  const refresh = page.locator("[data-new-snapshot]");
  await expect(refresh).toBeHidden();
  const ranking = await page.locator("[data-ranking] tbody").textContent();
  await page.route("**/data/content-manifest.json", (route) => route.fulfill({
    json: { schema: "sphincs-content-manifest/1", generated_from_snapshot: new Date(now) },
  }));
  await page.clock.fastForward(60_000);
  await expect(refresh).toBeVisible();
  await expect(refresh).toHaveAttribute("href", "/leaderboards/");
  expect(await page.locator("[data-ranking] tbody").textContent()).toBe(ranking);
  expect(requests.filter((p) => p.startsWith("/api/"))).toEqual([]);
});

test("the open-task list refreshes free slots and marks a changed state without removing the row", async ({ page }) => {
  await page.route("**/api/v1/board", route => route.fulfill({
    json: { schema: "sphincs-board/1", generated_at: new Date(now), tasks },
  }));
  await page.goto("/board/#finder");
  const row = page.locator('[data-open-task="TASK-000001"]');
  await expect(row.locator("[data-free-label]")).toHaveText("Now full");
  await expect(row).toHaveAttribute("data-free", "0");
  await expect(page.locator('[data-open-task="TASK-000002"] [data-free-label]')).toHaveText("1 / 1");
});
test("keeps live unlimited leases outside finite capacity", async ({ page }) => {
  await page.route("**/api/v1/board", route => route.fulfill({ json: {
    schema: "sphincs-board/1", generated_at: new Date(now),
    tasks: [tasks[0], { ...tasks[1], slots: 0, active: 2 }, tasks[2]],
  } }));
  await page.goto("/board/");
  await expect(page.locator("[data-board-count]")).toContainText(/1 of \d+ limited slots leased · 2 active leases on unlimited tasks · 2 fulfilled/);
});

test("catalog limits stay unknown until reported and a missing import delays refresh", async ({ page }) => {
  let imported = "";
  let step = 0;
  await page.route("**/api/v1/board", route => {
    const current = step === 1 ? [...tasks, {...tasks[1], id:imported, slots:4}] : tasks;
    return route.fulfill({ json:{schema:"sphincs-board/1", generated_at:new Date(now + 60000 * step++), tasks:current} });
  });
  await page.goto("/board/");
  const summary = page.locator("[data-board-count]");
  await expect(page.locator("[data-slot-update]")).toContainText("12:01 UTC");
  await expect(summary).toHaveText("5 tasks · 1 of 6 slots leased · 2 fulfilled · 2 tasks without board data");
  const card = page.locator('[data-column="paused"] [data-task]');
  imported = (await card.getAttribute("data-task"))!;
  await expect(card.locator("[data-slots]")).toHaveText("Slots unknown");
  await page.clock.fastForward(60000);
  await expect(summary).toHaveText("5 tasks · 1 of 10 slots leased · 2 fulfilled · 1 task without board data");
  await expect(card.locator("[data-slots]")).toHaveText("0 of 4 slots leased");
  await page.clock.fastForward(60000);
  await expect(page.locator("[data-slot-update]")).toContainText("Refresh delayed");
  await expect(card.locator("[data-slots]")).toHaveText("0 of 4 slots leased");
});

test("join opens the complete automatic pool including newly published and reopened tasks", async ({ page }) => {
  await page.route("**/api/v1/board", route => route.fulfill({ json: {
    schema:"sphincs-board/1", generated_at:new Date(now), tasks:[...tasks,{...tasks[1],id:"TASK-999999",slots:0}],
    assignment_capacity:{free:3,uncapped:1}, assignment_slots:[["TASK-000002",1],["TASK-000003",2],["TASK-999999",0]],
  } }));
  await page.goto("/join/#availability");
  await page.getByRole("link",{name:/Browse the automatic assignment pool/}).click();
  await expect(page).toHaveURL(/\/board\/#automatic$/);
  const panel = page.locator(".task-finder");
  await expect(panel.getByRole("checkbox")).toBeChecked();
  await expect(panel.locator("[data-open-task]")).toHaveCount(3);
  await expect(panel.locator("[data-pool-time]")).toContainText("3 tasks in the pool · 2 outside");
  const reopened = panel.locator('[data-open-task="TASK-000003"]');
  await expect(reopened).toHaveAttribute("href","/node/TASK-000003/");
  await expect(reopened).toContainText("Previously full");
  await panel.getByLabel("Sort tasks").selectOption("slots");
  const extra = panel.locator("[data-open-task]").first();
  await expect(extra).toHaveAttribute("href","/board/task/#task=TASK-999999");
  await expect(extra).toContainText("Track unknown");
  await expect(extra).toContainText("No slot limit");
  await panel.getByRole("searchbox").fill("TASK-999999");
  await expect(panel.locator("[data-open-task]")).toHaveCount(1);
  await panel.getByLabel("Published work").selectOption("empty");
  await expect(panel.locator("[data-open-task]")).toHaveCount(0);
  await panel.getByRole("searchbox").clear();
  await expect(reopened).toBeVisible();
  await panel.getByLabel("Published work").selectOption("");
  await panel.getByRole("checkbox").uncheck();
  await expect(page).toHaveURL(/\/board\/#finder$/);
  await expect(panel.locator("[data-open-task]:visible")).toHaveCount(2);
});

test("status links to the pool without suggesting unverified slots during an outage", async ({page}) => {
  await page.route("**/api/v1/board", route => route.fulfill({status:503}));
  await page.goto("/status/#capacity");
  await page.getByRole("link",{name:/Browse the automatic assignment pool/}).click();
  const panel = page.locator(".task-finder");
  await expect(panel.getByRole("status")).toContainText("Assignment data unavailable");
  await expect(panel.locator("[data-open-task]:visible")).toHaveCount(0);
  await panel.getByRole("checkbox").uncheck();
  await expect(panel.locator("[data-open-task]:visible")).toHaveCount(2);
});

test("the full live pool renders one page and finds a task beyond the published catalog", async ({page}) => {
  const extra = Array.from({length:10000},(_,i) => ({
    ...tasks[1]!,id:"TASK-"+String(100000+i),
  }));
  await page.route("**/api/v1/board", route => route.fulfill({ json: {
    schema:"sphincs-board/1", generated_at:new Date(now), tasks:[...tasks,...extra],
    assignment_capacity:{free:extra.length,uncapped:0}, assignment_slots:extra.map(t => [t.id,1]),
  } }));
  await page.goto("/board/#automatic");
  const panel = page.locator(".task-finder");
  const rows = panel.locator("[data-open-task]");
  await expect(rows).toHaveCount(8);
  await expect(panel.getByRole("status")).toHaveText("1–8 of 10000 tasks");
  await panel.getByRole("button",{name:"Next page"}).click();
  await expect(rows).toHaveCount(8);
  await expect(rows.first()).toBeFocused();
  await expect(rows.first()).toHaveAttribute("data-open-task","TASK-100008");
  await panel.getByRole("searchbox").fill("TASK-109999");
  await expect(rows).toHaveCount(1);
  await expect(rows).toHaveAttribute("href","/board/task/#task=TASK-109999");
});

test("a delayed board preserves slots while the publication check continues", async ({page}) => {
  let reads = 0, publications = 0;
  await page.route("**/data/content-manifest.json", route => route.fulfill({json:{
    schema:"sphincs-content-manifest/1",generated_from_snapshot:++publications >= 3 ? new Date(now) : snapshot,
  }}));
  await page.route("**/api/v1/board", route => ++reads === 2 ?
    route.fulfill({status:429,headers:{"Retry-After":"90"}}) :
    route.fulfill({json:{schema:"sphincs-board/1",generated_at:new Date(now+(reads===1?0:180000)),tasks}}));
  await page.goto("/board/");
  const slots = page.locator("[data-slot-update]");
  await expect(slots).toContainText("12:01 UTC");
  await page.clock.fastForward(60000);
  await expect(slots).toContainText("Retry after");
  await page.clock.fastForward(60000);
  await expect(page.locator("[data-new-snapshot]")).toBeVisible();
  await expect(slots).toContainText("Last slot update 12:01 UTC");
  expect(reads).toBe(2);
  await page.clock.fastForward(60000);
  await expect(slots).toContainText("Slots updated 12:04 UTC");
  await expect(slots).not.toContainText("Retry after");
  expect(reads).toBe(3);
});

test("crowded tasks retain keyboard focus on the same holder or the roster", async ({page}) => {
  const names = Array.from({length:100},(_,i) => "helper-" + i);
  let reads = 0;
  await page.route("**/api/v1/board", route => {
    const holders = names.slice(reads);
    const task = {...tasks[0],slots:100,active:holders.length,fulfilled:0,holders};
    return route.fulfill({json:{schema:"sphincs-board/1",generated_at:new Date(now+60000*reads++),tasks:[task,...tasks.slice(1)]}});
  });
  await page.goto("/board/");
  const row = page.locator('[data-task="TASK-000001"] [data-holders]');
  const more = row.locator("[data-more-holders]");
  await expect(row.locator("[data-live-holder]")).toHaveCount(5);
  await expect(more).toHaveAttribute("href","/fleet/#task=TASK-000001");
  await expect(more).toContainText("100 listed");
  const person = row.getByRole("link",{name:"helper-1",exact:true});
  await person.focus();
  await page.clock.fastForward(60000);
  await expect(more).toContainText("99 listed");
  await expect(person).toBeFocused();
  await page.clock.fastForward(60000);
  await expect(more).toContainText("98 listed");
  await expect(more).toBeFocused();
});
