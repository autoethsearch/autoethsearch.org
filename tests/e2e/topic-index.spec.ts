import { expect, test } from "@playwright/test";

test("the topic index links each audit question, extension and verifier check to its evidence", async ({page}) => {
  await page.goto("/assessment/");
  const cells = page.locator("[data-topic-index] [data-preview]");
  await expect(cells).toHaveCount(15);
  for (let i=0; i<15; i++) {
    const id = "TASK-000" + (101+i);
    const cell = cells.nth(i);
    const topic = page.locator("#" + id);
    await expect(cell).toHaveAttribute("href","#" + id);
    expect(await cell.getAttribute("data-stage")).toBe(await topic.getAttribute("data-stage"));
    await expect(topic.locator("a[href*='focus=']")).toHaveAttribute("href","/fleet/?focus=" + id + "#map");
  }
  await cells.nth(8).click();
  await expect(page).toHaveURL(/#TASK-000109$/);
  await expect(page.locator("#TASK-000109 h3")).toBeInViewport();
  await page.getByRole("link",{name:"All topics"}).first().click();
  await expect(page.locator("#topics")).toBeInViewport();
});

test("keyboard and mouse previews follow each topic without changing the URL", async ({page, javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.goto("/assessment/");
  const index = page.locator("[data-topic-index]");
  const cells = index.locator("[data-preview]");
  const jump = index.locator("[data-jump]");
  await cells.last().hover();
  await expect(jump).toHaveAttribute("href","#TASK-000115");
  await expect(index.locator(".spotlight")).toContainText("Responsibilities of the calling application");
  await cells.first().focus();
  await page.keyboard.press("Tab");
  await expect(index.locator("[data-current]")).toHaveCount(1);
  await expect(jump).toHaveAttribute("href","#TASK-000102");
  await expect(page).toHaveURL(/\/assessment\/$/);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#TASK-000102$/);
});

test("topic jumps fit small screens and a shared link opens the right preview", async ({page,javaScriptEnabled}) => {
  await page.setViewportSize({width:320,height:800});
  await page.goto("/assessment/#TASK-000110");
  if (javaScriptEnabled) await expect(page.locator("[data-jump]")).toHaveAttribute("href","#TASK-000110");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.locator("#topics [data-preview][href='#TASK-000113']").click();
  await expect(page.locator("#TASK-000113 h3")).toBeInViewport();
});

test("map review progress reaches each topic and follows map selection", async ({page,javaScriptEnabled}) => {
  await page.goto("/fleet/#map");
  const map = page.locator("[data-atlas]");
  const links = map.getByRole("navigation",{name:"Published review progress"}).getByRole("link");
  await expect(links).toHaveCount(15);
  for (let i=0;i<15;i++) await expect(links.nth(i)).toHaveAttribute("href","/assessment/#TASK-000"+(101+i));
  await links.last().focus();
  await page.keyboard.press("Enter");
  if (!javaScriptEnabled) {
    await expect(page).toHaveURL(/assessment\/#TASK-000115$/);
    return;
  }
  await expect(map.locator(".atlas-space")).toBeFocused();
  await expect(map.locator("[data-scale]")).toHaveText("240%");
  await expect(links.last()).toHaveAttribute("aria-current","true");
  await expect(map.locator("[data-detail]:visible [data-assessment]")).toHaveAttribute("href","/assessment/#TASK-000115");
  await map.locator("#map-picker").selectOption({index:0});
  await expect(links.first()).toHaveAttribute("aria-current","true");
  await expect(links.last()).not.toHaveAttribute("aria-current","true");
  await map.locator(".atlas-reader input[type=search]").fill("no matching topic xyz");
  await expect(map.locator("[data-review-topic][aria-current]")).toHaveCount(0);
});
