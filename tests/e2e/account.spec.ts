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
  await page.route("**/api/v1/me", r => r.fulfill({ json:{ id:9000001, login:"Alice", tier:"T1", eligible:true,
    counters:{active_leases:3,fulfilled_leases:8},capability:{tools:["Lean"], languages:["English"]}} }));
  await page.route("**/api/v1/auth/sessions", r => r.fulfill({json:{sessions:[{channel:"device",created_at:"2026-12-14T00:00:00Z"}]}}));
  await page.route("**/api/v1/me/profile", r => r.fulfill({json:{}}));
  await page.route("**/api/v1/auth/sessions/current", r => r.fulfill({json:{}}));
  await page.goto("/settings/");
  await expect(page.locator("[data-assignments]")).toContainText("3");
  await expect(page.locator("[data-sessions]")).toContainText("device");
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

test("a new login without a published profile keeps the working settings link", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.addInitScript(() => Object.defineProperty(document,"cookie",{get:()=>"__Host-sphincs_csrf=fixture"}));
  await page.route("**/api/v1/me", r => r.fulfill({ json:{ id:888,login:"NewUser",tier:"T1",eligible:true,
    counters:{active_leases:0,fulfilled_leases:0},capability:{} } }));
  await page.route("**/api/v1/auth/sessions", r => r.fulfill({ json:{sessions:[]} }));
  await page.route("**/people/u888/", r => r.fulfill({status:404}));
  await page.goto("/settings/");
  await expect(page.locator("[data-profile-status]")).toContainText("next site update");
  await expect(page.locator("[data-preferences] [data-profile]")).toBeHidden();
  await expect(page.locator("[data-preference-form]")).toBeVisible();
  await expect(page.locator("[data-user-menu] [data-profile]")).toHaveAttribute("href","/settings/#profile");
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
  await expect(people.locator("a")).toHaveAttribute("data-person","9000001");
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
  const handle = page.getByLabel("GitHub handle",{exact:true});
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
  await expect(page.locator("[data-people-table] tbody tr:visible a")).toHaveAttribute("data-person","9000001");
  await expect(page).toHaveURL(/\/people\/$/);
});

test("disconnect requires confirmation and only ends the selected device session", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.setViewportSize({width:320,height:800});
  await page.addInitScript(() => Object.defineProperty(document,"cookie",{get:()=>"__Host-sphincs_csrf=fixture"}));
  await page.route("**/api/v1/me", r => r.fulfill({json:{id:888,login:"NewUser",tier:"T1",eligible:true,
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
  await page.goto("/settings/");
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

test("the account menu names its visible initials and sign-ins are searchable without more requests", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.setViewportSize({width:320,height:800});
  await page.addInitScript(() => Object.defineProperty(document,"cookie",{get:()=>"__Host-sphincs_csrf=fixture"}));
  await page.route("**/api/v1/me", r => r.fulfill({json:{id:888,login:"NewUser",tier:"T1",eligible:true,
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
  await page.goto("/settings/");
  const menu = page.locator("[data-user-menu] summary");
  await expect(menu).toHaveText("NE");
  await expect(menu).toHaveAccessibleName("NE · Account menu for @NewUser");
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
