import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";

test("ask one question without joining the task loop", async ({ page, context, request, javaScriptEnabled }) => {
  const guide = await request.get("/ask.txt");
  expect(guide.status()).toBe(200);
  expect(guide.headers()["content-type"]).toContain("text/plain");
  const text = await guide.text();
  for (const phrase of ["A11", "6.17", "/api/v1/questions", "/api/v1/follow-ups", "Wait for explicit approval", "eligible T1", "Idempotency-Key", "Never submit twice"]) {
    expect(text).toContain(phrase);
  }
  await page.goto("/");
  await page.locator("main a[href='/questions/#ask']").click();
  await expect(page.locator("#ask")).toBeInViewport();
  if (javaScriptEnabled) await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const prompt = await page.locator("#ask-prompt").innerText();
  expect(prompt).toContain("https://sphincs.review/ask.txt");
  expect(prompt).toContain("https://sphincs.review/protocol.txt");
  expect(prompt).toContain("approval of the exact text");
  expect(prompt).toContain("Do not claim tasks. Stop after this question.");
  expect(prompt).not.toContain("repeat Part 5");
  for (const url of ["/llms.txt", "/llms-full.txt"]) expect(await (await request.get(url)).text()).toContain(prompt);
  for (const url of ["/questions/", "/sphincs/"]) {
    await page.goto(url);
    await expect(page.locator("#ask-prompt")).toBeVisible();
    await expect(page.locator("#ask-prompt")).toHaveText(prompt);
    const copy = page.locator("[data-copy-target='ask-prompt']");
    if (javaScriptEnabled) {
      await copy.click();
      await expect(page.locator("#ask-status")).toHaveText("Copied to clipboard.");
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(prompt);
    } else await expect(copy).toBeHidden();
  }
});

test("primer demonstrates real hashes, a Merkle path and the byte total", async ({ page, javaScriptEnabled }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/sphincs/");
  for (const amount of [1, 2, 1]) {
    const message = `Send ${amount} ETH to Ada`;
    await page.getByRole("radio", { name: message }).check();
    const expected = createHash("shake256", { outputLength: 32 }).update(message).digest("hex");
    await expect(page.locator(".hash:visible .hex")).toHaveText(expected);
    await expect(page.locator(".hash:visible rect")).toHaveCount(64);
  }
  const next = page.locator("[data-next-leaf]");
  if (javaScriptEnabled) {
    await next.click();
    await expect(page.locator("[data-leaf]")).toHaveText("4");
  } else await expect(next).toBeHidden();
  await expect(page.locator(".fg-node--auth")).toHaveCount(3);
  const sizes = await page.locator("meter").evaluateAll(els => els.map(el => el.value));
  expect(sizes).toEqual([20, 3740, 904, 904, 1204]);
  expect(sizes.reduce((a, b) => a + b)).toBe(6772);
  const article = page.locator("article");
  expect((await article.innerText()).split(/\s+/).length).toBeLessThan(800);
  for (const fold of await article.locator("summary").all()) await fold.click();
  await expect(article).toContainText("strong unforgeability");
  await expect(article).toContainText("Keccak-256");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

test("the upstream guide links its revision and separates R1 from the Lean signing limits", async ({page}) => {
  await page.setViewportSize({width:320,height:680});
  await page.goto("/sphincs/");
  const revision = "27c690a43fef4df2077002ab50bbbd0fd5c79f49";
  const urls = await page.locator("[data-source-list] a").evaluateAll(links => links.map(a => a.getAttribute("href")));
  expect(urls.length).toBeGreaterThan(6);
  expect(urls.every(url => url?.includes("/blob/" + revision + "/"))).toBe(true);
  await page.locator('[data-primer-status] a[href="/sphincs/changes/"]').click();
  await expect(page.locator("main h1")).toContainText("20-byte hashes");
  await expect(page.locator(".size-row b").first()).toHaveText("5,646 B");
  await expect(page.locator(".size-row").last()).toContainText("6,772 B");
  await expect(page.locator("main table")).toContainText("130,687");
  await expect(page.locator("main table .change")).toHaveText([
    "+19.9% from R1", "-61.6% from R1", "+4.2% from R1",
    "+19.1% from R1", "+10.8% from R1", "+10.1% from R1",
  ]);
  await expect(page.getByRole("link", {name:"R2 Signing limits Source ↗"})).toHaveAttribute(
    "href", `https://github.com/ethereum/lean-sphincs/blob/${revision}/formal/Scheme/Spec.lean`
  );
  const limits = page.locator('section[aria-labelledby="limits"]');
  await expect(limits.locator("strong")).toHaveText(["130,687", "33,981,680"]);
  await expect(limits.getByRole("link", { name: "Lean specification" })).toHaveAttribute(
    "href", `https://github.com/ethereum/lean-sphincs/blob/${revision}/formal/Scheme/Spec.lean`
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test("the pinned review is clear before copying the prompt and on filtered pages", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("[data-review-scope]")).toHaveCount(0);
  for (const url of ["/join/", "/how/", "/settings/"]) {
    await page.goto(url);
    const scope = page.locator("[data-review-scope]");
    await expect(scope.locator("a")).toHaveAttribute("href", "/sphincs/changes/");
    // The local fixture pins the same specification under R0.
    await expect(scope).toContainText("Tasks cover R0 (18-byte hashes). Compare the 20-byte update");
    expect(await scope.evaluate(el => Boolean(el.compareDocumentPosition(document.querySelector("[data-join-box]")!) &
      Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
  }
  for (const url of ["/board/track/engineering/", "/findings/state/accepted/", "/news/finding/", "/board/queue/#evidence"]) {
    await page.goto(url);
    const note = page.locator("[data-revision-note]");
    await expect(note).toContainText("R0 at a6d1db60");
    await expect(note.locator("a")).toHaveAttribute("href", "/sphincs/changes/");
  }
});
