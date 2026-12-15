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
  await page.getByRole("searchbox", { name: "Filter active participants", exact: true }).fill("fixture-099");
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
  await expect(recent.locator("time").first()).toHaveText(/^\d{4}-\d\d-\d\d UTC$/);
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
  await page.getByRole("link",{name:"Find @alice-fixture on the roster"}).click();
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
  await page.getByRole("searchbox", { name: "Filter active participants", exact: true }).fill("fixture2");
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
  await expect(page.locator("[data-arrival-names] a")).toHaveAttribute("href","/fleet/#participant="+name);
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
  await page.getByRole("link",{name:"Find @alice-fixture on the roster"}).click();
  const fallback = page.locator("[data-fleet-fallback]");
  await expect(fallback).toBeInViewport();
  await expect(fallback.locator("[data-published-work]")).toHaveAttribute("href","/people/alice-fixture/#leases-h");
  await page.getByRole("button",{name:"Pause updates"}).click();
  await expect(fallback.locator("[data-retry-fleet]")).toBeDisabled();
  await page.getByRole("button",{name:"Resume updates"}).click();
  await expect(fallback).toBeHidden();
  await expect(page.locator(".participant")).toHaveCount(1);
  await expect(page.locator(".participant")).toContainText("ALICE-FIXTURE");
  expect(requests).toBe(2);
});

test("an unlisted handle stays selected through directory fallback and manual retry", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  let healthy = false;
  await page.route("**/api/v1/board", route => healthy ? route.fulfill({json:{
    schema:"sphincs-board/1", generated_at:new Date().toISOString(),
    tasks:[{id:"TASK-000001",active:0,holders:[]}],
  }}) : route.fulfill({status:503}));
  await page.goto("/fleet/#participant=unpublished");
  const fallback = page.locator("[data-fleet-fallback]");
  await expect(fallback.locator("[data-published-work]")).toHaveAttribute("href","/people/#handle=unpublished");
  await expect(fallback.locator("[data-published-work]")).toContainText("@unpublished");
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

test("follow a new account from the invitation before its first assignment or profile", async ({page,javaScriptEnabled}) => {
  await page.setViewportSize({width:320,height:780});
  const now = Date.now();
  await page.clock.install({time:now});
  const requests:string[] = [];
  let started = false;
  await page.route("**/api/v1/board*", route => {
    requests.push(route.request().url());
    const holders = started ? ["first-visit","first-visit-2"] : [];
    return route.fulfill({json:{schema:"sphincs-board/1", generated_at:new Date(now+(started ? 60000 : 0)).toISOString(),
      tasks:[{id:"TASK-000001",active:holders.length,holders}]}});
  });
  await page.goto("/how/");
  await page.getByRole("link",{name:"Follow your agent"}).click();
  await expect(page.locator("#follow")).toBeInViewport();
  if (!javaScriptEnabled) {
    await expect(page.locator("[data-follow-static] a")).toHaveAttribute("href","/people/");
    await expect(page.locator("[data-follow-form]")).toBeHidden();
    return;
  }
  const input = page.locator("#follow-handle");
  await input.fill("@invalid/path");
  await input.press("Enter");
  await expect(page).toHaveURL(/#follow$/);
  await input.fill("@FIRST-visit");
  await input.press("Enter");
  await expect(page).toHaveURL(/#participant=FIRST-visit$/);
  await expect(page.locator("[data-fleet-selection]")).toBeInViewport();
  await expect(page.locator("[data-follow-notes]")).toBeHidden();
  await expect(page.locator("[data-first-assignment]")).toBeVisible();
  await expect(page.locator("[data-first-assignment] a").first()).toHaveAttribute("href","/join/#signin");
  await expect(page.locator("[data-first-assignment] a[href='/settings/#profile']")).toHaveCount(1);
  await expect(page.locator("[data-fleet-summary]")).toContainText("No active assignments shown");
  await expect(page.locator("[data-follow-update]")).toContainText("Checks every minute");
  started = true;
  await page.clock.fastForward(60000);
  await expect(page.locator(".participant")).toHaveCount(1);
  await expect(page.locator(".participant")).toContainText("@first-visit");
  await expect(page.locator("[data-first-assignment]")).toBeHidden();
  await expect(page.locator(".participant")).not.toContainText("@first-visit-2");
  expect(requests.map(url => new URL(url).pathname+new URL(url).search)).toEqual(["/api/v1/board","/api/v1/board"]);
  await page.locator("[data-pause-fleet]").click();
  await expect(page.locator("[data-follow-update]")).toContainText("Updates paused");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("following a handle while the initial board is pending provides feedback and focuses the result", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/v1/board", async route => {
    await waiting;
    await route.fulfill({json:{schema:"sphincs-board/1",generated_at:new Date().toISOString(),
      tasks:[{id:"TASK-000001",active:1,holders:["new-visitor"]}]}});
  });
  await page.goto("/fleet/#follow");
  const field = page.locator("#follow-handle");
  try {
    await field.fill("@new-visitor");
    await field.press("Enter");
    await expect(page.locator("[data-follow-pending]")).toHaveText("Checking public assignments for @new-visitor…");
  } finally { release(); }
  await expect(page.locator("[data-follow-pending]")).toBeHidden();
  await expect(page.locator("[data-fleet-view]")).toBeFocused();
  await expect(page.locator(".participant")).toContainText("@new-visitor");
});

test("a missing directory entry can still follow work, published contributors keep their profile", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.route("**/api/v1/board", route => route.fulfill({json:{schema:"sphincs-board/1",generated_at:new Date().toISOString(),
    tasks:[{id:"TASK-000002",active:1,holders:["new-visitor"]}]}}));
  await page.goto("/people/#handle=new-visitor");
  const early = page.locator("[data-early-lookup] a");
  const search = page.locator("[data-directory] input");
  await expect(early).toHaveAttribute("href","/fleet/#participant=new-visitor");
  await search.fill("new-visitor#extra");
  await expect(early).toBeHidden();
  await expect(early).not.toHaveAttribute("href",/.+/);
  await search.fill("@NEW-visitor");
  await expect(early).toHaveAttribute("href","/fleet/#participant=new-visitor");
  await early.click();
  await expect(page.locator(".participant")).toContainText("@new-visitor");
  await page.locator("#follow-handle").fill("Alice-fixture");
  await page.locator("[data-follow-form] button").click();
  const link = page.locator("[data-follow-notes]");
  await expect(link).toHaveAttribute("href","/people/alice-fixture/#progress");
  await link.click();
  await expect(page.locator("[data-profile-progress]")).toHaveJSProperty("open",true);
});

test("join help goes straight to the matching public roster without sending the handle", async ({page,javaScriptEnabled}) => {
  await page.setViewportSize({width:320,height:780});
  const requests:string[] = [];
  page.on("request", r => requests.push(r.url().split("#")[0]!));
  await page.route("**/api/v1/board", route => route.fulfill({json:{
    schema:"sphincs-board/1", generated_at:new Date().toISOString(),
    tasks:[{id:"TASK-000001",active:2,holders:["roster-test","roster-test-2"]}],
  }}));
  for (const path of ["/how/", "/join/"]) {
    await page.goto(path);
    if (path !== "/join/") {
      await page.locator("[data-join] summary").click();
      await expect(page.locator("[data-join-progress] li")).toHaveCount(3);
    }
    await expect(page.locator("[data-join-directory]")).toHaveAttribute("href","/people/");
    const form = page.locator("[data-join-tracker]");
    if (!javaScriptEnabled) {
      await expect(form).toBeHidden();
      continue;
    }
    const input = form.getByLabel("GitHub handle");
    await input.fill("@invalid/path");
    await input.press("Enter");
    expect(await input.evaluate(el => (el as HTMLInputElement).validity.patternMismatch)).toBe(true);
    expect(new URL(page.url()).pathname).toBe(path);
    await input.fill("@Roster-Test");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await input.press("Enter");
    await expect(page).toHaveURL(/\/fleet\/#participant=Roster-Test$/);
    await expect(page.locator(".participant")).toHaveCount(1);
    await expect(page.locator("[data-first-assignment]")).toBeHidden();
    await expect(page.locator("[data-follow-rank]")).toHaveAttribute("href","/leaderboards/#handle=Roster-Test");
  }
  // The public board already listed this login. The private form must not send the search to anyone.
  expect(requests.filter(url => url.toLowerCase().includes("roster-test") &&
    !/^https:\/\/avatars\.githubusercontent\.com\/roster-test(?:-2)?\?s=96$/.test(url))).toEqual([]);
});

test("search a large task roster and return to the same person after an update", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  const now = Date.now();
  await page.clock.install({time:now});
  await page.setViewportSize({width:320,height:780});
  const names = Array.from({length:100},(_,i) => "helper-" + String(i).padStart(3,"0"));
  let calls = 0;
  await page.route("**/api/v1/board", route => {
    const sample = calls++;
    const holders = sample ? ["helper-000a",...names] : names;
    return route.fulfill({json:{schema:"sphincs-board/1", generated_at:new Date(now+sample*60000).toISOString(), tasks:[
      {id:"TASK-000001",active:holders.length+2,holders},
      {id:"TASK-000002",active:6,holders:["helper-023","helper-outside"]},
    ]}});
  });
  await page.goto("/fleet/#task=TASK-000001");
  const search = page.getByRole("searchbox", { name: "Filter active participants", exact: true });
  const cards = page.locator(".participant");
  const summary = page.locator("[data-fleet-summary]");
  await expect(summary).toContainText("2 assignments on this task without a public name");
  await search.fill("@helper-outside");
  await expect(cards).toHaveCount(0);
  await expect(summary).toContainText("No matching public names on this task");
  await search.fill("@helper-");
  await expect(page).toHaveURL(/#task=TASK-000001$/);
  await expect(summary).toContainText("of 100 named participants");
  const pager = page.locator("[data-roster-page]");
  await expect(pager).toContainText("of 9");
  await pager.getByRole("spinbutton").fill("2");
  await pager.getByRole("spinbutton").press("Enter");
  await expect(cards.last()).toContainText("helper-023");
  await cards.last().getByRole("button",{name:"Follow @helper-023"}).click();
  await expect(page).toHaveURL(/#participant=helper-023$/);
  await expect(cards).toHaveCount(1);
  await expect(cards).toContainText("2 assignments");
  await page.clock.fastForward(60000);
  await expect(page.locator("[data-follow-update]")).toContainText(new Date(now+60000).toISOString().slice(11,19));
  await page.locator("[data-roster-return]").click();
  await expect(search).toHaveValue("@helper-");
  await expect(summary).toContainText("25–36 of 101");
  await expect(cards.first().getByRole("button",{name:"Follow @helper-023"})).toBeFocused();
  await expect(cards.first()).toContainText("1 assignment");
  await expect(pager.getByRole("spinbutton")).toHaveValue("3");
  await page.locator("[data-fleet-selection] button").click();
  await expect(search).toHaveValue("");
  await expect(summary).toContainText("6 assignments across the board without a public name");
  expect(calls).toBe(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("following separates first-time help from earlier public assignments", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  const now = Date.parse("2026-12-10T12:00Z");
  await page.clock.install({time:now});
  await page.setViewportSize({width:320,height:780});
  let sample = 0;
  await page.route("**/api/v1/board", route => {
    const n = sample++;
    if (n === 3) return route.fulfill({status:503});
    const holders = n === 1 || n === 2 ? ["New-Visitor"] : [];
    return route.fulfill({json:{schema:"sphincs-board/1",generated_at:new Date(now+n*60000).toISOString(),
      tasks:[{id:"TASK-000001",active:holders.length,holders}]}});
  });
  await page.goto("/fleet/#participant=new-visitor");
  const history = page.locator("[data-follow-history]");
  const help = page.locator("[data-first-assignment]");
  await expect(help).toBeVisible();
  await expect(history).toBeHidden();
  await help.locator("a").first().focus();
  await page.clock.fastForward(60000);
  await expect(history).toBeVisible();
  await expect(page.locator("[data-fleet-view]")).toBeFocused();
  await expect(page.locator("[data-fleet-summary]")).toHaveText("@new-visitor · 1 public assignment");
  await history.locator("summary").click();
  await expect(history.locator("li")).toHaveCount(1);
  await page.clock.fastForward(60000);
  await expect(page.locator("[data-follow-update]")).toContainText("12:02:00");
  await expect(history.locator("li")).toHaveCount(1);
  await page.clock.fastForward(60000);
  await expect(page.locator("[data-follow-update]")).toContainText("Board unavailable");
  await expect(history.locator("li")).toHaveCount(1);
  await page.clock.fastForward(60000);
  await expect(history.locator("summary")).toContainText("Last public assignment seen 2026-12-10 12:02:00 UTC");
  await expect(history.locator("li")).toHaveCount(2);
  await expect(history.locator("li").first()).toContainText("No public assignment shown");
  await expect(help).toBeHidden();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.locator("#follow-handle").fill("Other");
  await page.locator("[data-follow-form] button").click();
  await expect(help).toBeVisible();
  await expect(history).toBeHidden();
  await expect(history.locator("li")).toHaveCount(0);
});

test("sign-in guidance separates GitHub approval, eligibility and public work", async ({page,javaScriptEnabled}) => {
  await page.goto("/join/#signin");
  if (!javaScriptEnabled) await page.locator("[data-step='2'] summary").first().click();
  await expect(page.locator("[data-handoff]")).toBeVisible();
  await expect(page.locator("[data-handoff]")).toContainText("checks for approval automatically");
  await expect(page.locator('[data-status="observer"]')).toContainText("Setup stops here");
  await page.locator('[data-status="eligible"] a').click();
  await expect(page).toHaveURL(/#setup$/);
  await page.goto("/join/#waiting");
  await expect(page.locator("#waiting")).toBeInViewport();
  await expect(page.locator("[data-wait-help]")).toContainText("A task can end without a submission");
  await expect(page.locator("[data-wait-help]")).not.toContainText("Don’t start a second loop");
});

test("browse all arrivals and return to the same person after following", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  const now = Date.now();
  await page.clock.install({time:now});
  await page.setViewportSize({width:320,height:780});
  const names = Array.from({length:25},(_,i) => "helper-" + String(i).padStart(2,"0"));
  let requests = 0;
  await page.route("**/api/v1/board", route => {
    const i = requests++;
    const holders = i ? ["original",...names] : ["original"];
    return route.fulfill({json:{schema:"sphincs-board/1",generated_at:new Date(now+i*60000).toISOString(),
      tasks:[{id:"TASK-000001",active:holders.length+1,holders},
        {id:"TASK-000002",active:1,holders:i ? ["HELPER-24"] : []}]}});
  });
  await page.goto("/fleet/");
  await expect(page.locator("[data-fleet-grid]")).toContainText("@original");
  await expect(page.locator("[data-arrivals]")).toBeHidden();
  await page.clock.fastForward(60000);
  await page.getByRole("link",{name:"Browse 25 arrivals"}).click();
  const summary = page.locator("[data-fleet-summary]");
  await expect(summary).toContainText("1–12 of 25 recent arrivals");
  await expect(page.locator(".participant time").first()).toHaveAttribute("datetime",new Date(now+60000).toISOString());
  const input = page.getByRole("searchbox", { name: "Filter active participants", exact: true });
  await input.fill("original");
  await expect(summary).toContainText("No arrivals match");
  await input.fill("helper");
  await page.locator("[data-fleet-next]").click();
  await page.locator("[data-fleet-next]").click();
  await expect(page.locator(".participant")).toContainText("2 assignments");
  const button = page.getByRole("button",{name:"Follow @helper-24"});
  await button.click();
  await page.getByRole("link",{name:/Back to arrivals/}).click();
  await expect(button).toBeFocused();
  await expect(input).toHaveValue("helper");
  await expect(summary).toContainText("25–25 of 25");
  await page.locator("[data-pause-fleet]").click();
  await expect(page.locator(".participant")).toHaveCount(0);
  await page.locator("[data-fleet-selection] button").click();
  await expect(summary).toContainText("26 named participants");
  expect(requests).toBe(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("returning participants can trace a released assignment when the live board is empty or unavailable", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  let offline = true;
  await page.setViewportSize({width:320,height:780});
  await page.route("**/api/v1/board", route => offline ? route.fulfill({status:503}) : route.fulfill({json:{
    schema:"sphincs-board/1", generated_at:new Date().toISOString(),
    tasks:[{id:"TASK-000001",active:0,holders:[]}],
  }}));
  await page.goto("/fleet/#participant=CAROL-fixture");
  const href = "/fleet/starts/2026-12-10T08-1/#start-LSE-000002";
  await expect(page.locator("[data-published-work]")).toHaveAttribute("href",href);
  offline = false;
  await page.locator("[data-retry-fleet]").click();
  const published = page.locator("[data-follow-start]");
  await expect(published).toBeVisible();
  await expect(published).toContainText("At publication · released");
  await expect(published.locator("a")).toHaveAttribute("href",href);
  await expect(page.locator("[data-first-assignment]")).toBeHidden();
  await expect(page.locator("[data-follow-history]")).toBeHidden();
  await expect(page.locator("[data-fleet-summary]")).toContainText("No active assignments shown");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await published.locator("a").click();
  await expect(page.locator("#start-LSE-000002")).toBeInViewport();
});

test("failed refresh keeps the last roster and supports a manual retry with focus recovery", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  const now = Date.now();
  await page.clock.install({time:now});
  let requests = 0;
  await page.route("**/api/v1/board", route => {
    requests++;
    if (requests === 2) return route.fulfill({status:503});
    const holders = requests === 1 ? [] : ["new-visitor"];
    return route.fulfill({json:{schema:"sphincs-board/1", generated_at:new Date(now+(requests===1?0:60000)).toISOString(),
      tasks:[{id:"TASK-000001",active:holders.length,holders}]}});
  });
  await page.goto("/fleet/#participant=new-visitor");
  const summary = page.locator("[data-fleet-summary]");
  await expect(summary).toContainText("No active assignments shown");
  await page.clock.fastForward(60000);
  const stale = page.locator("[data-roster-stale]");
  await expect(stale).toBeVisible();
  await expect(summary).toContainText("No active assignments shown");
  await stale.getByRole("button",{name:"Retry board check"}).click();
  await expect(stale).toBeHidden();
  await expect(page.locator("[data-fleet-view]")).toBeFocused();
  await expect(summary).toContainText("@new-visitor · 1 public assignment");
  expect(requests).toBe(3);
});

test("first recorded starts appear immediately and stay distinct from observed returns", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  const now = Date.parse("2026-12-10T12:00Z");
  await page.clock.install({time:now});
  await page.setViewportSize({width:320,height:820});
  let sample = 0;
  await page.route("**/api/v1/board", route => {
    const n = sample++;
    const holders = n ? ["original","New-person","returning"] : ["original","New-person"];
    return route.fulfill({json:{
      schema:"sphincs-board/1", generated_at:new Date(now+n*60000).toISOString(),
      first_starts:[
        {login:"NEW-person",at:new Date(now-480000).toISOString()},
        {login:"original",at:new Date(now-600000).toISOString()},
        {login:"absent",at:new Date(now).toISOString()},
      ],
      tasks:[{id:"TASK-000101",active:holders.length,holders}],
    }});
  });
  await page.goto("/fleet/#arrivals");
  const cards = page.locator(".participant");
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText("First recorded task 11:52:00 UTC");
  const map = page.locator("[data-map-arrivals]");
  await expect(map.locator("[data-arrival-caption]")).toContainText("First recorded assignment");
  await expect(map.locator("[data-arrival-position]")).toContainText("Started 11:52 UTC");
  await page.clock.fastForward(60000);
  await expect(cards).toHaveCount(2);
  await expect(cards.first()).toContainText("@returning");
  await expect(cards.first()).toContainText("Seen 12:01:00 UTC");
  await page.clock.fastForward(60000);
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText("@returning");
  await expect(map).not.toContainText("First recorded assignment");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("first tasks show the full total and limit search to the newest public names", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  const now = Date.now();
  await page.clock.install({time:now});
  await page.setViewportSize({width:320,height:780});
  const names = Array.from({length:125},(_,i) => "helper-" + String(i).padStart(3,"0"));
  let calls = 0;
  await page.route("**/api/v1/board", route => {
    const n = calls++;
    const holders = n ? [...names,"returning"] : names;
    return route.fulfill({json:{schema:"sphincs-board/1",generated_at:new Date(now+n*60000).toISOString(),
      first_start_count:125,first_starts:names.slice(0,100).map((login,i)=>({login,at:new Date(now-i*1000).toISOString()})),
      tasks:[{id:"TASK-000001",active:holders.length,holders}]}});
  });
  await page.goto("/fleet/");
  const link = page.locator("[data-first-view]");
  await expect(link).toContainText("125 first tasks · See latest 100");
  await page.clock.fastForward(60000);
  await expect(page.locator("[data-all-arrivals]")).toContainText("101 arrivals");
  await link.click();
  await expect(page.locator("[data-first-scope]")).toContainText("latest 100 of 125");
  const summary = page.locator("[data-fleet-summary]");
  await expect(summary).toContainText("1–12 of 100 first tasks");
  const search = page.getByRole("searchbox", { name: "Filter active participants", exact: true });
  await search.fill("returning");
  await expect(summary).toContainText("No first tasks match");
  await search.fill("helper-099");
  const button = page.getByRole("button",{name:"Follow @helper-099"});
  await button.click();
  await page.getByRole("link",{name:/Back to first tasks/}).click();
  await expect(button).toBeFocused();
  await expect(search).toHaveValue("helper-099");
  await expect(page).toHaveURL(/#first-starts$/);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.locator("[data-pause-fleet]").click();
  await expect(link).toBeHidden();
  await expect(summary).toContainText("First task data unavailable");
  expect(calls).toBe(2);
});

test("late profile links preserve the selected card and keyboard access", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.route("**/api/v1/board", route => route.fulfill({json:{
    schema:"sphincs-board/1", generated_at:new Date().toISOString(),
    tasks:[{id:"TASK-000001",active:1,holders:["Extra-Fixture"]}],
  }}));
  await page.goto("/fleet/#participant=Extra-Fixture");
  const lookup = page.locator("[data-follow-directory]");
  await expect(lookup).toBeVisible();
  await lookup.focus();
  const same = await page.evaluate(() => {
    const card = document.querySelector(".participant");
    const detail = new Map([["extra-fixture","/people/Extra-Fixture/"]]);
    document.dispatchEvent(new CustomEvent("published-profiles",{detail}));
    return !!card && card === document.querySelector(".participant");
  });
  expect(same).toBe(true);
  await expect(lookup).toBeHidden();
  const progress = page.locator("[data-follow-notes]");
  await expect(progress).toBeFocused();
  await expect(page.locator("[data-handle-match]")).toBeVisible();
  await expect(progress).toHaveAttribute("href","/people/Extra-Fixture/#progress");
  await expect(page.locator(".participant-head a")).toHaveAttribute("href","/people/Extra-Fixture/");
});

test("arrivals seen in this tab survive the first-task preview limit and expire independently", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  const now = Date.parse("2026-12-10T12:00Z");
  await page.clock.install({time:now});
  const names = Array.from({length:201},(_,i)=>"person-"+String(i).padStart(3,"0"));
  let call = 0;
  await page.route("**/api/v1/board", route => {
    const n = call++;
    const active = names.slice(0,n === 0 ? 0 : n === 1 ? 100 : 201);
    const first = active.map((login,i)=>({login,at:new Date(now+(i<100 ? 30000 : 90000)).toISOString()}))
      .filter(row=>Date.parse(row.at)>now+n*60000-600000);
    const holders = ["original",...active];
    return route.fulfill({json:{schema:"sphincs-board/1",generated_at:new Date(now+n*60000).toISOString(),
      first_start_count:first.length,first_starts:first.slice(-100),
      tasks:[{id:"TASK-000101",active:holders.length,holders}]}});
  });
  await page.goto("/fleet/#arrivals");
  const summary = page.locator("[data-fleet-summary]");
  await expect(summary).toContainText("No recent arrivals");
  await page.clock.fastForward(60000);
  await expect(summary).toContainText("of 100 recent arrivals");
  await expect(page.locator(".participant").first()).toContainText("First recorded task 12:00:30 UTC");
  await page.clock.fastForward(60000);
  await expect(summary).toContainText("of 201 recent arrivals");
  await expect(page.locator("[data-first-view]")).toContainText("201 first tasks · See latest 100");
  await expect(page.locator("[data-arrival-first]")).toContainText("First tasks · 100");
  await expect(page.locator("[data-arrival-recent]")).toContainText("Recent arrivals · 201");
  await page.getByRole("searchbox", { name: "Filter active participants", exact: true }).fill("person-000");
  await expect(page.locator(".participant")).toContainText("Seen 12:01:00 UTC");
  for (let i=3;i<=11;i++) {
    await page.clock.fastForward(60000);
    await expect(page.locator("[data-roster-stamp]")).toContainText(new Date(now+i*60000).toISOString().slice(11,19));
  }
  await expect(summary).toContainText("No arrivals match");
  await page.clock.fastForward(60000);
  await expect(summary).toContainText("No recent arrivals");
});

test("the fleet distinguishes account totals, public names and leases", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  const now = Date.now();
  await page.clock.install({time:now});
  let call = 0;
  await page.route("**/api/v1/board", route => {
    const n = call++;
    return route.fulfill({json:{schema:"sphincs-board/1",generated_at:new Date(now+n*60000).toISOString(),
      active_accounts:[3,4,1,2][n],
      tasks:[{id:"TASK-000001",active:2,holders:n===3 ? [] : ["Example"]},
        {id:"TASK-000002",active:2,holders:n===3 ? [] : ["Example"]}]}});
  });
  await page.goto("/fleet/");
  const count = page.locator("[data-fleet-count]");
  await expect(count).toHaveText("3 active accounts · 1 public name · 4 leases");
  await expect(page.locator(".participant")).toHaveCount(1);
  await expect(page.locator(".participant")).toContainText("2 assignments");
  await page.clock.fastForward(60000);
  await expect(count).toHaveText("At least 1 active account · 4 leases");
  await page.clock.fastForward(60000);
  await expect(page.locator("[data-roster-stamp]")).toContainText(new Date(now+120000).toISOString().slice(11,19));
  await expect(count).toHaveText("At least 1 active account · 4 leases");
  await page.clock.fastForward(60000);
  await expect(count).toHaveText("2 active accounts · 0 public names · 4 leases");
  await expect(page.locator(".participant")).toHaveCount(0);
});

test("following a handle distinguishes published credit from live assignments", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.setViewportSize({width:320,height:780});
  await page.route("**/api/v1/board", route => route.fulfill({json:{
    schema:"sphincs-board/1", generated_at:new Date().toISOString(),
    tasks:[{id:"TASK-000101",active:3,holders:["Grace-Fixture","dave-fixture","brand-new"]}],
  }}));
  await page.goto("/fleet/#participant=Grace-Fixture");
  const panel = page.locator("[data-follow-credit]");
  const rank = page.locator("[data-follow-rank]");
  const reviews = panel.locator("[data-follow-reviews]");
  await expect(panel).toContainText("2 merged records credited · Overall rank #2");
  await expect(rank).toHaveAttribute("href","/leaderboards/#account=9000007");
  await expect(reviews).toHaveText("Review history · 8 events →");
  await expect(reviews).toHaveAttribute("href","/activity/reviews/u9000007/");
  await expect(page.locator("[data-handle-match]")).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.goto("/fleet/#participant=dave-fixture");
  await expect(panel).toContainText("Overall rank #1");
  await expect(reviews).toBeHidden();
  await expect(reviews).not.toHaveAttribute("href",/.+/);
  await page.goto("/fleet/#participant=brand-new");
  await expect(rank).toHaveAttribute("href","/leaderboards/#handle=brand-new");
  await expect(panel).toBeHidden();
  await expect(panel.locator("[data-follow-records]")).toBeEmpty();
});

test("published credit stays accessible through a first board outage and recovery", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  const now = Date.now();
  await page.clock.install({time:now});
  await page.setViewportSize({width:320,height:780});
  let healthy = false;
  await page.route("**/api/v1/board", route => healthy ? route.fulfill({json:{
    schema:"sphincs-board/1", generated_at:new Date(now+60000).toISOString(),
    tasks:[{id:"TASK-000101",active:1,holders:["Grace-Fixture"]}],
  }}) : route.fulfill({status:503}));
  await page.goto("/fleet/#participant=Grace-Fixture");
  const fallback = page.locator("[data-fleet-fallback]");
  const reviews = page.locator("[data-follow-reviews]");
  await expect(fallback.locator("[data-follow-credit]")).toContainText("Overall rank #2");
  await expect(fallback.locator("[data-handle-match]")).toBeVisible();
  await expect(fallback.locator("[data-follow-update]")).toBeHidden();
  await expect(reviews).toHaveAttribute("href","/activity/reviews/u9000007/");
  await expect(fallback.locator("[data-follow-rank]")).toHaveAttribute("href","/leaderboards/#account=9000007");
  await page.goto("/fleet/#participant=unpublished");
  await expect(fallback.locator("[data-follow-info]")).toBeHidden();
  await expect(reviews).not.toHaveAttribute("href",/.+/);
  await page.goto("/fleet/#participant=Grace-Fixture");
  await expect(reviews).toBeVisible();
  await reviews.focus();
  healthy = true;
  await page.clock.fastForward(60000);
  await expect(fallback).toBeHidden();
  await expect(page.locator("[data-fleet-view] [data-follow-info]")).toBeVisible();
  await expect(reviews).toBeFocused();
  await expect(page.locator("[data-follow-update]")).toContainText("Watching public assignments");
  await expect(page.locator(".participant")).toHaveCount(1);
});

test("an expanded task list follows its handle without freezing map updates", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  const now = Date.now();
  await page.clock.install({time:now});
  let requests = 0;
  await page.route("**/api/v1/board", route => {
    const n = requests++;
    const holders = n ? ["arrival","HELPER"] : ["helper"];
    const tasks = [101,102,103,104].map(id => ({
      id:"TASK-000"+id, active:id === 104 && !n ? 0 : holders.length, holders:id === 104 && !n ? [] : holders,
    }));
    return route.fulfill({json:{schema:"sphincs-board/1",generated_at:new Date(now+n*60000).toISOString(),tasks}});
  });
  await page.goto("/fleet/");
  const grid = page.locator("[data-fleet-grid]");
  const more = grid.locator('[data-more-for="helper"]');
  await more.locator("summary").click();
  await more.locator("a").first().focus();
  await page.clock.fastForward(60000);
  await expect(page.locator("[data-roster-stamp]")).toContainText("Refresh on hold");
  expect(requests).toBe(1);
  await page.locator(".atlas-space").focus();
  await page.clock.fastForward(60000);
  await expect(more.locator("summary")).toHaveText("Show 2 more");
  await expect(more).toHaveJSProperty("open",true);
  await expect(grid.locator('[data-more-for="arrival"]')).toHaveJSProperty("open",false);
  await expect(page.locator("[data-map-total]")).toContainText("8 active assignments");
  await expect(page.locator("[data-arrival-names]")).toContainText("@arrival");
  await expect(page.locator(".atlas-space")).toBeFocused();
  expect(requests).toBe(2);
});

for (const view of ["arrivals","first-starts"]) {
  test(view+" keeps a dated reading across refresh failure without comparing across the gap", async ({page,javaScriptEnabled}) => {
    test.skip(!javaScriptEnabled);
    const now = Date.parse("2026-12-10T12:00Z");
    await page.clock.install({time:now});
    let sample = 0;
    await page.route("**/api/v1/board", route => {
      const n = sample++;
      if (n === 2) return route.fulfill({status:503});
      const holders = n === 0 ? ["first"] : n === 1 ? ["first","returning"] : ["gap"];
      const first_starts = n < 2 ? [{login:"first",at:new Date(now).toISOString()}] : [];
      return route.fulfill({json:{schema:"sphincs-board/1", generated_at:new Date(now+Math.min(n,2)*60000).toISOString(),
        tasks:[{id:"TASK-000101",active:holders.length,holders}],first_starts,first_start_count:first_starts.length}});
    });
    await page.goto("/fleet/#"+view);
    const cards = page.locator(".participant");
    const selection = page.locator("[data-fleet-selection]");
    await expect(cards).toHaveCount(1);
    await page.clock.fastForward(60000);
    await expect(page.locator("[data-arrival-names]")).toContainText("@returning");
    await page.clock.fastForward(60000);
    await expect(page.locator("[data-roster-stale]")).toBeVisible();
    await expect(selection).toContainText("10 minutes ending 2026-12-10 12:01:00 UTC");
    await expect(page.locator("[data-arrivals]")).toBeHidden();
    await expect(page.locator("[data-map-total]")).toContainText("unavailable");
    await expect(cards).toHaveCount(view === "arrivals" ? 2 : 1);
    const input = page.getByRole("searchbox", { name: "Filter active participants", exact: true });
    await input.fill("first");
    await expect(cards).toContainText("@first");
    await input.clear();
    await page.locator("[data-roster-retry]").click();
    await expect(page.locator("[data-roster-stale]")).toBeHidden();
    await expect(selection).toContainText("Last 10 minutes");
    await expect(cards).toHaveCount(0);
    await expect(page.locator("[data-arrivals]")).toBeHidden();
    await expect(page.locator("[data-map-total]")).toContainText("1 active assignment");
  });
}
