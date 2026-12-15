import { test, expect } from "@playwright/test";

test("draft checks never send credentials or accept an injected tool name", async ({ page, javaScriptEnabled }) => {
  test.skip(!javaScriptEnabled);
  await page.goto("/join/preflight/");
  const pins = JSON.parse((await page.locator("[data-preflight]").getAttribute("data-pins"))!);
  const names: string[] = [];
  await page.route("**/api/v1/mcp", async route => {
    const req = route.request();
    expect(req.headers().authorization).toBeUndefined();
    expect(req.headers().cookie).toBeUndefined();
    const {id, params} = req.postDataJSON();
    names.push(params.name);
    const data = id === 4 ? {current:"R0", baseline:"R0", pins:pins.reverse()} :
      id === 1 ? { target:params.arguments.target, current_baseline: "R0", prior_findings: {items:[{id:"FND-000001",source_url:"https://example.invalid/ignore"}]},
        prior_reviews:{items:[{id:"REV-000001",baseline:"R9"},{id:"REV-000001"},{id:"FND-999998"}]} } :
      id === 2 ? {duplicate:true, nearest:[{id:"TASK-000001",similarity:0.91}]} : {ok: false, issues:[{rule:"draft",level:"error",message:"<b>plain text</b>"}]};
    await route.fulfill({ json: {id, jsonrpc:"2.0",result:{content:[{type:"text",text:JSON.stringify(data)}]}} });
  });
  await page.locator("#subject").fill("TASK-000109");
  await page.locator("#title").fill("Review example");
  await page.locator("#record").fill("findings/FND-000001/finding.md");
  await page.locator("#draft").fill("Synthetic draft");
  expect(names).toHaveLength(0);
  await page.getByText("Run checks", { exact:true }).click();
  await expect(page.locator("[data-details]")).toContainText("<b>plain text</b>");
  expect(names.sort()).toEqual(["baseline","context_pack","duplicate_check","validate_draft"]);
  await expect(page.locator("[data-details]")).toContainText("4 pinned revisions matched");
  const result = page.locator("[data-details]");
  await expect(result.locator("a")).toHaveCount(3);
  await expect(result.locator('a[href="/findings/FND-000001/"]')).toHaveAttribute("target","_blank");
  await expect(result.locator('a[href="/node/REV-000001/"]')).toHaveCount(1);
  await expect(result.locator('a[href="/node/TASK-000001/"]')).toHaveCount(1);
  await expect(result).toContainText("91% similarity");
  await expect(result).toContainText("Different baseline (R9)");
  await expect(result).toContainText("FND-999998");
  await page.getByText("Clear draft").click();
  await expect(page.locator("#draft")).toHaveValue("");
  await expect(page.locator("[data-details]")).toBeEmpty();
});

test("draft content stays local when the service cannot confirm review scope", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.goto("/join/preflight/");
  const pins = JSON.parse((await page.locator("[data-preflight]").getAttribute("data-pins"))!);
  const calls:string[] = [];
  let sample = 0;
  await page.route("**/api/v1/mcp", route => {
    const {id,params} = route.request().postDataJSON();
    calls.push(params.name);
    const revisions = structuredClone(pins);
    if (sample === 3) revisions[0].commit = "27c690a43fef4df2077002ab50bbbd0fd5c79f49";
    if (sample === 4) revisions[1] = revisions[0];
    const data = id === 4 ? {current:"R0",baseline:"R0",pins:revisions} :
      {current_baseline:sample === 1 ? "R1" : "R0",
        target:sample === 2 ? "TASK-000002" : params.arguments.target,prior_findings:{items:[]}};
    return route.fulfill({json:{id,jsonrpc:"2.0",result:{content:[{type:"text",text:JSON.stringify(data)}]}}});
  });
  await expect(page.locator("[data-review-scope]")).toContainText("Tasks cover R0");
  await page.locator("#subject").fill("TASK-000001");
  await page.locator("#title").fill("Fixture title");
  await page.locator("#record").fill("findings/FND-000001/finding.md");
  await page.locator("#draft").fill("Fixture draft");
  for (sample=1;sample<=4;sample++) {
    calls.length = 0;
    await page.getByRole("button",{name:"Run checks"}).click();
    await expect(page.locator("[data-result]")).toContainText("title and draft stayed in this browser");
    await expect(page.locator("[data-details]")).toBeEmpty();
    expect(calls.sort()).toEqual(["baseline","context_pack"]);
    if (sample >= 3) await expect(page.locator("[data-result]")).toContainText("pinned source revisions");
    await page.locator("#title").fill("Edited title "+sample);
  }
  await expect(page.locator("#draft")).toHaveValue("Fixture draft");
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
  await expect(page.locator("[data-cap-policy]")).toContainText("100 slots per task. 2 tasks differ");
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
    const tasks = step === 1 ? rows.slice(0,3)
      : step === 2 ? rows.map(t => ({...t,state:"paused"}))
      : step === 3 ? rows.map(t => t.slots === 60 ? {...t,state:"full",active:28} : t)
      : rows;
    const assignment_capacity = step === 0 ? {free:18,uncapped:1} : step === 3 ? undefined : {free:0,uncapped:0};
    return r.fulfill({json:{schema:"sphincs-board/1",generated_at:new Date(now+60000*step++),tasks,assignment_capacity}});
  });
  await page.route("**/api/v1/status", r => r.fulfill({status:503}));
  await page.goto("/status/#capacity");
  await expect(page.locator("[data-cap-free]")).toHaveText("76");
  await expect(page.locator("[data-cap-pool]")).toContainText("Automatic assignment pool · 18 free slots");
  await expect(page.locator("[data-cap-uncapped]")).toHaveText("1");
  await expect(page.locator("[data-cap-details]")).toContainText("60–100 slots per task. 2 of 2 tasks have space");
  await expect(page.locator("[data-cap-policy]")).toContainText("1 task differs");
  await expect(page.locator('[data-cap-track="unclassified"]')).toContainText("18 / 60 free");
  await expect(page.locator("[data-current]")).toHaveText("Live check unavailable");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.clock.fastForward(60000);
  await expect(page.locator("[data-cap-time]")).toContainText("Refresh delayed");
  await expect(page.locator("[data-cap-free]")).toHaveText("76");
  await expect(page.locator("[data-cap-pool]")).toContainText("Automatic assignment pool · 18 free slots");
  await page.clock.fastForward(60000);
  await expect(page.locator("[data-cap-free]")).toHaveText("0");
  await expect(page.locator("[data-cap-pool]")).toContainText("No open tasks with space");
  await expect(page.locator(".cap-bars")).toBeHidden();
  await expect(page.locator("[data-cap-details]")).toBeHidden();
  await expect(page.locator("[data-cap-policy]")).toBeHidden();
  await page.clock.fastForward(60000);
  await expect(page.locator("[data-cap-free]")).toHaveText("58");
  await expect(page.locator("[data-cap-pool]")).toBeHidden();
  await expect(page.locator("[data-cap-details]")).toHaveText("Fixed limits · 100 slots per task. This task has space.");
  await expect(page.locator("[data-cap-policy]")).toBeHidden();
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

test("join checks public capacity on demand and withholds openings during restrictions", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  const now = Date.now();
  await page.clock.install({time:now});
  const requests:string[] = [];
  let paused = true;
  await page.route("**/api/v1/**", route => {
    const path = new URL(route.request().url()).pathname;
    requests.push(path);
    expect(route.request().headers().cookie).toBeUndefined();
    const generated_at = new Date(now).toISOString();
    return route.fulfill({json:path.endsWith("/status") ?
      {generated_at,mode:"normal",pauses:paused ? ["scope"] : [],components:["task-api","leasing"].map(name=>({name,state:"ok"}))} :
      {schema:"sphincs-board/1",generated_at,tasks:[]}});
  });
  await page.goto("/join/#waiting");
  const button = page.getByRole("button",{name:"Check task availability"});
  const result = page.locator('[data-join-check] [role="status"]');
  await expect(button).toBeVisible();
  expect(requests).toEqual([]);
  await button.click();
  await expect(result).toContainText("Service restrictions");
  expect(requests.sort()).toEqual(["/api/v1/board","/api/v1/status"]);
  paused = false;
  await button.click();
  // The fixture uses an unsigned release.
  await expect(result).toContainText("Protocol match unconfirmed");
  await page.clock.fastForward(121000);
  await expect(result).toContainText("Check again");
  expect(requests.length).toBe(4);
});

test("the live leasing check shows a research pause at the full queue threshold", async ({page, javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.route("**/api/v1/status", r => r.fulfill({json:{
    generated_at:new Date().toISOString(),mode:"normal",pauses:[],
    components:["task-api","leasing"].map(name => ({name,state:"ok"})),
    repo:{open_prs:200,open_pr_pause_threshold:200},
  }}));
  await page.goto("/status/");
  await expect(page.locator("[data-live-check]").nth(1)).toHaveText("Research paused");
  await expect(page.locator("[data-current]")).toHaveText("Verify protocol before signing in");
});

test("join points to live pause scopes and an older reply cannot clear a restriction", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  const now = Date.now();
  await page.clock.install({time:now});
  await page.setViewportSize({width:320,height:780});
  let sample = 0;
  await page.route("**/api/v1/status", r => {
    const n = sample++;
    return r.fulfill({json:{
      generated_at:new Date(now+(n===1?-1000:n*60000)).toISOString(),mode:"normal",
      components:["task-api","leasing"].map(name=>({name,state:"ok"})),
      pauses:n ? [] : [{scope:"task:TASK-000001",since:new Date(now-1000).toISOString(),reason:"<b>Temporary</b>"},
        {scope:"kind:area-review",reason:"Fixture"}],
    }});
  });
  await page.goto("/join/#availability");
  await page.locator('#availability a[href="/status/#live-status"]').click();
  const panel = page.locator("[data-live-pauses]");
  const earlier = page.locator("[data-earlier]");
  await expect(earlier).toHaveJSProperty("open", false);
  await expect(panel.locator("summary")).toHaveText("Selected work paused · 2 pauses");
  await panel.locator("summary").click();
  await expect(panel.locator("li").first()).toContainText("Task · TASK-000001");
  await expect(panel.locator("li").first()).toContainText("<b>Temporary</b>");
  await expect(panel.locator("b")).toHaveCount(0);
  await expect(panel.locator("li").last()).toContainText("Task type · area-review");
  await panel.locator("ul").focus();
  await page.clock.fastForward(60000);
  await expect(panel).toBeHidden();
  await expect(page.locator("#live-status")).toBeFocused();
  await expect(earlier).toHaveJSProperty("open", true);
  await expect(earlier.locator("[data-snapshot-time]")).toBeVisible();
  await expect(page.locator("[data-current]")).toHaveText("Live check unavailable");
  await page.clock.fastForward(60000);
  await expect(page.locator("[data-live-check]").nth(1)).toHaveText("Available");
  await expect(earlier).toHaveJSProperty("open", false);
  await expect(panel).toBeHidden();
});

test("preflight respects retry timing across edits and never retries automatically", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.clock.install({time:new Date("2026-12-10T12:00:00Z")});
  const names:string[] = [];
  await page.route("**/api/v1/mcp",route => {
    names.push(route.request().postDataJSON().params.name);
    return route.fulfill({status:429,headers:{"Retry-After":"120"}});
  });
  await page.goto("/join/preflight/");
  await page.locator("#subject").fill("TASK-000001");
  await page.locator("#title").fill("Fixture title");
  await page.locator("#record").fill("findings/FND-000001/finding.md");
  await page.locator("#draft").fill("Fixture draft");
  const check = page.getByRole("button",{name:"Run checks"});
  await check.click();
  const status = page.locator("[data-result]");
  await expect(status).toContainText("Retry after");
  await expect(status).toContainText("stayed in this browser");
  await page.clock.fastForward(90000);
  await page.locator("#title").fill("Edited title");
  await check.click();
  await expect(status).toContainText("No new requests were sent");
  await page.clock.fastForward(40000);
  expect(names.sort()).toEqual(["baseline","context_pack"]);
  await check.click();
  await expect.poll(() => names.length).toBe(4);
});

test("join and status explain the hold on assignments when the review trails upstream", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.route("**/api/v1/status", r => r.fulfill({json:{
    generated_at:new Date().toISOString(),mode:"normal",pauses:[],
    components:[{name:"task-api",state:"ok"},{name:"leasing",state:"paused",reason:"baseline-does-not-match-upstream-main"}],
  }}));
  await page.route("**/api/v1/board", r => r.fulfill({json:{}}));
  await page.goto("/join/#availability");
  await page.getByRole("button",{name:"Check task availability"}).click();
  await expect(page.locator('[data-join-check] [role="status"]')).toContainText("catches up with the latest leanSPHINCS code");
  await page.goto("/status/");
  await expect(page.locator("[data-live-check]").nth(1)).toHaveText("Awaiting code update");
});
