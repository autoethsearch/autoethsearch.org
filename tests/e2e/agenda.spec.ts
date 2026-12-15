import { expect, test } from "@playwright/test";

test("agenda links current research to its task and assessment on mobile", async ({ page }) => {
  await page.setViewportSize({width: 375,height: 800});
  await page.goto("/agenda/");
  await expect(page.getByRole("heading", {name:"Research agenda"})).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  const article = page.locator("article:visible").first();
  if (!await article.count()) {
    await expect(page.getByText(/no published audit topics/)).toBeVisible();
    await expect(page.getByText("Agenda JSON")).toHaveAttribute("href", "/agenda/index.json");
    return;
  }
  const id = await article.getAttribute("id");
  await article.locator("summary").click();
  await expect(article.locator('a[href^="/node/TASK-"]')).toHaveAttribute("href", "/node/"+id+"/");
  await article.getByText("View assessment →").click();
  await expect(page.locator("li:target")).toHaveAttribute("id",id!);
});

test("stage counts filter the agenda and direct links reveal other topics", async ({page, javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.goto("/agenda/");
  const cards = page.locator("article[data-stage]");
  const count = await cards.count();
  if (!count) {
    await expect(page.locator("[data-stages]")).toHaveCount(0);
    return;
  }
  for (const button of await page.locator("[data-step]:enabled").all()) {
    if (await button.getAttribute("aria-pressed") !== "true") await button.click();
    const stage = await button.getAttribute("data-step");
    const total = Number(await button.locator("b").innerText());
    await expect(page.locator("article:visible")).toHaveCount(total);
    await expect(page.locator(`article[data-stage="${stage}"]:visible`)).toHaveCount(total);
    await page.locator("[data-all-topics]").click();
    await expect(page.locator("article:visible")).toHaveCount(count);
  }
  const id = await cards.first().getAttribute("id");
  await page.goto("/agenda/#" + id);
  await expect(page.locator("article:target")).toBeVisible();
});
