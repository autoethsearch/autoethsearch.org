import { expect, test } from "@playwright/test";

test("the operations dashboard shows snapshot scope and works on narrow screens", async ({page}) => {
  await page.setViewportSize({width:320,height:760});
  await page.goto("/status/");
  await page.locator("main a[href='/operations/']").first().click();
  await expect(page.getByRole("heading",{level:1})).toHaveText("Review operations");
  await expect(page.getByRole("region",{name:"Last seven days"})).toContainText("0 of 3 assignments");
  await expect(page.getByRole("region",{name:"Independent review · R0"})).toContainText("Follow-up questions");
  await expect(page.locator("main a[href='/board/queue/']").first()).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});
