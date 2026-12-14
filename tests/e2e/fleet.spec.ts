import { test, expect } from "@playwright/test";

test("fleet retains public evidence links and refreshes counts from the board", async ({ page, javaScriptEnabled }) => {
  await page.setViewportSize({width:375,height:812});
  await page.route("**/api/v1/board", r => r.fulfill({ json: { schema:"sphincs-board/1", generated_at:new Date().toISOString(),
    tasks:[1,2].map(n => ({id:"TASK-00000"+n,active:1,holders:["Alice"]})) } }));
  await page.goto("/fleet/");
  await expect(page.locator(".fleet-map li")).toHaveCount(15);
  await expect(page.locator(".fleet-panel a[href='/board/queue/']").filter({hasText:"Full queue and checks"})).toBeVisible();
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

test("map offers every question without requiring a pointer or a script", async ({page,javaScriptEnabled}) => {
  await page.goto("/fleet/#map");
  const map = page.locator("[data-atlas]");
  await expect(map.locator("a[href='/assessment/']")).toBeVisible();
  await expect(page.locator(".fleet-map li")).toHaveCount(15);
  if (!javaScriptEnabled) {
    await expect(map.locator(".atlas-frame")).toBeHidden();
    return;
  }
  await expect(map.locator("[data-topic]")).toHaveCount(15);
  const picker = map.getByRole("combobox",{name:"Question or source"});
  await picker.selectOption({index:0});
  await expect(map.locator("[data-detail]:visible a").first()).toHaveAttribute("href","/assessment/#TASK-000101");
  await map.locator('[data-node="8"]').click();
  await expect(picker).toHaveValue(/^Q9/);
  const search = map.getByRole("searchbox");
  await search.fill("missing file xyz");
  await expect(map.getByText(/^No matches/)).toBeVisible();
  await search.fill("unforgeability");
  await expect(picker).toHaveValue(/^Q2/);
  await search.clear();
  const graph = map.locator(".atlas-space > svg[viewBox]");
  const start = await graph.getAttribute("viewBox");
  await map.getByRole("button",{name:"EVM",exact:true}).click();
  await expect(map.locator("[data-scale]")).toHaveText("240%");
  const zoomed = await graph.getAttribute("viewBox");
  await map.locator(".atlas-space").press("ArrowRight");
  await expect(graph).not.toHaveAttribute("viewBox",zoomed!);
  await page.keyboard.press("Escape");
  await expect(graph).toHaveAttribute("viewBox",start!);
  await map.getByRole("button",{name:"Zoom in"}).click();
  await expect(graph).not.toHaveAttribute("viewBox",start!);
  await map.getByRole("button",{name:"Reset map"}).click();
  await expect(graph).toHaveAttribute("viewBox",start!);
});
