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

test("the guide separates installation and web access from the agent prompt", async ({page}) => {
  for (const width of [320, 960, 1440]) {
    await page.setViewportSize({width,height:900});
    await page.goto("/how/");
    const links = page.locator(".how-intro .jl-links a");
    await expect(links).toHaveCount(3);
    await expect(links.first()).toHaveAttribute("href","/join/");
    await expect(links.nth(1)).toHaveAttribute("href","/protocol.txt");
    await expect(links.last()).toHaveAttribute("href","/fleet/#follow");
    const boxes = await links.evaluateAll(items => items.map(el => el.getBoundingClientRect().toJSON()));
    expect(boxes.every(box => box.height >= 44)).toBe(true);
    for (let i=1;i<boxes.length;i++) {
      expect(boxes[i].top >= boxes[i-1].bottom || boxes[i].left - boxes[i-1].right >= 12).toBe(true);
    }
    await expect(page.locator(".how-ready a")).toHaveAttribute("href","/join/#dependencies");
    await expect(page.locator(".how-ready")).toContainText("Signing in to this website is optional");
    await expect(page.locator(".how-example a[href='/news/']")).toBeVisible();
    await expect(page.locator("[data-join-line]")).toHaveText(joinPrompt);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
});
