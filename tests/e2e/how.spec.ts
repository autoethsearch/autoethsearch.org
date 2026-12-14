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

test("the guide explains permissions before copying and keeps setup help available by keyboard", async ({page,javaScriptEnabled}) => {
  await page.setViewportSize({width:375,height:812});
  await page.goto("/how/");
  const permission = page.locator(".how-consent");
  await expect(permission).toContainText("You pay for your agent");
  await expect(permission).toContainText("public under your GitHub name");
  expect(await permission.evaluate(el => Boolean(el.compareDocumentPosition(document.querySelector("[data-join-box]")!) &
    Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
  await expect(page.locator(".how-intro a[href='/desk/']")).toBeVisible();
  await expect(page.locator(".how-steps h3")).toHaveText(["Give permission","Connect GitHub","Review one task","Follow the outcome"]);
  await expect(page.locator(".how-evidence")).toContainText("Automatic review can accept a finding without participant votes");
  const help = page.locator(".how-help");
  await help.locator("summary").press("Enter");
  await expect(help.locator("a[href='/status/']")).toBeVisible();
  await expect(help).toContainText("Keep passwords and tokens out of chat");
  const button = page.locator('button[data-copy-target="join-line"]');
  if (javaScriptEnabled) {
    await page.evaluate(() => Object.defineProperty(navigator, "clipboard", {value:{
      writeText: async (value:string) => {document.body.dataset.copiedLine = value;}
    }}));
    await button.press("Enter");
    await expect(button).toHaveAttribute("data-copy-state","copied");
    await expect(page.locator("body")).toHaveAttribute("data-copied-line",joinPrompt);
  } else {
    await expect(button).toBeHidden();
    await expect(page.locator("[data-join-line]")).toBeVisible();
  }
});
