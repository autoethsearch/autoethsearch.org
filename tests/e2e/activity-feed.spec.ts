import { test, expect } from "@playwright/test";

test("the activity overview links people to assignments and keeps the full log", async ({page}, testInfo) => {
  await page.goto("/activity/");
  const starts = page.locator(".ac-starts li");
  await expect(starts.first().locator("a[data-person]")).toBeVisible();
  await expect(starts.first().locator("time")).toBeVisible();
  await expect(page.locator(".ac-published a[href='/news/']")).toBeVisible();
  await expect(page.getByRole("link",{name:/Jump to the event log/})).toHaveAttribute("href","#events");
  const input = page.getByLabel("Search these events", {exact:true});
  if (testInfo.project.name === "chromium-nojs") {
    await expect(input).toBeHidden();
    await expect(page.locator("[data-trace-lease]:visible")).toHaveCount(0);
    await expect(page.locator("tr[data-activity]").first()).toBeVisible();
    return;
  }
  const trace = starts.locator("button:visible").first();
  const id = await trace.getAttribute("data-trace-lease");
  await trace.click();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue(id!);
  const rows = page.locator("tr[data-activity]:visible");
  expect(await rows.count()).toBeGreaterThan(0);
  expect(await rows.evaluateAll(els => els.map(e=>e.getAttribute("data-activity")))).toContain(id);
  await page.getByRole("button",{name:"Clear",exact:true}).click();
  await expect(rows).toHaveCount(await page.locator("tr[data-activity]").count());
});

test("mobile log search combines terms and clears an empty search on filtered pages", async ({page}, testInfo) => {
  test.skip(testInfo.project.name === "chromium-nojs");
  await page.setViewportSize({width:390,height:844});
  await page.goto("/activity/findings/");
  await expect(page.locator(".ac-digest")).toHaveCount(0);
  const input = page.getByLabel("Search these events", {exact:true});
  await input.fill(" fnd-000090   CAROL-fixture ");
  await expect(page.locator("tr[data-activity]:visible")).toHaveCount(1);
  await expect(page.locator("tr[data-activity]:visible")).toHaveAttribute("data-activity","FND-000090");
  await input.fill("no-results-<script>");
  await expect(page.locator("[data-log-search] output")).toContainText("No matching events");
  await expect(page.locator(".ac-scroll")).toBeHidden();
  await page.getByRole("button",{name:"Clear",exact:true}).click();
  await expect(input).toHaveValue("");
  await expect(page.locator(".ac-scroll")).toBeVisible();
  await page.goto("/activity/other/");
  await expect(page.locator("[data-log-search]")).toHaveCount(0);
});
