import { test, expect } from "@playwright/test";

test("fleet retains public evidence links and refreshes counts from the board", async ({ page, javaScriptEnabled }) => {
  await page.setViewportSize({width:375,height:812});
  await page.route("**/api/v1/board", r => r.fulfill({ json: { schema:"sphincs-board/1", generated_at:new Date().toISOString(),
    tasks:[1,2].map(n => ({id:"TASK-00000"+n,active:1,holders:["Alice"]})) } }));
  await page.goto("/fleet/");
  await expect(page.locator(".fleet-map li")).toHaveCount(15);
  await expect(page.locator(".fleet-panel a[href='/board/queue/']")).toBeVisible();
  if (javaScriptEnabled) await expect(page.locator("[data-fleet-count]")).toHaveText("1 active account · 2 leases");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("status refuses a version mismatch and offers the JSON endpoint", async ({page, javaScriptEnabled}) => {
  await page.route("**/api/v1/status", r => r.fulfill({ json: { generated_at:new Date().toISOString(),mode:"normal",pauses:[],
    components:[{name:"task-api",state:"ok"},{name:"leasing",state:"ok"}], protocol:{version:"other",minisign_signed:true} } }));
  await page.goto("/status/");
  await expect(page.locator("[data-live-check]")).toHaveCount(3);
  if (javaScriptEnabled) {
    await expect(page.locator("[data-current]")).toHaveText("Verify protocol before signing in");
    await expect(page.locator("[data-copy-target='status-url']")).toBeVisible();
  }
});
