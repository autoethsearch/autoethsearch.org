import { test, expect } from "@playwright/test";

test("draft checks never send credentials or accept an injected tool name", async ({ page, javaScriptEnabled }) => {
  test.skip(!javaScriptEnabled);
  const names: string[] = [];
  await page.route("**/api/v1/mcp", async route => {
    const req = route.request();
    expect(req.headers().authorization).toBeUndefined();
    expect(req.headers().cookie).toBeUndefined();
    const {id, params} = req.postDataJSON();
    names.push(params.name);
    const data = id === 1 ? { current_baseline: "R1", prior_findings: {items:[{id:"FND-000001"}]} } :
      id === 2 ? {duplicate: true, nearest: []} : {ok: false, issues:[{rule:"draft",level:"error",message:"<b>plain text</b>"}]};
    await route.fulfill({ json: {id, jsonrpc:"2.0",result:{content:[{type:"text",text:JSON.stringify(data)}]}} });
  });
  await page.goto("/join/preflight/");
  await page.locator("#subject").fill("TASK-000109");
  await page.locator("#title").fill("Review example");
  await page.locator("#record").fill("findings/FND-000001/finding.md");
  await page.locator("#draft").fill("Synthetic draft");
  expect(names).toHaveLength(0);
  await page.getByText("Run checks", { exact:true }).click();
  await expect(page.locator("[data-details]")).toContainText("<b>plain text</b>");
  expect(names.sort()).toEqual(["context_pack","duplicate_check","validate_draft"]);
  await page.getByText("Clear draft").click();
  await expect(page.locator("#draft")).toHaveValue("");
  await expect(page.locator("[data-details]")).toBeEmpty();
});

test("stale publication and live service status are separate", async ({page, javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.clock.install({time: new Date("2026-12-10T12:20:00Z")});
  await page.route("**/api/v1/status", r => r.fulfill({status:503}));
  await page.goto("/status/");
  await expect(page.locator("[data-age]")).toContainText("Stale publication");
  await expect(page.locator("[data-current]")).toHaveText("Live check unavailable");
});

test("capacity uses API slots, and the latest run and assessment link to distinct records", async ({ page }) => {
  await page.route("**/api/v1/board", r => r.fulfill({ status:503 }));
  await page.goto("/status/#capacity");
  await expect(page.locator("[data-cap-free]")).toHaveText("3");
  await expect(page.locator("[data-cap-fixed]")).toHaveText("4");
  await expect(page.locator("[data-cap-tasks]")).toHaveText("2");
  await expect(page.locator("[data-assessments]")).toContainText("1 finding with a model assessment");
  await expect(page.locator("[data-assessments] a")).toHaveAttribute("href", "/findings/FND-000002/");
  await page.locator('#readiness a[href*="orchestrator"]').click();
  await expect(page.locator(":target [data-run-mode]")).toHaveText("Mode unreported");
  await expect(page.locator("[data-run-summary]")).toContainText("2 with no mode reported");
});

test("capacity refreshes independently, keeping the last complete reading during an interruption", async ({ page, javaScriptEnabled }) => {
  test.skip(!javaScriptEnabled);
  const now = Date.parse("2026-12-10T12:01:00Z");
  await page.clock.install({ time:now });
  await page.setViewportSize({ width:320, height:800 });
  const task = { id:"TASK-000001", state:"open", slots:100, active:10, fulfilled:32 };
  const rows = [task, {...task,id:"TASK-000002",state:"done"}, {...task,id:"TASK-000003",slots:0},
    {...task,id:"TASK-999999",slots:60}];
  let step = 0;
  await page.route("**/api/v1/board", r => {
    expect(r.request().headers().cookie).toBeUndefined();
    const tasks = step === 1 ? rows.slice(0,3) : step === 2 ? rows.map(t => ({...t,state:"paused"})) : rows;
    return r.fulfill({json:{schema:"sphincs-board/1",generated_at:new Date(now+60000*step++),tasks}});
  });
  await page.route("**/api/v1/status", r => r.fulfill({status:503}));
  await page.goto("/status/#capacity");
  await expect(page.locator("[data-cap-free]")).toHaveText("76");
  await expect(page.locator("[data-cap-uncapped]")).toHaveText("1");
  await expect(page.locator('[data-cap-track="unclassified"]')).toContainText("18 / 60 free");
  await expect(page.locator("[data-current]")).toHaveText("Live check unavailable");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.clock.fastForward(60000);
  await expect(page.locator("[data-cap-time]")).toContainText("Refresh delayed");
  await expect(page.locator("[data-cap-free]")).toHaveText("76");
  await page.clock.fastForward(60000);
  await expect(page.locator("[data-cap-free]")).toHaveText("0");
  await expect(page.locator(".cap-bars")).toBeHidden();
});

test("the run log can isolate policy exclusions and find specific records", async ({ page, javaScriptEnabled }) => {
  test.skip(!javaScriptEnabled);
  await page.setViewportSize({ width:320, height:800 });
  await page.goto("/orchestrator/");
  const mode = page.getByLabel("Show reports");
  const visible = page.locator("[data-run]:visible");
  await mode.selectOption("dropped");
  await expect(visible).toHaveCount(1);
  await expect(visible).toContainText("ORUN-000001");
  await page.getByLabel("Search reports").fill("orun-000002");
  await expect(page.locator("[data-run-count]")).toContainText("No runs match");
  await mode.selectOption("");
  await expect(visible).toHaveCount(1);
  await expect(visible).toContainText("ORUN-000002");
  await mode.selectOption("failed");
  await expect(visible).toHaveCount(0);
  await page.getByRole("button",{name:"Clear filters"}).click();
  await expect(visible).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});
