import { test, expect } from "@playwright/test";

const now = Date.parse("2030-01-02T00:00:00Z");
const at = (delta = 0) => new Date(now + delta).toISOString();
const profile = "/people/bob-fixture/";
const login = "BOB-fixture";
const task = "TASK-000001";

test("the public profile keeps notes without JavaScript and waits for an explicit follow", async ({page,javaScriptEnabled}) => {
  const calls:string[] = [];
  await page.route("**/api/**", r => {
    calls.push(new URL(r.request().url()).pathname);
    return r.fulfill({status:503});
  });
  await page.goto(profile);
  const progress = page.locator("#progress");
  await expect(progress.locator("article")).toBeHidden();
  expect(calls).toEqual([]);
  await progress.locator("summary").click();
  await expect(progress.locator("article:visible")).toHaveCount(1);
  await expect(progress.locator("blockquote")).toHaveText("Read the section <b>twice</b>.");
  await expect(progress.locator("blockquote b")).toHaveCount(0);
  await expect(progress.locator("a.field-task")).toHaveAttribute("href","/node/TASK-000001/");
  if (javaScriptEnabled) {
    await expect(progress.locator("[data-watch-status]")).toContainText("Live progress unavailable");
    expect(calls).toEqual(["/api/v1/progress/9000002"]);
  } else expect(calls).toEqual([]);
});

test("stable profile links follow the account, keep the last good response and stop on close", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.clock.install({time:now});
  await page.setViewportSize({width:320,height:780});
  let reads = 0;
  await page.route("**/api/v1/progress/9000002", r => {
    const generated_at = at(60000 * reads++);
    const note = {task,at:at(),type:"progress",login:"renamed",text:"<img src=x> safe as text"};
    const wrong = reads === 2;
    return r.fulfill({json:{schema:"sphincs-progress/1",generated_at,account:wrong ? 9000001 : 9000002,
      login:"renamed",tasks:wrong ? ["TASK-000002"] : [task],notes:[note]}});
  });
  await page.goto("/people/u9000002/#progress");
  await expect(page).toHaveURL(/\/people\/bob-fixture\/#progress$/);
  const panel = page.locator("#progress");
  const status = panel.locator("[data-watch-status]");
  const assignments = panel.locator("[data-watch-list]");
  await expect(status).toContainText("1 active assignment");
  await expect(assignments.locator("a").first()).toHaveAttribute("href","/node/TASK-000001/");
  await expect(assignments).not.toContainText("TASK-000002");
  await panel.locator("#reports").scrollIntoViewIfNeeded();
  await panel.getByRole("button",{name:"Show 1 new note"}).click();
  await expect(panel.locator("article")).toHaveCount(2);
  await expect(panel.locator("blockquote").first()).toHaveText("<img src=x> safe as text");
  await expect(panel.locator("img")).toHaveCount(0);
  await expect(status).toContainText("Now @renamed");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.clock.fastForward(60000);
  await expect(status).toContainText("Live progress unavailable");
  await expect(assignments).toContainText(task);
  await panel.getByRole("button",{name:"Pause updates"}).click();
  await page.clock.fastForward(60000);
  expect(reads).toBe(2);
  await expect(assignments).not.toContainText("TASK-000002");
  await panel.getByRole("button",{name:"Resume updates"}).click();
  await expect(status).toContainText("1 active assignment");
  await panel.locator("summary").click();
  await expect(assignments).toBeHidden();
  await page.clock.fastForward(60000);
  expect(reads).toBe(3);
});

test("a handle-only host leaves the profile on published evidence", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.clock.install({time:now});
  const calls:string[] = [];
  await page.route("**/api/**", r => {
    calls.push(new URL(r.request().url()).pathname);
    return r.fulfill({json:{schema:"sphincs-board/1",generated_at:at(),tasks:[{id:task,active:1,holders:[login]}]}});
  });
  await page.goto(profile + "#progress");
  const panel = page.locator("#progress");
  await expect(panel.locator("[data-watch-status]")).toContainText("Live progress unavailable");
  await expect(panel.locator("[data-watch-list]")).toBeEmpty();
  await expect(panel.locator("blockquote")).toHaveText("Read the section <b>twice</b>.");
  expect(calls).toEqual(["/api/v1/progress/9000002"]);
});

test("many concurrent tasks stay navigable and closing an in-flight check cancels it", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.clock.install({time:now});
  let reads = 0;
  let finish:() => void = () => {};
  const wait = new Promise<void>(resolve => { finish = resolve; });
  const tasks = Array.from({length:100},(_,i) => "TASK-" + String(i+1).padStart(6,"0"));
  await page.route("**/api/v1/progress/9000002", async r => {
    const first = ++reads === 1;
    if (first) await wait;
    await r.fulfill({ json:{schema:"sphincs-progress/1",account:9000002,login,notes:[],generated_at:at(),tasks:first ? tasks.slice(0,1) : tasks} });
  });
  await page.goto(profile + "#progress");
  const panel = page.locator("#progress");
  await expect.poll(()=>reads).toBe(1);
  await panel.locator("summary").click();
  await expect(panel.locator("[data-watch-status]")).toContainText("Waiting for account updates");
  finish();
  await panel.locator("summary").click();
  await expect(panel.locator("[data-watch-status]")).toContainText("100 active assignments");
  const cards = panel.locator("[data-watch-list] > div:visible");
  await expect(cards).toHaveCount(6);
  const more = panel.locator("[data-watch-more]");
  for (let i=0;i<16;i++) await more.click();
  await expect(cards).toHaveCount(100);
  await expect(cards.last()).toContainText("TASK-000100");
  await expect(more).toBeHidden();
  expect(reads).toBe(2);
});

test("profile cards change when a task is replaced and clear on expiry", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.clock.install({time:now});
  let reads = 0;
  await page.route("**/api/v1/progress/9000002", r => {
    const tasks = [[task],["TASK-000002"],[]][reads] ?? [];
    return r.fulfill({json:{schema:"sphincs-progress/1",account:9000002,generated_at:at(60000 * reads++),
      login:tasks.length ? login : null,tasks,notes:[]}});
  });
  await page.goto(profile + "#progress");
  const cards = page.locator("[data-watch-list]");
  await expect(cards).toContainText(task);
  await page.clock.fastForward(60000);
  await expect(cards).toContainText("TASK-000002");
  await expect(cards).not.toContainText(task);
  await page.clock.fastForward(60000);
  await expect(cards).toBeEmpty();
  await expect(page.locator("[data-watch-status]")).toContainText("No public assignments shown");
});

test("the progress bookmark uses the account ID with and without clipboard support", async ({page,javaScriptEnabled}) => {
  await page.setViewportSize({width:320,height:780});
  await page.route("**/api/**", r => r.fulfill({status:503}));
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {value:{
      writeText:async (text:string) => {document.body.dataset.copied = text;},
    }});
  });
  await page.goto(profile);
  await page.locator("#progress summary").click();
  const link = page.locator("#progress-url");
  const button = page.locator('[data-copy-target="progress-url"]');
  await expect(link).toHaveAttribute("href","/people/u9000002/#progress");
  await expect(link).toHaveText(/^https?:\/\/[^/]+\/people\/u9000002\/#progress$/);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (!javaScriptEnabled) {
    await expect(button).toBeHidden();
    return;
  }
  await button.click();
  await expect(page.locator("body")).toHaveAttribute("data-copied",await link.innerText());
  await expect(page.locator("#progress-feedback")).toHaveText("Copied to clipboard.");
});

test("a first assignment and notes are public before the next directory build", async ({page,javaScriptEnabled}) => {
  const calls:string[] = [];
  await page.clock.install({time:now});
  await page.setViewportSize({width:320,height:780});
  await page.route("**/api/**", r => {
    calls.push(new URL(r.request().url()).pathname);
    return r.fulfill({json:{schema:"sphincs-progress/1",account:888,generated_at:at(),login:"new-person",
      tasks:[task],notes:[{task,login:"new-person",at:at(-60000),type:"progress",text:"A first note"}]}});
  });
  await page.goto("/fleet/progress/#account=888x");
  await expect(page.locator("[data-progress-help]")).toBeVisible();
  await expect(page.locator("#progress")).toBeHidden();
  expect(calls).toEqual([]);
  await page.goto("/fleet/progress/#account=888");
  if (!javaScriptEnabled) {
    await expect(page.locator("[data-progress-help]")).toBeVisible();
    expect(calls).toEqual([]);
    return;
  }
  await expect(page.locator("[data-progress-account]")).toHaveText("GitHub ID 888");
  await expect(page.locator("[data-watch-status]")).toContainText("@new-person");
  await expect(page.locator("[data-watch-list]")).toContainText(task);
  await page.locator("#reports").scrollIntoViewIfNeeded();
  await expect(page.locator("blockquote")).toHaveText("A first note");
  await expect(page.locator("#progress-url")).toHaveAttribute("href","/fleet/progress/#account=888");
  expect(calls).toEqual(["/api/v1/progress/888"]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("failed first checks do not report an empty account", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.route("**/api/v1/progress/888", r => r.fulfill({status:503}));
  await page.goto("/fleet/progress/#account=888");
  await expect(page.locator("[data-watch-status]")).toContainText("Live progress unavailable");
  await expect(page.locator("[data-note-count]")).toBeEmpty();
  await expect(page.locator("[data-note-empty]")).toHaveText("No live reading available.");
});

test("profile task labels load once on demand and recover without hiding live work", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.clock.install({time:now});
  let attempts = 0, checks = 0;
  await page.route("**/fleet/tasks/*.json", route => ++attempts === 1 ? route.fulfill({status:503}) : route.continue());
  await page.route("**/api/v1/progress/9000002", route => {
    const generated_at = at(60000 * checks++);
    const tasks = checks === 1 ? [] : [task];
    return route.fulfill({json:{schema:"sphincs-progress/1",account:9000002,generated_at,
      login:tasks.length ? login : null,tasks,notes:[]}});
  });
  await page.goto(profile + "#progress");
  const cards = page.locator("[data-watch-list]");
  await expect(page.locator("[data-watch-status]")).toContainText("No public assignments shown");
  expect(attempts).toBe(0);
  await page.clock.fastForward(60000);
  await expect(cards).toContainText(task);
  await expect.poll(()=>attempts).toBe(1);
  await expect(cards.locator("a")).toHaveAttribute("href","/board/task/#task=" + task);
  await page.clock.fastForward(60000);
  await expect(cards.locator("a").first()).toHaveAttribute("href","/node/TASK-000001/");
  await page.clock.fastForward(60000);
  await expect.poll(()=>checks).toBe(4);
  expect(attempts).toBe(2);
});

test("an early bookmark finds published credit by ID even when live updates fail", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.setViewportSize({width:320,height:780});
  let attempts = 0;
  await page.route("**/api/v1/progress/*", r => r.fulfill({status:503}));
  await page.route("**/leaderboards/directory/*.json", r => ++attempts === 1 ? r.fulfill({status:503}) : r.continue());
  await page.goto("/fleet/progress/#account=9000002");
  const credit = page.locator("[data-progress-credit]");
  const toggle = credit.locator("summary");
  await expect(toggle).toBeVisible();
  expect(attempts).toBe(0);
  await toggle.click();
  await expect(credit).toContainText("Close and reopen to retry");
  await toggle.click();
  await toggle.click();
  await expect(credit).toContainText("Overall rank #4");
  await expect(credit).toContainText("5 merged records");
  await expect(credit).toContainText("4 decided");
  await expect(credit.getByText("Public profile →")).toHaveAttribute("href","/people/u9000002/");
  await expect(credit.getByText("Overall leaderboard →")).toHaveAttribute("href","/leaderboards/#account=9000002");
  await expect(credit.getByText("Reviewer leaderboard →")).toHaveAttribute("href","/leaderboards/reviewers/all/#account=9000002");
  await toggle.click();
  await toggle.click();
  expect(attempts).toBe(2);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.goto("/fleet/progress/#account=888");
  await toggle.click();
  await expect(credit).toContainText("No profile for this ID");
  await expect(credit.locator("nav")).toBeHidden();
});

test("new assignments and notes open the same live task before publication", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.clock.install({time:now});
  const fresh = "TASK-999999";
  const calls:string[] = [];
  await page.route("**/api/**", route => {
    calls.push(new URL(route.request().url()).pathname);
    return route.fulfill({json:{schema:"sphincs-progress/1",account:888,generated_at:at(),login,
      tasks:[fresh,task],notes:[{task:fresh,login,at:at(-60000),type:"progress",text:"First note"}]}});
  });
  let release!:() => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/fleet/tasks/*.json", async route => { await wait; await route.continue(); });
  await page.goto("/fleet/progress/#account=888",{waitUntil:"domcontentloaded"});
  const cards = page.locator("[data-watch-list] > div");
  const existing = cards.nth(1).locator("a").first();
  await expect(existing).toHaveAttribute("href","/board/task/#task=" + task);
  await existing.focus();
  release();
  await expect(existing).toHaveAttribute("href","/node/" + task + "/");
  await expect(existing).toBeFocused();
  await expect(cards.first().locator("a")).toHaveAttribute("href","/board/task/#task=" + fresh);
  await page.locator("#reports").scrollIntoViewIfNeeded();
  await expect(page.locator("a.field-task")).toHaveAttribute("href","/board/task/#task=" + fresh);
  expect(calls).toEqual(["/api/v1/progress/888"]);
});

test("join follows a numeric ID through account changes and Back", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.setViewportSize({width:320,height:780});
  const checks:number[] = [];
  await page.route("**/api/v1/progress/*", route => {
    const account = Number(route.request().url().split("/").pop());
    checks.push(account);
    return route.fulfill({json:{schema:"sphincs-progress/1",account,generated_at:new Date().toISOString(),
      login:"helper-"+account,tasks:["TASK-"+account],notes:[]}});
  });
  await page.goto("/join/");
  const field = page.locator("#join-handle");
  await field.fill("#9007199254740992");
  await field.press("Enter");
  expect(await field.evaluate(el => (el as HTMLInputElement).validity.customError)).toBe(true);
  expect(checks).toEqual([]);
  for (const id of [888,889]) {
    await field.fill("#"+id);
    await field.press("Enter");
    await expect(page.locator("[data-progress-account]")).toHaveText("GitHub ID "+id);
    await expect(page.locator("[data-watch-list]")).toContainText("TASK-"+id);
    await expect(page.locator("#progress-url")).toHaveAttribute("href","/fleet/progress/#account="+id);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  await page.goBack();
  await expect(page.locator("[data-progress-account]")).toHaveText("GitHub ID 888");
  await expect(page.locator("[data-watch-list]")).toContainText("TASK-888");
  await expect(page.locator("[data-watch-list]")).not.toContainText("TASK-889");
});

test("recent work stays separate from active assignments and finding verdicts", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.clock.install({time:now});
  const ended = {task,state:"fulfilled",ended_at:at(-60000)};
  const samples = [
    {...ended,pull:{number:45,state:"open"}},
    {...ended,pull:{number:45,state:"merged"}},
    {...ended,task:"TASK-999999",state:"released"},
    {...ended,state:"expired",ended_at:at(-7*86400000)},
    undefined,
  ];
  let reads = 0;
  await page.route("**/api/v1/progress/888", route => {
    const sample = reads++;
    return route.fulfill({json:{schema:"sphincs-progress/1",account:888,generated_at:at(sample*60000),
      login:null,tasks:[],notes:[],recent_assignment:samples[sample]}});
  });
  await page.goto("/fleet/progress/#account=888");
  const recent = page.locator("[data-watch-recent]");
  const pr = recent.locator("[data-ended-pull]");
  await expect(page.locator("[data-watch-list]")).toBeEmpty();
  await expect(recent.locator("[data-ended-task]")).toHaveAttribute("href","/node/"+task+"/#work");
  await expect(pr).toHaveAttribute("href","https://github.com/autoethsearch/autoethsearch.org/pull/45");
  const findings = recent.locator("[data-ended-findings]");
  await expect(findings).toHaveAttribute("href","/findings/#filters?pr=45");
  await expect(pr).toContainText("open");
  await pr.focus();
  await page.clock.fastForward(60000);
  await expect(pr).toBeFocused();
  expect(reads).toBe(1);
  await page.locator("[data-watch-pause]").focus();
  await page.clock.fastForward(60000);
  await expect(pr).toContainText("merged");
  await expect(recent).toContainText("does not confirm a finding");
  await page.clock.fastForward(60000);
  await expect(recent).toContainText("Released");
  await expect(pr).not.toHaveAttribute("href",/.+/);
  await expect(findings).toBeHidden();
  await expect(findings).not.toHaveAttribute("href",/.+/);
  await expect(recent.locator("[data-ended-task]")).toHaveAttribute("href","/board/task/#task=TASK-999999");
  await page.clock.fastForward(60000);
  await expect(recent).toBeHidden();
  await page.clock.fastForward(60000);
  await expect(recent).toBeHidden();
});

test("account progress honors a service retry date across close and reopen", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.clock.install({time:now});
  let reads = 0;
  await page.route("**/api/v1/progress/888", route => ++reads === 1
    ? route.fulfill({status:503,headers:{"Retry-After":new Date(now+90000).toUTCString()}})
    : route.fulfill({json:{schema:"sphincs-progress/1",account:888,generated_at:at(120000),login:null,tasks:[],notes:[]}}));
  await page.goto("/fleet/progress/#account=888");
  const status = page.locator("[data-watch-status]");
  await expect(status).toContainText("00:01:30 GMT");
  await page.locator("#progress summary").first().click();
  await page.locator("#progress summary").first().click();
  await page.clock.fastForward(60000);
  await expect(status).toContainText("Retry after");
  expect(reads).toBe(1);
  await page.clock.fastForward(60000);
  await expect(status).toContainText("No public assignments shown");
  expect(reads).toBe(2);
});

test("an early bookmark discovers a newly published profile without reloading live progress", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.clock.install({time:now});
  const data = JSON.stringify([{id:888,login:"NewUser",records:1,overall:12,observer:false,reviews:{all:[1,0,0]}}]);
  const {createHash} = await import("node:crypto");
  const hash = createHash("sha256").update(data).digest("hex");
  let reads = 0, checks = 0;
  await page.route("**/api/v1/progress/888",r => {
    reads++;
    return r.fulfill({json:{schema:"sphincs-progress/1",account:888,generated_at:at(),login:null,tasks:[],notes:[]}});
  });
  await page.route("**/data/content-manifest.json",r => r.fulfill({json:{
    schema:"sphincs-content-manifest/1",baseline:"R0",generated_from_snapshot:at(-60000*(++checks)),rank_directory_sha256:hash,
  }}));
  await page.route("**/leaderboards/directory/"+hash+".json",r=>r.fulfill({contentType:"application/json",body:data}));
  await page.goto("/fleet/progress/#account=888");
  const credit = page.locator("[data-progress-credit]");
  await credit.locator("summary").click();
  await expect(credit).toContainText("No profile for this ID");
  expect(checks).toBe(0);
  const refresh = credit.getByRole("button",{name:"Check for new credit"});
  await refresh.click();
  await expect(credit).toContainText("Overall rank #12");
  await expect(credit.locator("[data-rank-time]")).toContainText("2030-01-01 23:59 UTC");
  await expect(credit.getByText("Public profile →")).toHaveAttribute("href","/people/u888/");
  await refresh.click();
  await expect(credit).toContainText("Couldn’t confirm");
  await expect(credit).toContainText("Overall rank #12");
  expect(reads).toBe(1);
});

test("new merged records remain visible through a missing ledger and rank recovery", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.clock.install({time:now});
  const {createHash} = await import("node:crypto");
  const directory = new Map<string,string>();
  let checks = 0;
  await page.route("**/api/v1/progress/888",r => r.fulfill({json:{
    schema:"sphincs-progress/1",account:888,generated_at:at(),login:null,tasks:[],notes:[],
  }}));
  await page.route("**/data/content-manifest.json",r => {
    const reported = ++checks === 2;
    const body = JSON.stringify([{id:888,login:"NewUser",records:2,overall:reported ? 9 : undefined,
      observer:false,reviews:{all:[1,0,0]}}]);
    const hash = createHash("sha256").update(body).digest("hex");
    directory.set("/leaderboards/directory/"+hash+".json",body);
    return r.fulfill({json:{schema:"sphincs-content-manifest/1",baseline:"R0",
      generated_from_snapshot:at(reported ? 0 : -60000),rank_directory_sha256:hash,points_ledger_reported:reported}});
  });
  await page.route("**/leaderboards/directory/*.json",route => {
    const body = directory.get(new URL(route.request().url()).pathname);
    return body ? route.fulfill({contentType:"application/json",body}) : route.continue();
  });
  await page.goto("/fleet/progress/#account=888");
  const credit = page.locator("[data-progress-credit]");
  await credit.locator("summary").click();
  const refresh = credit.locator("[data-refresh-credit]");
  await refresh.click();
  await expect(credit).toContainText("Overall ranking unavailable.");
  await expect(credit).toContainText("2 merged records");
  await expect(credit.locator("[data-rank-time]")).toContainText("Credit snapshot");
  await expect(credit.getByText("Reviewer leaderboard →")).toHaveAttribute("href","/leaderboards/reviewers/all/#account=888");
  await refresh.click();
  await expect(credit).toContainText("Overall rank #9");
  await expect(credit.locator("[data-rank-time]")).toContainText("Ranking snapshot");
});

test("return to an explicitly saved public ID without polling from Home or Join", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  const calls:string[] = [];
  await page.route("**/api/v1/progress/*", route => {
    calls.push(new URL(route.request().url()).pathname);
    return route.fulfill({status:503});
  });
  await page.goto(profile+"#progress");
  await expect(page.getByRole("button",{name:"Save #9000002 here"})).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("sphincs-progress-id"))).toBeNull();
  await page.getByRole("button",{name:"Save #9000002 here"}).click();
  await expect(page.locator("[data-shortcut-status]")).toContainText("Saved #9000002");
  await page.goto("/");
  const link = page.locator("[data-saved-progress]");
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute("href","/fleet/progress/#account=9000002");
  await page.goto("/join/");
  await expect(link).toBeVisible();
  expect(calls).toEqual(["/api/v1/progress/9000002"]);
  await link.click();
  await expect(page.locator("[data-progress-account]")).toHaveText("GitHub ID 9000002");
  await page.goto("/fleet/progress/#account=888");
  await page.getByRole("button",{name:"Replace #9000002 with #888"}).click();
  await page.goto("/");
  await expect(link).toHaveAttribute("href","/fleet/progress/#account=888");
  await page.getByRole("button",{name:"Remove shortcut"}).click();
  await expect(link).toBeHidden();
  await expect(page.locator('[data-join-box] a[href="/how/"]')).toBeFocused();
  await page.reload();
  await expect(link).toBeHidden();
});
