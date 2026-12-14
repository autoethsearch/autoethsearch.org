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
  await page.route("**/api/v1/me", r => r.fulfill({ json:{ login:"Alice", tier:"T1", eligible:true,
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
  await expect(page.locator("[data-user-menu] [data-profile]")).toHaveAttribute("href","/people/Alice/");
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
