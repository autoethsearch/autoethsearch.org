import { createHash } from "node:crypto";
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
  await expect(people.locator("option")).toHaveCount(52);
  const filter = map.getByLabel("Find a contributor");
  await filter.fill("@EXAMPLE-9");
  const range = map.locator('[data-map-choices="contributors"] [role=status]');
  await expect(range).toHaveText("1–11 of 11");
  await filter.fill("no matches");
  await expect(range).toContainText("No matches · Selection retained");
  await expect(people).toHaveValue("u99");
  await filter.clear();
  await map.getByRole("button",{name:"Next contributors"}).click();
  await expect(range).toHaveText("51–100 of 100");
  await map.getByRole("button",{name:"Previous contributors"}).click();
  await expect(rows).toHaveValue("test-0");
  await expect(rows.locator("option").last()).toContainText("<b>title</b>");
  await expect(map.locator(".authored")).toHaveAttribute("data-topic","TASK-000101");
  await expect(map.locator(".working")).toHaveCount(0);
  await expect(map.locator("[data-author-share]")).toHaveAttribute("href",/\/fleet\/\?author=u99&record=test-0#map$/);
  await rows.selectOption("");
  await expect(map.locator(".authored")).toHaveCount(2);
  const only = map.locator("[data-show-author]");
  const graph = map.locator(".atlas-space");
  const position = map.locator("[data-result-position]");
  await map.getByRole("button",{name:"Fit and browse highlights"}).click();
  await expect(only).toBeChecked();
  await expect(graph).toBeFocused();
  await expect(position).toHaveText("1 of 2 · Highlights");
  await graph.press("Shift+ArrowLeft");
  await expect(position).toHaveText("2 of 2 · Highlights");
  await expect(map.locator(".selected.authored")).toHaveAttribute("data-topic","TASK-000110");
  const share = map.locator("[data-author-share]");
  await expect(share).toHaveAttribute("href",/author=u99&highlight=TASK-000110#map$/);
  await map.locator("[data-result-next]").click();
  await expect(share).toHaveAttribute("href",/author=u99&highlight=TASK-000101#map$/);
  await expect(position).toHaveText("1 of 2 · Highlights");
  const search = map.getByLabel("Search questions and files");
  await search.fill("TASK-000103");
  await expect(map.getByText(/No matching highlights/)).toBeVisible();
  await expect(share).toHaveAttribute("href",/author=u99#map$/);
  await search.fill("TASK-000101");
  await expect(position).toHaveText("1 of 1 · Highlights");
  await map.locator("[data-author-jump]").selectOption("9");
  await expect(only).toBeChecked();
  await expect(position).toHaveText("2 of 2 · Highlights");
  await expect(map.locator(".selected.authored")).toHaveAttribute("data-topic","TASK-000110");
  await expect(map.locator("[data-scale]")).toHaveText("240%");
  await expect(map.locator(".atlas-space")).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await filter.fill("#6");
  await filter.press("Enter");
  await expect(people).toBeFocused();
  await expect(people).toHaveValue("u6");
  await expect(map.locator(".authored")).toHaveAttribute("data-topic","TASK-000107");
  await expect(map.locator("[data-profile-link]")).toHaveAttribute("href","/people/example-6/");
  await expect(position).toHaveText("1 of 1 · Highlights");
  await map.locator("[data-author-clear]").click();
  await expect(only).toBeHidden();
  await expect(only).not.toBeChecked();
  await expect(position).not.toContainText("Highlights");
  await expect(people).toBeFocused();
  await expect(map.locator(".authored")).toHaveCount(0);
  await expect(share).not.toHaveAttribute("href",/.+/);
  await load("author=u99&highlight=TASK-000110");
  await expect(only).toBeChecked();
  await expect(position).toHaveText("2 of 2 · Highlights");
  await expect(map.locator(".selected.authored")).toHaveAttribute("data-topic","TASK-000110");
  await expect(map.locator("[data-scale]")).toHaveText("240%");
  await load("author=u99&record=test-0&highlight=TASK-000110");
  await expect(map.locator("[data-author-message]")).toContainText("no longer highlighted");
  await expect(map.locator(".selected.authored")).toHaveAttribute("data-topic","TASK-000101");
  await expect(share).toHaveAttribute("href",/author=u99&record=test-0#map$/);
  await load("author=u6&record=test-0&highlight=TASK-000101");
  await expect(rows).toHaveValue("");
  await expect(map.locator("[data-author-message]")).toContainText("isn’t mapped");
  await expect(map.locator(".authored")).toHaveAttribute("data-topic","TASK-000107");
  await load("author=unknown&record=test-0");
  await expect(rows).toBeHidden();
  await expect(map.locator("[data-author-message]")).toContainText("unavailable");
  await expect(map.locator(".authored")).toHaveCount(0);
  await expect(map.locator(".selected")).toHaveAttribute("data-topic","TASK-000109");
});

test("large maps defer the shared index and recover after a mismatched download", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  const records = Array.from({length:101},(_,i) => ({
    id:"COV-LSE-"+i, title:"Example "+i, href:"/node/COV-LSE-"+i+"/",
    nodes:[i%15], date:"2026-12-01", authors:[["Example","/people/example/"]], label:"Coverage note",
  }));
  const body = JSON.stringify({records,contributors:[{
    key:"u123",name:"Example",profile:"/people/example/",link:"/fleet/?author=u123#map",
    indices:records.map((_,i) => i),
  }]});
  const path = "/fleet/publications/"+createHash("sha256").update(body).digest("hex")+".json";
  let reads = 0;
  await page.route("**/js/evidence-map.js", route => route.fulfill({ contentType:"application/javascript",body:"" }));
  await page.route("**"+path,route => route.fulfill({contentType:"application/json",body:++reads === 1 ? "{}" : body}));
  await page.route("**/api/v1/board", route => route.fulfill({status:503}));
  const map = page.locator("[data-atlas]");
  const load = async (query:string) => {
    await page.goto("/fleet/"+query+"#map");
    await map.locator("template[data-map-authors]").evaluate((template:HTMLTemplateElement,url) => {
      template.dataset.indexUrl = url;
      template.insertAdjacentHTML("beforebegin",'<div data-index-prompt hidden><button data-load-index>Load</button><span data-index-status></span></div>');
    },path);
    await page.addScriptTag({url:"/js/evidence-map.js?fixture=large"});
  };
  await load("");
  const button = map.locator("[data-load-index]");
  await expect(button).toBeVisible();
  expect(reads).toBe(0);
  await button.click();
  await expect(button).toContainText("Retry");
  await expect(map.locator("#map-author")).toHaveCount(0);
  await button.click();
  const person = map.locator("#map-author");
  await expect(person).toBeFocused();
  await person.selectOption("u123");
  await expect(map.locator(".authored")).toHaveCount(15);
  const filter = map.getByLabel("Find a record");
  await filter.fill("COV-LSE-100");
  await filter.press("Enter");
  await expect(map.locator("[data-publication]")).toHaveValue("COV-LSE-100");
  await expect(map.locator(".authored")).toHaveAttribute("data-topic","TASK-000111");
  await expect(map.locator("[data-author-share]")).toHaveAttribute("href",/author=u123&record=COV-LSE-100#map$/);
  expect(reads).toBe(2);
  await load("?author=u123&record=COV-LSE-100&highlight=TASK-000111");
  await expect(map.locator("[data-show-author]")).toBeChecked();
  await expect(map.locator("[data-author-share]")).toHaveAttribute("href",/author=u123&record=COV-LSE-100&highlight=TASK-000111#map$/);
  await expect(map.locator("[data-publication] option")).toHaveCount(52);
  await expect(map.locator("[data-publication]")).toHaveValue("COV-LSE-100");
  await expect(map.locator(".authored")).toHaveAttribute("data-topic","TASK-000111");

  // Give the visitor time to explore the graph before the index arrives.
  let deliver!: () => void;
  const delayed = new Promise<void>(resolve => { deliver = resolve; });
  await page.route("**"+path,async route => {
    await delayed;
    await route.fulfill({contentType:"application/json",body});
  });
  await load("?author=u123&record=COV-LSE-99&highlight=TASK-000110");
  const graph = map.locator(".atlas-space");
  try {
    await expect(button).toHaveAttribute("aria-disabled","true");
    await map.locator("#map-picker").selectOption({index:2});
    await graph.press("=");
    await expect(map.locator("[data-scale]")).toHaveText("140%");
  } finally {
    deliver();
  }
  await expect(map.locator(".authored")).toHaveAttribute("data-topic","TASK-000110");
  await expect(map.locator(".selected")).toHaveAttribute("data-topic","TASK-000103");
  await expect(map.locator("[data-scale]")).toHaveText("140%");
  await expect(map.locator("[data-show-author]")).not.toBeChecked();
});
