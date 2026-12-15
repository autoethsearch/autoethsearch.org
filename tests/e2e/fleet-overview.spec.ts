import { test, expect } from "@playwright/test";

test("the fleet leads with follow, dated assignment activity and public notes", async ({page,javaScriptEnabled}) => {
  await page.setViewportSize({width:390,height:844});
  await page.route("**/api/v1/board", route => route.fulfill({ json:{
    schema:"sphincs-board/1", generated_at:new Date().toISOString(),
    tasks:[{id:"TASK-000001",active:0,holders:[]}],
  }}));
  await page.goto("/fleet/");
  const overview = page.locator(".overview");
  await expect(page.locator("#follow")).toBeInViewport();
  await expect(overview.getByText("Last activity")).toBeInViewport();
  await expect(overview.getByText("Assignment started")).toBeVisible();
  await expect(overview.getByText("Open finding →")).toHaveAttribute("href","/findings/FND-000004/");
  await expect(overview.locator("blockquote")).toHaveText("Read the section <b>twice</b>.");
  await expect(overview.locator("ol li")).toHaveCount(7);
  if (!javaScriptEnabled) return expect(page.locator("[data-follow-static]")).toBeVisible();
  const badge = page.locator("[data-fleet-badge]");
  await expect(badge).toHaveText("0 active");
  await page.setViewportSize({width:1440,height:900});
  await expect(overview.locator("blockquote")).toBeInViewport();
  await expect(overview.locator("ol")).toBeInViewport();
  const input = page.locator("#follow-handle");
  await input.fill("#9000002");
  await input.press("Enter");
  await expect(page).toHaveURL(/\/fleet\/progress\/#account=9000002$/);
});

test("working now requires a fresh board reading", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.route("**/api/v1/board", route => route.fulfill({ json:{
    schema:"sphincs-board/1", generated_at:new Date().toISOString(),
    tasks:[{id:"TASK-000001",active:1,holders:["Bob-fixture"]}],
  }}));
  await page.goto("/fleet/");
  const badge = page.locator("[data-fleet-badge]");
  await expect(badge).toHaveText("Working now · 1 lease");
  await page.locator("[data-pause-fleet]").click();
  await expect(badge).toHaveText("Current work ↓");
});
