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
  expect(sizes).toEqual([18, 3168, 742, 742, 976]);
  expect(sizes.reduce((a, b) => a + b)).toBe(5646);
  const article = page.locator("article");
  expect((await article.innerText()).split(/\s+/).length).toBeLessThan(800);
  for (const fold of await article.locator("summary").all()) await fold.click();
  await expect(article).toContainText("strong unforgeability");
  await expect(article).toContainText("Keccak-256");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});
