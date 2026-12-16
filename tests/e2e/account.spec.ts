import { expect, test } from "@playwright/test";

test("website sign-in requires a supported API and always goes through GitHub", async ({ page, javaScriptEnabled }) => {
  await page.route("**/api/v1/auth/browser", r => r.fulfill({ json:{settings:true} }));
  await page.goto("/");
  await page.locator("[data-sign-in]").click();
  await expect(page).toHaveURL(/\/settings\/$/);
  const link = page.locator("[data-browser-login]");
  await expect(link).toHaveAttribute("href", "/auth/github/settings");
  if (javaScriptEnabled) await expect(link).toBeVisible();
  else await expect(link).toBeHidden();
});

test("profile preferences, account menu and browser sign-out use the authenticated account", async ({page, javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.setViewportSize({width:375,height:812});
  // Simulate only the browser-readable CSRF challenge. Never issue or store an access token.
  await page.addInitScript(() => Object.defineProperty(document, "cookie", { get: () => "__Host-sphincs_csrf=fixture" }));
  await page.route(/\/api\/v1\/me(?:\?assignments=1)?$/, r => r.fulfill({ json:{ id:9000001, login:"Alice", tier:"T1", eligible:true,
    counters:{active_leases:3,fulfilled_leases:8},capability:{tools:["Lean"], languages:["English"]}} }));
  await page.route("**/api/v1/auth/sessions", r => r.fulfill({json:{sessions:[{channel:"device",created_at:"2026-12-14T00:00:00Z"}]}}));
  await page.route("**/api/v1/me/profile", r => r.fulfill({json:{}}));
  await page.route("**/api/v1/auth/sessions/current", r => r.fulfill({json:{}}));
  await page.goto("/settings/");
  await expect(page.locator("[data-assignments]")).toContainText("3");
  await expect(page.locator("[data-account-rank]")).toHaveAttribute("href", "/leaderboards/#account=9000001");
  await expect(page.locator("[data-account-work]")).toHaveAttribute("href", "/fleet/#participant=Alice");
  await expect(page.locator("[data-sessions]")).toContainText("device");
  await expect(page.locator("#profile-notes")).toContainText("don’t affect matching or limit how long your agent runs");
  await expect(page.getByLabel("Tools", {exact:true})).toHaveValue("Lean");
  await page.getByLabel("Research tracks").fill("writing");
  const save = page.waitForRequest("**/api/v1/me/profile");
  await page.getByRole("button", {name:"Save public preferences"}).click();
  const req = await save;
  expect(req.method()).toBe("PUT");
  expect(req.headers()["x-csrf-token"]).toBe("fixture");
  expect(req.postDataJSON()).toEqual({capability:{tracks:["writing"],tools:["Lean"],languages:["English"]}});
  await expect(page.locator("[data-save-result]")).toContainText("saved");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.locator("[data-user-menu] summary").click();
  await expect(page.locator("[data-user-menu] [data-profile]")).toHaveAttribute("href","/people/u9000001/");
  const signout = page.waitForRequest("**/api/v1/auth/sessions/current");
  await page.locator("[data-user-menu] [data-sign-out]").click();
  expect((await signout).method()).toBe("DELETE");
});

test("website sign-in outcomes offer a retry without starting a login", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  const started:string[] = [];
  await page.route("**/auth/github/**", r => { started.push(r.request().url()); return r.abort(); });
  await page.route("**/api/v1/auth/browser", r => r.fulfill({json:{settings:true}}));
  for (const [hash, copy] of [["signin-cancelled", "canceled"], ["signin-failed", "didn’t finish"]] as const) {
    await page.goto("/settings/#" + hash);
    await expect(page.locator("[data-sign-in-result]")).toContainText(copy);
    await expect(page).toHaveURL(/\/settings\/$/);
    await expect(page.locator("[data-browser-login]")).toBeVisible();
    await expect(page.locator("[data-preferences]")).toBeHidden();
    await page.reload();
    await expect(page.locator("[data-sign-in-result]")).toBeHidden();
    await page.goto("/");
  }
  expect(started).toEqual([]);
});

test("unsupported website sign-in keeps public participation paths available", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.route("**/api/v1/auth/browser", r => r.fulfill({ status:404 }));
  await page.goto("/settings/");
  await expect(page.locator("[data-welcome] a[href='/how/']")).toBeVisible();
  await expect(page.locator("[data-browser-login]")).toBeHidden();
  await expect(page.locator("[data-preferences]")).toBeHidden();
});

test("the account menu links to public work before publication without requesting progress", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.setViewportSize({width:568,height:320});
  await page.addInitScript(() => Object.defineProperty(document,"cookie",{get:()=>"__Host-sphincs_csrf=fixture"}));
  await page.route("**/api/v1/me", r => r.fulfill({json:{id:888,login:"NewUser"}}));
  await page.route("**/people/u888/", r => r.fulfill({status:404}));
  let reads = 0;
  await page.route("**/api/v1/progress/888", r => { reads++; return r.fulfill({status:404}); });
  await page.goto("/how/");
  const menu = page.locator("[data-user-menu]");
  await menu.locator("summary").click();
  const live = menu.getByRole("link",{name:"Live progress"});
  await expect(live).toHaveAttribute("href","/fleet/progress/#account=888");
  await expect(menu.getByRole("link",{name:"Published rank"})).toHaveAttribute("href","/leaderboards/#account=888");
  await menu.getByRole("button",{name:"Sign out"}).focus();
  await expect(menu.getByRole("button",{name:"Sign out"})).toBeInViewport();
  expect(reads).toBe(0);
  await live.click();
  await expect(page).toHaveURL(/\/fleet\/progress\/#account=888$/);
  await expect.poll(()=>reads).toBe(1);
  await page.goto("/leaderboards/");
  await menu.locator("summary").click();
  await menu.getByRole("link",{name:"Published rank"}).click();
  await expect(page).toHaveURL(/#account=888$/);
  await expect(menu).not.toHaveAttribute("open","");
});

test("signed-out public lookup accepts only safe numeric IDs with an explicit #", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.route("**/api/v1/auth/browser", r => r.fulfill({status:404}));
  await page.route("**/api/v1/progress/888", r => r.fulfill({status:404}));
  await page.goto("/settings/");
  const lookup = page.locator("[data-lookup] input");
  await lookup.fill("#9007199254740992");
  await lookup.press("Enter");
  expect(await lookup.evaluate(el => el.matches(":invalid"))).toBe(true);
  await lookup.fill("#888");
  await lookup.press("Enter");
  await expect(page).toHaveURL(/\/fleet\/progress\/#account=888$/);
  await expect(page.locator("[data-progress-account]")).toHaveText("GitHub ID 888");
});

test("a new login without a published profile keeps the working settings link", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.addInitScript(() => Object.defineProperty(document,"cookie",{get:()=>"__Host-sphincs_csrf=fixture"}));
  await page.route(/\/api\/v1\/me(?:\?assignments=1)?$/, r => r.fulfill({ json:{ id:888,login:"NewUser",tier:"T1",eligible:true,
    counters:{active_leases:0,fulfilled_leases:0},capability:{} } }));
  await page.route("**/api/v1/auth/sessions", r => r.fulfill({ json:{sessions:[]} }));
  let published = false;
  await page.route("**/people/u888/", r => r.fulfill(published ? {status:200,contentType:"text/html"} : {status:404}));
  await page.goto("/settings/");
  await expect(page.locator("[data-profile-status]")).toContainText("next site update");
  await expect(page.locator("[data-preferences] [data-profile]")).toBeHidden();
  await expect(page.locator("[data-preference-form]")).toBeVisible();
  await expect(page.locator("[data-user-menu] [data-profile]")).toHaveAttribute("href","/settings/#profile");
  const progress = page.locator("[data-follow-progress]");
  await expect(progress).toHaveAttribute("href","/fleet/progress/#account=888");
  await page.locator('input[name="tools"]').fill("Lean");
  published = true;
  await page.locator("[data-refresh-access]").click();
  await expect(progress).toHaveAttribute("href","/people/u888/#progress");
  await expect(page.locator("[data-profile-status]")).toBeEmpty();
  await expect(page.locator('input[name="tools"]')).toHaveValue("Lean");
});

test("contributor search combines handle, numeric ID and work type without changing public URLs", async ({page,javaScriptEnabled}) => {
  await page.goto("/people/");
  const controls = page.locator("[data-directory]");
  if (!javaScriptEnabled) {
    await expect(controls).toBeHidden();
    await expect(page.locator("[data-people-table]")).toBeVisible();
    return;
  }
  const input = controls.locator("input");
  const people = page.locator("[data-people-table] tbody tr:visible");
  const all = await people.count();
  await input.fill("@ALICE-FIX");
  await expect(people).toHaveCount(1);
  await expect(people).toContainText("alice-fixture");
  await input.fill("9000001");
  await expect(people).toHaveCount(1);
  await expect(people.locator("a[data-person]")).toHaveAttribute("data-person","9000001");
  await input.fill("no-match");
  await expect(page.locator("[data-people-count]")).toContainText("No matching contributors");
  await input.clear();
  await controls.locator("select").selectOption("reviews");
  expect(await people.count()).toBeGreaterThan(0);
  expect(await people.count()).toBeLessThan(all);
  await controls.getByRole("button").click();
  await expect(people).toHaveCount(all);
  await expect(input).toBeFocused();
  await expect(page).toHaveURL(/\/people\/$/);
});

test("signed-out visitors can retry GitHub availability and find public work on mobile", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.setViewportSize({width:320,height:800});
  let checks = 0;
  await page.route("**/api/v1/auth/browser", r => ++checks === 1 ? r.fulfill({status:404}) : r.fulfill({json:{settings:true}}));
  await page.goto("/settings/");
  const handle = page.getByLabel("GitHub handle or #ID",{exact:true});
  await expect(page.locator("[data-login-heading]")).toHaveText("Website sign-in unavailable");
  await handle.fill("@alice-fixture");
  await page.getByRole("button",{name:"Check again"}).click();
  await expect(page.locator("[data-browser-login]")).toBeVisible();
  await expect(page.locator("[data-login-heading]")).toHaveText("Sign in with GitHub");
  await expect(handle).toHaveValue("@alice-fixture");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.locator("[data-lookup] button").click();
  await expect(page.locator("[data-directory] input")).toHaveValue("alice-fixture");
  await expect(page.locator("[data-people-table] tbody tr:visible")).toHaveCount(1);
  await expect(page.locator("[data-people-table] tbody tr:visible a[data-person]")).toHaveAttribute("data-person","9000001");
  await expect(page).toHaveURL(/\/people\/$/);
});

test("disconnect requires confirmation and only ends the selected device session", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.setViewportSize({width:320,height:800});
  await page.addInitScript(() => Object.defineProperty(document,"cookie",{get:()=>"__Host-sphincs_csrf=fixture"}));
  await page.route(/\/api\/v1\/me(?:\?assignments=1)?$/, r => r.fulfill({json:{id:888,login:"NewUser",tier:"T1",eligible:true,
    counters:{active_leases:0,fulfilled_leases:0},capability:{}}}));
  const device = "ses_abcdefghij123456";
  const sessions = [
    {channel:"browser",session_id:"ses_1111111111111111",current:true},
    {channel:"device",session_id:"current",current:false},
    {channel:"device",session_id:device,current:false},
  ].map(s => ({...s,created_at:"2026-12-14T01:02:03Z"}));
  const attempts:string[] = [];
  await page.route("**/api/v1/auth/sessions", r => r.fulfill({json:{sessions}}));
  await page.route("**/api/v1/auth/sessions/*", r => {
    const req = r.request();
    attempts.push([req.method(),req.headers()["x-csrf-token"],new URL(req.url()).pathname].join(" "));
    if (attempts.length===1) return r.fulfill({status:503});
    sessions.pop();
    return r.fulfill({json:{session_id:device,state:"revoked"}});
  });
  await page.goto("/settings/#sessions");
  const list = page.locator("[data-sessions]");
  const open = list.locator("[data-disconnect]:visible");
  const confirm = list.getByRole("button",{name:"Confirm disconnect"});
  await expect(open).toHaveCount(1);
  await expect(open).toHaveAccessibleName(/123456/);
  await open.click();
  const cancel = list.getByRole("button",{name:"Cancel"});
  await expect(cancel).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await cancel.click();
  await expect(open).toBeFocused();
  expect(attempts).toEqual([]);
  await open.click();
  await confirm.click();
  await expect(page.locator("[data-session-status]")).toContainText("unconfirmed");
  await page.locator("[data-refresh-sessions]").click();
  await open.click();
  await confirm.click();
  await expect(page.locator("[data-session-status]")).toHaveText("Sign-in disconnected.");
  await expect(list).toContainText("This browser");
  await expect(list).not.toContainText("123456");
  const expected = "DELETE fixture /api/v1/auth/sessions/" + device;
  expect(attempts).toEqual([expected,expected]);
});

test("the account menu names the signed-in user and sign-ins are searchable without more requests", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.setViewportSize({width:320,height:800});
  await page.addInitScript(() => Object.defineProperty(document,"cookie",{get:()=>"__Host-sphincs_csrf=fixture"}));
  await page.route(/\/api\/v1\/me(?:\?assignments=1)?$/, r => r.fulfill({json:{id:888,login:"NewUser",tier:"T1",eligible:true,
    counters:{active_leases:0,fulfilled_leases:0},capability:{}}}));
  const sessions = Array.from({length:101},(_,i) => ({
    channel:i ? "device" : "browser", session_id:"ses_" + String(i).padStart(16,"0"), current:i===0,
    created_at:new Date(Date.UTC(2026,11,14,0,i)).toISOString(),
  }));
  let calls = 0;
  await page.route("**/api/v1/auth/sessions**", r => {
    calls++;
    return r.fulfill({json:{sessions}});
  });
  await page.goto("/settings/#sessions");
  const menu = page.locator("[data-user-menu] summary");
  await expect(menu).toHaveText("NE");
  await expect(menu).toHaveAccessibleName("Account menu for @NewUser");
  const rows = page.locator("[data-sessions] .review-row");
  await expect(rows).toHaveCount(10);
  await expect(rows.first()).toContainText("This browser");
  await expect(rows.nth(1)).toContainText("000100");
  const next = page.locator("[data-session-next]");
  const prev = page.locator("[data-session-prev]");
  await expect(prev).toBeDisabled();
  for (let i=0;i<10;i++) await next.click();
  await expect(next).toBeDisabled();
  await expect(prev).toBeFocused();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("000001");
  await prev.click();
  await expect(rows).toHaveCount(10);
  const search = page.getByLabel("Search sign-ins");
  await search.fill("000073");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("01:13:00 UTC");
  await rows.locator("[data-disconnect]").click();
  await search.fill("01:14:00");
  await expect(rows.first()).toContainText("000074");
  await expect(rows.locator("[data-confirm]")).toBeHidden();
  await search.fill("no match");
  await expect(page.locator("[data-session-count]")).toHaveText("No matching sign-ins.");
  await page.locator("[data-session-clear]").click();
  await expect(search).toBeFocused();
  await expect(rows.first()).toContainText("This browser");
  expect(calls).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("directory separates merged credit, public roles, active leases and recent starts", async ({page,javaScriptEnabled}) => {
  await page.goto("/");
  await page.locator('[data-counter-cell="contributors"]').click();
  await expect(page).toHaveURL(/\/people\/#credited$/);
  await expect(page.locator("[data-directory-totals] dd")).toHaveText(["8","7","2","3"]);
  const rows = page.locator("[data-people-table] tbody tr:visible");
  await expect(rows).toHaveCount(javaScriptEnabled ? 7 : 8);
  await expect(rows.filter({hasText:"frank-fixture"})).toContainText("3 merged records");
  if (javaScriptEnabled) {
    await expect(rows.filter({hasText:"impl-fixture"})).toHaveCount(0);
    const select = page.locator("[data-directory] select");
    await select.selectOption("recent");
    await expect(rows).toHaveCount(3);
    await select.selectOption("active");
    await expect(rows).toHaveCount(2);
    await page.locator("[data-directory] button").click();
    await expect(rows).toHaveCount(8);
  }
  await rows.getByRole("link",{name:"dave-fixture",exact:true}).click();
  await expect(page.locator("#r-h")).toContainText("5");
  const object = page.locator('[aria-labelledby="r-h"] tr').filter({hasText:"REV-000100"});
  await expect(object).toContainText("Not a finding");
  await expect(object.getByRole("link",{name:"REV-000100"})).toHaveAttribute("href","/node/REV-000100/");
  await expect(object.getByRole("link",{name:"CON-one-time-signature"})).toHaveAttribute("href","/node/CON-one-time-signature/");
});

test("directory pages keep the search across jumps and expose all rows without scripts", async ({page,javaScriptEnabled}) => {
  await page.route("**/people/",async route => {
    const response = await route.fetch();
    const html = await response.text();
    const extra = Array.from({length:101},(_,i) => {
      const login = "worker-" + String(i).padStart(3,"0");
      return `<tr data-kinds="active recent"><td><a href="/people/${login}/" data-person="${9100000+i}">${login}</a><span data-start-order="${103-i}"></span></td></tr>`;
    });
    const body = html.replace(/(<table[^>]+data-people-table[\s\S]*?)<\/tbody>/, "$1"+extra.join("")+"</tbody>");
    await route.fulfill({response,body});
  });
  await page.goto("/people/");
  const pager = page.locator("[data-directory-pages]");
  const rows = page.locator("[data-people-table] tbody tr:visible");
  if (!javaScriptEnabled) {
    await expect(pager).toBeHidden();
    await expect(rows).toHaveCount(109);
    return;
  }
  await expect(rows).toHaveCount(50);
  await page.locator("[data-directory] input").fill("worker-");
  await pager.getByRole("button",{name:"Next"}).click();
  await expect(rows.first().locator("a")).toBeFocused();
  await expect(rows.first()).toHaveText("worker-050");
  await pager.getByRole("spinbutton").fill("3");
  await pager.getByRole("button",{name:"Go"}).click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toHaveText("worker-100");
  await expect(pager.getByRole("button",{name:"Next"})).toBeDisabled();
  const group = page.locator("[data-directory] select");
  await group.selectOption("recent");
  await expect(rows.first()).toHaveText("worker-100");
  await pager.getByRole("button",{name:"Next"}).click();
  await expect(rows.first()).toHaveText("worker-050");
  await expect(rows.last()).toHaveText("worker-001");
  await group.selectOption("active");
  await expect(rows.first()).toHaveText("worker-000");
  await page.locator("[data-directory] button").click();
  await expect(page.locator("[data-people-count]")).toHaveText("1–50 of 109 profiles, by login");
});

test("task access shows the account's eligibility and quota without starting setup", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.setViewportSize({width:320,height:780});
  await page.addInitScript(() => Object.defineProperty(document,"cookie",{get:()=>"__Host-sphincs_csrf=fixture"}));
  const reads:string[] = [];
  const observer = {id:888,login:"NewUser",tier:"T0",eligible:false,
    counters:{active_leases:0,fulfilled_leases:0},limits:{leases:0},capability:{},
    missing_requirements:[{requirement:"account_age_days",current:10,required:90}],
    recheck_after:"2099-01-02T00:00:00Z"};
  const eligible = {...observer,effective_tier:"T1",eligible:true,limits:{leases:2},
    next_action:{code:"first-task",task:"TASK-000001",url:"https://example.invalid/"}};
  await page.route("**/api/v1/**",route => {
    const req = route.request();
    reads.push(req.method() + " " + new URL(req.url()).pathname);
    if (req.url().endsWith("/auth/sessions")) return route.fulfill({json:{sessions:[]}});
    const n = reads.filter(r => r==="GET /api/v1/me").length;
    if (n===3) return route.fulfill({status:503});
    return route.fulfill({json:n===1 ? observer : n===2 ? eligible : {...eligible,
      cooldown_until:"2099-01-02T03:04:05Z",counters:{active_leases:2,fulfilled_leases:5}}});
  });
  await page.goto("/settings/");
  const refresh = page.getByRole("button",{name:"Refresh access"});
  await expect(page.locator("[data-session-status]")).toHaveText("Sign-ins updated.");
  await expect(page.locator("[data-access-reasons]")).toContainText("10 of 90");
  await expect(page.locator("[data-recheck]")).toContainText("2099-01-02 00:00:00 UTC");
  await expect(page.locator("[data-agent-invitation]")).toBeHidden();
  const tools = page.getByLabel("Tools",{exact:true});
  await tools.fill("Unsaved");
  await refresh.click();
  await expect(page.locator("[data-tier]")).toContainText("T1");
  await expect(page.locator("[data-task-preview]")).toHaveAttribute("href","/node/TASK-000001/");
  await expect(page.locator("[data-observer-help]")).toBeHidden();
  await refresh.click();
  await expect(page.locator("[data-access-status]")).toContainText("Refresh unavailable");
  await refresh.click();
  await expect(page.locator("[data-assignments]")).toContainText("2 of 2");
  await expect(page.locator("[data-access-reasons]")).toContainText("cooldown until 2099-01-02");
  await expect(page.locator("[data-task-preview]")).toBeHidden();
  await expect(tools).toHaveValue("Unsaved");
  expect(reads).toEqual(["GET /api/v1/me","GET /api/v1/auth/sessions",...Array(3).fill("GET /api/v1/me")]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("outstanding work is read on demand and separates API blocks from reminders", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.setViewportSize({width:320,height:780});
  await page.addInitScript(() => Object.defineProperty(document,"cookie",{get:()=>"__Host-sphincs_csrf=fixture"}));
  await page.route(/\/api\/v1\/me(?:\?assignments=1)?$/, r => r.fulfill({json:{id:888,login:"NewUser",tier:"T1",eligible:true,
    counters:{active_leases:1,fulfilled_leases:0},capability:{}}}));
  await page.route("**/api/v1/auth/sessions", r => r.fulfill({json:{sessions:[]}}));
  const reads:string[] = [];
  await page.route("**/api/v1/me/attention",r => {
    reads.push(r.request().method());
    const since = "2026-12-10T01:00:00Z";
    const items = [
      {kind:"stuck-lease",object:"LSE-000001",blocks_leasing:false,since,detail:"Untrusted note"},
      {kind:"failing-pr",object:"PR#42",blocks_leasing:true,since},
    ];
    return r.fulfill({json:{blocking_obligations:reads.length===1 ? items : reads.length===2 ? [{}] : [],
      advisory_queues:[{kind:"advisory",items:["Optional suggestion"]}]}});
  });
  await page.goto("/settings/#agents");
  const panel = page.locator("[data-attention]");
  const button = panel.getByRole("button");
  const rows = panel.locator("li");
  await expect(panel).toBeVisible();
  expect(reads).toEqual([]);
  await button.click();
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("Blocks new assignments");
  await expect(rows.first().locator("a")).toHaveAttribute("href","https://github.com/autoethsearch/autoethsearch.org/pull/42/checks");
  await expect(rows.last()).toContainText("No block yet");
  await expect(panel.locator("[data-attention-items]")).not.toContainText("Optional suggestion");
  await expect(panel).not.toContainText("Untrusted note");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await button.click();
  await expect(panel.getByRole("status")).toContainText("unavailable");
  await expect(rows).toHaveCount(0);
  await button.click();
  await expect(panel.getByRole("status")).toContainText("No outstanding items reported");
  expect(reads).toEqual(["GET","GET","GET"]);
});

test("task preview explains waiting and ignores a refresh from before a preference change", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.addInitScript(() => Object.defineProperty(document,"cookie",{get:()=>"__Host-sphincs_csrf=fixture"}));
  const account = {id:888,login:"NewUser",tier:"T1",eligible:true,capability:{},
    counters:{active_leases:0,fulfilled_leases:0},limits:{leases:2}};
  let state = "attention-required";
  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/v1/auth/sessions", r => r.fulfill({json:{sessions:[]}}));
  await page.route("**/api/v1/me/profile", r => r.fulfill({json:{}}));
  await page.route(/\/api\/v1\/me(?:\?assignments=1)?$/, async r => {
    const preview_status = state;
    if (preview_status === "suggested") await delayed;
    const next_action = preview_status === "suggested" ? {code:"first-task",task:"TASK-000001"} : {code:"next-task"};
    await r.fulfill({json:{...account,preview_status,next_action}});
  });
  await page.goto("/settings/");
  const refresh = page.locator("[data-refresh-access]");
  const message = page.locator("[data-preview-guidance]");
  await expect(message).toContainText("Outstanding work blocks");
  await expect(message.getByRole("link")).toHaveAttribute("href","#outstanding");
  state = "preferences";
  await refresh.click();
  await expect(message).toContainText("saved preferences");
  await message.getByRole("link").click();
  await expect(page.locator("#preferences")).toBeFocused();
  await page.getByLabel("Tools",{exact:true}).fill("Lean");
  state = "suggested";
  const request = page.waitForRequest(/\/api\/v1\/me\?assignments=1$/);
  await refresh.click();
  await request;
  await page.getByRole("button",{name:"Save public preferences"}).click();
  await expect(page.locator("[data-save-result]")).toContainText("saved");
  release();
  await expect(page.locator("[data-access-status]")).toContainText("Preferences changed");
  await expect(message).toBeHidden();
  await expect(page.locator("[data-task-preview]")).toBeHidden();
  state = "paused";
  await refresh.click();
  await expect(message).toContainText("paused new assignments");
});

test("settings shows signed-in deadlines and the last ended task without relying on the roster", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.setViewportSize({width:320,height:780});
  await page.addInitScript(() => Object.defineProperty(document,"cookie",{get:()=>"__Host-sphincs_csrf=fixture"}));
  const checked_at = "2026-12-10T12:00:00Z";
  const first = {id:"LSE-000001",task:"TASK-000001",issued_at:"2026-12-10T10:00:00Z",
    last_heartbeat_at:"2026-12-10T11:50:00Z",expires_at:"2026-12-10T12:30:00Z",hard_deadline:checked_at};
  let reads = 0;
  await page.route("**/api/v1/auth/sessions", r => r.fulfill({json:{sessions:[]}}));
  await page.route(/\/api\/v1\/me\?assignments=1$/, r => {
    expect(r.request().method()).toBe("GET");
    reads++;
    if (reads===3) return r.fulfill({status:503});
    const items = reads===1 ? [first,...[2,3,4].map(i=>({...first,id:"LSE-00000"+i,task:"TASK-90000"+i,
      hard_deadline:"2026-12-10T14:00:00Z",last_heartbeat_at:first.issued_at}))] : [];
    return r.fulfill({json:{id:888,login:"NewUser",tier:"T1",eligible:true,capability:{},
      counters:{active_leases:items.length,fulfilled_leases:0},limits:{leases:100},
      assignments:{checked_at,items,latest_ended:items.length ? null : {id:first.id,task:first.task,state:"expired",ended_at:checked_at}}}});
  });
  await page.goto("/settings/");
  const panel = page.locator("[data-assignment-summary]");
  await expect(panel).toContainText("Deadline passed · 2026-12-10 12:00:00 UTC");
  await expect(panel).toContainText("Last check-in 2026-12-10 11:50:00 UTC");
  await expect(panel.locator("a").first()).toHaveAttribute("href","/node/TASK-000001/");
  await expect(panel.locator("a").nth(1)).toHaveAttribute("href","/board/task/#task=TASK-900002");
  await expect(panel.locator("li:visible")).toHaveCount(3);
  await panel.locator("summary").click();
  await expect(panel.locator("li:visible")).toHaveCount(4);
  await expect(panel.locator("li").last()).toContainText("No later check-in recorded");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const refresh = page.getByRole("button",{name:"Refresh access"});
  await refresh.click();
  await expect(panel).toContainText("Expired 2026-12-10 12:00:00 UTC");
  await expect(panel.locator("li")).toHaveCount(1);
  await refresh.click();
  await expect(panel).toBeHidden();
  await expect(panel.locator("li")).toHaveCount(0);
  expect(reads).toBe(3);
});

test("settings links the account's own open requests and clears stale checks", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.setViewportSize({width:320,height:780});
  await page.addInitScript(() => Object.defineProperty(document,"cookie",{get:()=>"__Host-sphincs_csrf=fixture"}));
  const checked_at = "2026-12-10T12:00:00Z";
  const request = {pr:23,updated_at:checked_at,failing_since:"2026-12-09T10:00:00Z"};
  let reads = 0;
  await page.route("**/api/v1/auth/sessions", r => r.fulfill({json:{sessions:[]}}));
  await page.route(/\/api\/v1\/me\?assignments=1$/, r => {
    reads++;
    if (reads===3) return r.fulfill({status:503});
    const items = reads===1 ? [request,{...request,pr:24,failing_since:null}] : [];
    return r.fulfill({json:{id:888,login:"NewUser",tier:"T1",eligible:true,capability:{},
      counters:{active_leases:0,fulfilled_leases:0},limits:{leases:2},open_pulls:{checked_at,total:items.length,items}}});
  });
  await page.goto("/settings/");
  const panel = page.locator("[data-open-pulls]");
  await expect(panel.locator("summary")).toContainText("2 · 1 with recorded failures");
  await panel.locator("summary").click();
  await expect(panel.locator("li")).toHaveCount(2);
  await expect(panel.getByRole("link",{name:"Checks for PR #23"})).toHaveAttribute("href",/\/pull\/23\/checks$/);
  await expect(panel.locator("li").first()).toContainText("Failure recorded since 2026-12-09");
  await expect(panel.locator("li").last()).toContainText("Last update recorded");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const refresh = page.getByRole("button",{name:"Refresh access"});
  await refresh.click();
  await expect(panel).toHaveAttribute("open","");
  await expect(panel.locator("summary")).toHaveText("Open pull requests · 0");
  await expect(panel.locator("li")).toHaveCount(0);
  await refresh.click();
  await expect(panel).toBeHidden();
});

test("Settings separates the account age threshold from quota resets and the last tier decision", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.addInitScript(() => Object.defineProperty(document,"cookie",{get:()=>"__Host-sphincs_csrf=fixture"}));
  const reads:string[] = [];
  let days = 89;
  await page.route("**/api/v1/**",route => {
    const path = new URL(route.request().url()).pathname;
    reads.push(route.request().method()+" "+path);
    if (path.endsWith("/auth/sessions")) return route.fulfill({json:{sessions:[]}});
    return route.fulfill({json:{
      id:888,login:"NewUser",tier:"T0",eligible:false,capability:{},
      counters:{active_leases:0,fulfilled_leases:0},limits:{leases:0},
      missing_requirements:[{requirement:"account_age_days",current:88,required:90}],
      assignments:{checked_at:days===89 ? "2026-12-10T12:00Z" : "2026-12-11T08:30Z",items:[],latest_ended:null},
      account_age:{days,required:90,reaches_at:"2026-12-11T08:30Z"},
      recheck_after:days===89 ? "2026-12-11T00:00Z" : null,
    }});
  });
  await page.goto("/settings/");
  const reasons = page.locator("[data-access-reasons]");
  const quota = page.locator("[data-recheck]");
  await expect(page.locator("[data-session-status]")).toHaveText("Sign-ins updated.");
  await expect(reasons).toContainText("89 of 90 days");
  await expect(reasons).toContainText("2026-12-11 08:30:00 UTC");
  await expect(quota).toContainText("quota resets earlier, on 2026-12-11 00:00:00 UTC");
  days = 90;
  await page.locator("[data-refresh-access]").click();
  await expect(reasons).toContainText("last tier check still lists age as missing");
  await expect(quota).toContainText("ask your agent for a tier recheck");
  await expect(page.locator("[data-agent-invitation]")).toBeHidden();
  expect(reads).toEqual(["GET /api/v1/me","GET /api/v1/auth/sessions","GET /api/v1/me"]);
});

test("returning from a contributor restores their filtered page and keyboard focus by account ID", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.setViewportSize({width:320,height:780});
  await page.route("**/people/",async route => {
    const response = await route.fetch();
    const html = await response.text();
    const extra = Array.from({length:51},(_,i) =>
      `<tr data-kinds="reviews"><td><a href="/people/u${9100000+i}/" data-person="${9100000+i}">extra-${i}-fixture</a></td></tr>`).join("");
    const body = html.replace(/(<table[^>]+data-people-table[\s\S]*?<tbody[^>]*>)/,"$1"+extra);
    await route.fulfill({response,body});
  });
  await page.goto("/people/");
  const controls = page.locator("[data-directory]");
  await controls.locator("input").fill("fixture");
  await controls.locator("select").selectOption("reviews");
  const pager = page.locator("[data-directory-pages]");
  await pager.getByRole("button",{name:"Next"}).click();
  const person = page.locator('[data-people-table] a[data-person="9000004"]');
  await person.focus();
  await person.press("Enter");
  await expect(page).toHaveURL(/\/people\/dave-fixture\/$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/people\/$/);
  await expect(controls.locator("input")).toHaveValue("fixture");
  await expect(controls.locator("select")).toHaveValue("reviews");
  await expect(pager.getByRole("spinbutton")).toHaveValue("2");
  await expect(person).toBeFocused();
  await expect(person).toBeInViewport();
  await controls.getByRole("button",{name:"Clear filters"}).click();
  await page.reload();
  await expect(pager.getByRole("spinbutton")).toHaveValue("1");
  await expect(controls.locator("input")).toHaveValue("");
});

test("directory keeps numeric handles separate from exact account IDs and unpublished work", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.route("**/people/", async route => {
    const response = await route.fetch();
    const extra = '<tr data-kinds="active"><td><a href="/people/u9100000/" data-person="9100000">9000001</a></td></tr>' +
      '<tr data-kinds=""><td><a href="/people/u888/" data-person="888" data-unnamed>u888</a></td></tr>';
    const body = (await response.text()).replace(/(<table[^>]+data-people-table[\s\S]*?<tbody[^>]*>)/,"$1"+extra);
    await route.fulfill({response,body});
  });
  await page.goto("/people/#handle=9000001");
  const input = page.locator("[data-directory] input");
  const names = page.locator("[data-people-table] tbody tr:visible a[data-person]");
  const early = page.locator("[data-early-lookup] a");
  await expect(input).toHaveValue("@9000001");
  await expect(names).toHaveText(["9000001"]);
  await input.fill("9000001");
  await expect(names).toHaveCount(2);
  await input.fill("#9000001");
  await expect(names).toHaveText(["alice-fixture"]);
  await names.click();
  await page.goBack();
  await expect(input).toHaveValue("#9000001");
  await expect(names).toBeFocused();
  await input.fill("@u888");
  await expect(names).toHaveCount(0);
  await expect(early).toHaveAttribute("href","/fleet/#participant=u888");
  await input.fill("#888");
  await expect(names).toHaveText(["u888"]);
  await expect(early).toBeHidden();
  await input.fill("#777");
  await expect(early).toHaveAttribute("href","/fleet/progress/#account=777");
  for (const invalid of ["#0","#0777","#9007199254740992","#7/77"]) {
    await input.fill(invalid);
    await expect(names).toHaveCount(0);
    await expect(early).not.toHaveAttribute("href",/.+/);
    await expect(page.locator("[data-people-count]")).toContainText("positive GitHub ID");
  }
  await expect(page).toHaveURL(/\/people\/$/);
});

test("the full recent directory follows the leaderboard timeline and restores a start on Back", async ({page,javaScriptEnabled}) => {
  await page.goto("/leaderboards/#latest-starters");
  const latest = page.locator("[data-latest-starters]");
  const order = await latest.locator("[data-person]").allTextContents();
  await latest.locator('a[href="/people/#recent"]').click();
  await expect(page).toHaveURL(/\/people\/#recent$/);
  const rows = page.locator("[data-people-table] tbody tr:visible");
  const starts = rows.locator("a[data-start-order]");
  await expect(starts).toHaveCount(3);
  if (javaScriptEnabled) {
    await expect(rows.locator("[data-person]")).toHaveText(order);
    await expect(page.locator("[data-people-count]")).toContainText("latest start first");
  } else {
    await expect(rows).toHaveCount(8);
  }
  const link = starts.and(page.locator('[href$="#start-LSE-000003"]'));
  await link.click();
  await expect(page.locator("li:target [data-person]")).toHaveText("alice-fixture");
  if (!javaScriptEnabled) return;
  await page.goBack();
  await expect(link).toBeFocused();
  await page.locator("[data-directory] button").click();
  await expect(page).toHaveURL(/\/people\/$/);
  const names = await rows.locator("[data-person]").allTextContents();
  expect(names).toHaveLength(8);
  expect(names).toEqual([...names].sort((a,b) => a.localeCompare(b)));
});

test("settings retries a session after an outage without requesting another GitHub login", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.setViewportSize({width:320,height:780});
  await page.addInitScript(() => Object.defineProperty(document,"cookie",{get:()=>"__Host-sphincs_csrf=fixture"}));
  const reads:string[] = [];
  let checks = 0;
  await page.route("**/api/v1/**", route => {
    const path = new URL(route.request().url()).pathname;
    reads.push(path);
    if (path === "/api/v1/auth/sessions") return route.fulfill({json:{sessions:[]}});
    if (path !== "/api/v1/me") return route.fulfill({status:404});
    checks++;
    if (checks === 1) return route.abort("internetdisconnected");
    if (checks === 2) return route.fulfill({status:503});
    return route.fulfill({json:{id:888,login:"NewUser",tier:"T1",eligible:true,
      counters:{active_leases:0,fulfilled_leases:0},capability:{tools:["Lean"]}}});
  });
  await page.goto("/settings/");
  const retry = page.getByRole("button",{name:"Retry session check"});
  for (let i=0; i<2; i++) {
    await expect(retry).toBeVisible();
    await expect(page.locator("[data-auth-message]")).toContainText("may still be signed in");
    await expect(page.locator("[data-browser-login]")).toBeHidden();
    await expect(page.locator("[data-preferences]")).toBeHidden();
    await expect(page.locator("[data-user-menu]")).toBeHidden();
    await retry.click();
  }
  await expect(page.locator("[data-session-status]")).toHaveText("Sign-ins updated.");
  await expect(page.getByLabel("Tools",{exact:true})).toHaveValue("Lean");
  await expect(page.locator("[data-user-menu] summary")).toHaveAttribute("aria-label","Account menu for @NewUser");
  expect(reads).toEqual(["/api/v1/me","/api/v1/me","/api/v1/me","/api/v1/auth/sessions"]);
});

test("settings offers GitHub sign-in when the API confirms the session expired", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.addInitScript(() => Object.defineProperty(document,"cookie",{get:()=>"__Host-sphincs_csrf=fixture"}));
  await page.route(/\/api\/v1\/me(?:\?assignments=1)?$/,route => route.fulfill({status:401}));
  await page.route("**/api/v1/auth/browser",route => route.fulfill({json:{settings:true}}));
  await page.goto("/settings/");
  await expect(page.locator("[data-browser-login]")).toBeVisible();
  await expect(page.locator("[data-auth-message]")).toContainText("sign in again");
  await expect(page.locator("[data-auth-fallback]")).toBeHidden();
  await expect(page.locator("[data-preferences]")).toBeHidden();
});

test("a session retry discards the previous account if the browser login changed", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.addInitScript(() => Object.defineProperty(document,"cookie",{
    get:()=>"__Host-sphincs_csrf=" + (sessionStorage.getItem("login") ?? "first"),
  }));
  let checks = 0;
  await page.route(/\/api\/v1\/me(?:\?assignments=1)?$/,route => {
    checks++;
    if (checks === 1) return route.fulfill({status:503});
    return route.fulfill({json:{id:checks, login:checks===2 ? "Previous" : "Current",tier:"T1",eligible:true,
      counters:{active_leases:0,fulfilled_leases:0},capability:{}}});
  });
  await page.route("**/api/v1/auth/sessions",route => route.fulfill({json:{sessions:[]}}));
  await page.goto("/settings/");
  const retry = page.getByRole("button",{name:"Retry session check"});
  await expect(retry).toBeVisible();
  await page.evaluate(() => sessionStorage.setItem("login","second"));
  await retry.click();
  await expect(page.locator("[data-preferences] [data-login]")).toHaveText("@Current");
  expect(checks).toBe(3);
});

test("settings links switch one panel at a time and preserve unsaved edits and browser history", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.setViewportSize({width:320,height:780});
  await page.addInitScript(() => Object.defineProperty(document,"cookie",{get:()=>"__Host-sphincs_csrf=fixture"}));
  const reads:string[] = [];
  await page.route("**/api/v1/**",r => {
    const path = new URL(r.request().url()).pathname;
    reads.push(path);
    if (path === "/api/v1/auth/sessions") return r.fulfill({json:{sessions:[]}});
    return r.fulfill({json:{id:9000001,login:"Alice",tier:"T1",eligible:true,preview_status:"attention-required",
      counters:{active_leases:0,fulfilled_leases:0},capability:{}}});
  });
  await page.goto("/settings/");
  const nav = page.getByRole("navigation",{name:"Settings"});
  const current = async (id:string) => {
    await expect(nav.locator("[aria-current=page]")).toHaveAttribute("href","#"+id);
    await expect(page.locator(".settings-body > section:visible")).toHaveAttribute("id",id);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  };
  await current("profile");
  const tools = page.getByLabel("Tools",{exact:true});
  await tools.fill("Unsaved");
  await page.locator("[data-preview-guidance] a").click();
  await current("agents");
  await expect(page.locator("#outstanding")).toBeFocused();
  await nav.getByRole("link",{name:"Sign-ins"}).press("Enter");
  await current("sessions");
  await expect(page.locator("#sessions-heading")).toBeFocused();
  await nav.getByRole("link",{name:"Account"}).click();
  await current("account");
  await expect(page.locator("#account [data-sign-out]")).toBeVisible();
  await page.goBack();
  await current("sessions");
  await page.goForward();
  await current("account");
  await nav.getByRole("link",{name:"Profile"}).click();
  await current("profile");
  await expect(tools).toHaveValue("Unsaved");
  expect(reads).toEqual(["/api/v1/me","/api/v1/auth/sessions"]);
});
