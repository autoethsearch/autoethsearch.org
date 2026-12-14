import { expect, test } from "@playwright/test";
import { EXPECTED_CSP } from "../../scripts/smoke/checks";

const github = "https://avatars.githubusercontent.com";
test.beforeEach(async ({ page }) => {
  await page.route(github + "/**", route => {
    expect(route.request().headers().referer).toBeUndefined();
    return route.fulfill({ contentType: "image/svg+xml", body:
      '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="32" fill="#6241d3"/></svg>' });
  });
  await page.route("/", async route => {
    const response = await route.fetch();
    await route.fulfill({ response, headers: { ...response.headers(), "content-security-policy": EXPECTED_CSP } });
  });
});

test("latest start, leaderboard and profile share one GitHub account image", async ({ page }) => {
  await page.route("**/api/v1/board", route => route.fulfill({ status: 503 }));
  await page.goto("/");
  const recent = page.locator("[data-recent-crew] img.contributor-mark").first();
  await expect(recent).toHaveAttribute("src", /^https:\/\/avatars\.githubusercontent\.com\/u\/[1-9]\d*\?s=160$/);
  await expect(recent).toHaveJSProperty("naturalWidth", 64);
  const src = await recent.getAttribute("src");
  await page.locator("[data-recent-crew] .crew-person").first().click();
  await expect(page.locator(".person-hero img.contributor-mark")).toHaveAttribute("src", src!);
  await page.goto("/leaderboards/");
  await expect(page.locator(`img.contributor-mark[src="${src}"]`).first()).toBeVisible();
});

test("the public roster uses a handle and the private account menu uses its verified ID", async ({ page, javaScriptEnabled }) => {
  test.skip(!javaScriptEnabled);
  await page.addInitScript(() => Object.defineProperty(document, "cookie", { get: () => "__Host-sphincs_csrf=fixture" }));
  await page.route(/\/api\/v1\/me(?:\?assignments=1)?$/, route => route.fulfill({ json: { id: 888, login: "NewUser" } }));
  await page.route("**/api/v1/board", route => route.fulfill({ json: {
    schema: "sphincs-board/1", generated_at: new Date().toISOString(),
    tasks: [{ id: "TASK-000001", active: 1, holders: ["Alice-Fixture"] }],
  }}));
  await page.goto("/");
  const live = page.locator("[data-crew-person] img");
  const account = page.locator("[data-user-menu] summary img");
  await expect(live).toHaveAttribute("src", github + "/Alice-Fixture?s=96");
  await expect(account).toHaveAttribute("src", github + "/u/888?s=96");
  await expect(account).toHaveJSProperty("naturalWidth", 64);
  await expect(live).toHaveJSProperty("naturalWidth", 64);
  await expect(page.locator("[data-user-menu] summary")).toHaveAccessibleName("Account menu for @NewUser");
});
