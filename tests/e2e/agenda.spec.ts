import { expect, test } from "@playwright/test";

test("agenda links current research to its task and assessment on mobile", async ({ page }) => {
  await page.setViewportSize({width: 375,height: 800});
  await page.goto("/agenda/");
  await expect(page.getByRole("heading", {name:"Research agenda"})).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  const article = page.locator("article").first();
  if (!await article.count()) {
    await expect(page.getByText(/no published audit topics/)).toBeVisible();
    await expect(page.getByText("Agenda JSON")).toHaveAttribute("href", "/agenda/index.json");
    return;
  }
  const id = await article.getAttribute("id");
  await article.locator("summary").click();
  await expect(article.getByText("Read the task →")).toHaveAttribute("href", "/node/"+id+"/");
  await article.getByText("View assessment →").click();
  await expect(page.locator("li:target")).toHaveAttribute("id",id!);
});
