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

test("unsupported website sign-in keeps public participation paths available", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.route("**/api/v1/auth/browser", r => r.fulfill({ status:404 }));
  await page.goto("/settings/");
  await expect(page.locator("[data-auth-fallback] a[href='/how/']")).toBeVisible();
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
