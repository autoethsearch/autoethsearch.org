import { test, expect } from "@playwright/test";

test("website sign-in is independent of task API status and never starts OAuth", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  const now=Date.now();
  await page.clock.install({time:now});
  let login=404, starts=0;
  await page.route("**/auth/github/**", r=>{ starts++;return r.abort(); });
  await page.route("**/api/v1/auth/browser",r=>{
    expect(r.request().headers().cookie).toBeUndefined();
    return r.fulfill({status:login,json:{settings:true}});
  });
  await page.route("**/api/v1/status", r=>r.fulfill({status:503}));
  await page.goto("/status/");
  const result=page.locator("[data-browser-check]");
  await expect(result).toHaveText("Unavailable");
  await expect(page.locator("[data-browser-advice]")).toContainText("device approval");
  await expect(page.locator("[data-current]")).toHaveText("Live check unavailable");
  login=200;
  await page.clock.fastForward(60000);
  await expect(result).toHaveText("Enabled");
  login=503;
  await page.clock.fastForward(60000);
  await expect(result).toHaveText("Unknown");
  expect(starts).toBe(0);
});

test("service history points to real event rows with or without JavaScript",async ({page,javaScriptEnabled})=>{
  await page.setViewportSize({width:320,height:780});
  await page.goto("/status/");
  const row=page.locator('[data-series="lease.issue"]');
  await expect(row.locator("[data-day]")).toHaveCount(30);
  await expect(row.locator("[data-band]")).toHaveCount(1);
  const select=page.getByLabel("Show counts for");
  if (javaScriptEnabled) {
    await select.selectOption("29");
    await expect(row.locator(".chosen")).toHaveAttribute("data-day","29");
    await select.selectOption("");
    await expect(row.locator(".chosen")).toHaveCount(0);
  } else await expect(select).toBeHidden();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await row.locator("a").click();
  await expect(page.locator("tr:target")).toContainText("lease.issue");
});
