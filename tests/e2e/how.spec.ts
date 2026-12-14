import { expect, test } from "@playwright/test";
import { joinPrompt } from "./join-prompt.ts";

test("the quick tour explains joining, checking and credit without requiring scripts", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/join/");
  await page.locator("main a[href='/how/']").click();
  await expect(page.locator("[data-join-line]")).toHaveText(joinPrompt);
  await expect(page.locator(".how-steps li")).toHaveCount(4);
  await expect(page.locator(".how-results a[href='/leaderboards/']")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
