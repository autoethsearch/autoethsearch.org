import { test, expect } from "@playwright/test";

test("the author map limits shared records to their authors and keeps live status separate", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  // R0 has no mapped records. Seed the real template before enhancement.
  await page.route("**/js/evidence-map.js", route => route.fulfill({ contentType:"application/javascript",body:"" }));
  await page.route("**/api/v1/board", route => route.fulfill({status:503}));
  const map = page.locator("[data-atlas]");
  const load = async (query:string) => {
    await page.goto("/fleet/?" + query + "#map");
    await map.locator("template[data-map-authors]").evaluate((template:HTMLTemplateElement) => {
      const people = template.content.querySelector("select")!;
      const entries = Array.from({length:100},(_,i) => ({
        id:"test-" + i, title:"Sample <b>title</b>", href:"/node/test-" + i + "/",
        nodes:[i%15], date:"2026-12-01",
      }));
      template.dataset.publications = JSON.stringify(entries);
      entries.forEach((_,i) => {
        const option = new Option("example-" + i, "u" + i);
        option.dataset.profile = "/people/example-" + i + "/";
        option.dataset.link = "/fleet/?author=u" + i + "#map";
        option.dataset.indices = i === 99 ? "99,0" : String(i);
        people.add(option);
      });
    });
    await page.addScriptTag({url:"/js/evidence-map.js?fixture=authors"});
  };
  await page.setViewportSize({width:320,height:780});
  await load("author=u99&record=test-0");
  const people = map.locator("#map-author");
  const rows = map.locator("[data-publication]");
  await expect(people).toHaveValue("u99");
  await expect(rows).toHaveValue("test-0");
  await expect(rows.locator("option").last()).toContainText("<b>title</b>");
  await expect(map.locator(".authored")).toHaveAttribute("data-topic","TASK-000101");
  await expect(map.locator(".working")).toHaveCount(0);
  await expect(map.locator("[data-author-share]")).toHaveAttribute("href",/\/fleet\/\?author=u99&record=test-0#map$/);
  await rows.selectOption("");
  await expect(map.locator(".authored")).toHaveCount(2);
  await map.locator("[data-author-jump]").selectOption("9");
  await expect(map.locator(".selected.authored")).toHaveAttribute("data-topic","TASK-000110");
  await expect(map.locator("[data-scale]")).toHaveText("240%");
  await expect(map.locator(".atlas-space")).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await people.selectOption("u6");
  await expect(map.locator(".authored")).toHaveAttribute("data-topic","TASK-000107");
  await expect(map.locator("[data-profile-link]")).toHaveAttribute("href","/people/example-6/");
  await map.locator("[data-author-clear]").click();
  await expect(people).toBeFocused();
  await expect(map.locator(".authored")).toHaveCount(0);
  await load("author=u6&record=test-0");
  await expect(rows).toHaveValue("");
  await expect(map.locator("[data-author-message]")).toContainText("isn’t mapped");
  await expect(map.locator(".authored")).toHaveAttribute("data-topic","TASK-000107");
  await load("author=unknown&record=test-0");
  await expect(rows).toBeHidden();
  await expect(map.locator("[data-author-message]")).toContainText("unavailable");
  await expect(map.locator(".authored")).toHaveCount(0);
  await expect(map.locator(".selected")).toHaveAttribute("data-topic","TASK-000109");
});
