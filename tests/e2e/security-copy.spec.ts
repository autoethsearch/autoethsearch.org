import { overclaim } from "../security-copy.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";

// Record text, as the pages mark it: contributor Markdown, untrusted envelopes, verbatim values, record titles in
// lists and tables, the page title of a record page, and the protocol text shown on /join/.
const RECORD_TEXT = ".prose-ugc, [data-untrusted], .verbatim, .row-title, .col-title, [data-protocol-text], title, meta[property='og:title'], meta[name='twitter:title']";

// The route list of site.spec.ts, read from the file so a route added there is covered here too.
const ROUTES = [...(readFileSync(resolve(process.cwd(), "tests/e2e/site.spec.ts"), "utf8").match(/const ROUTES = \[([\s\S]*?)\];/)?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]!);
const PAGES = [...ROUTES, "/no-such-page/"];
// Plain-text and feed outputs the site writes itself (the protocol copies are verbatim and are not listed).
const TEXT_OUTPUTS = ["/llms.txt", "/llms-full.txt", "/activity.xml"];

test("the route list of site.spec.ts is found", () => {
  expect(ROUTES.length).toBeGreaterThan(35);
});

for (const route of PAGES) {
  test(`no unsupported security assurances: ${route}`, async ({ page }) => {
    const res = await page.goto(route);
    expect(res?.status()).toBe(route === "/no-such-page/" ? 404 : 200);
    // The whole document as served (head, attributes and text), without the record text.
    const own = await page.evaluate((recordText) => {
      const copy = document.documentElement.cloneNode(true) as HTMLElement;
      copy.querySelectorAll(recordText).forEach((e) => e.remove());
      return copy.outerHTML;
    }, RECORD_TEXT);
    expect(own.length).toBeGreaterThan(500);
    expect(own, route).not.toMatch(overclaim);
  });
}

for (const file of TEXT_OUTPUTS) {
  test(`no unsupported security assurances: ${file}`, async ({ request }) => {
    const res = await request.get(file);
    expect(res.status()).toBe(200);
    const text = await res.text();
    expect(text.length).toBeGreaterThan(200);
    expect(text, file).not.toMatch(overclaim);
  });
}

test("the upstream guide distinguishes the four classical bounds from open questions", async ({ page }) => {
  await page.goto("/");
  await page.locator('a[href="/sphincs/#security-model"]').click();
  const model = page.locator("#security-model");
  await expect(model).toContainText("no bound for a quantum attacker");
  await expect(model).toContainText("Keccak-f[1600]");
  await expect(model.getByRole("radio").nth(1)).toBeChecked();
  const result = model.locator("[aria-live=polite]");
  // Direct multi-user theorems in b8baf1bf formal/Statements/Security.lean.
  for (const [i, users, std, auto] of [
    [0,"1,024",154,155], [1,"1,048,576",148,151], [2,"1,073,741,824",144,147], [3,"1,099,511,627,776",140,144],
  ] as const) {
    await model.getByRole("radio", { name: "Up to " + users + " users" }).check();
    await expect(result.locator("strong:visible")).toHaveText("Up to " + users + " users");
    await expect(result.locator("b:visible")).toHaveText([std+" bits", auto+" bits"]);
    await expect(model.locator("svg.values").nth(i).locator("text")).toHaveText([String(std),String(auto)]);
  }
  await page.keyboard.press("ArrowLeft");
  await expect(result.locator("b:visible")).toHaveText(["144 bits","147 bits"]);
  for (const id of ["TASK-000110","TASK-000111","TASK-000104"]) {
    await expect(model.locator('a[href="/assessment/#'+id+'"]')).toHaveCount(1);
  }
  await model.getByRole("link", {name:"Quantum adversaries →"}).click();
  await expect(page.locator("#TASK-000111 h3")).toContainText("Quantum adversaries");
});
