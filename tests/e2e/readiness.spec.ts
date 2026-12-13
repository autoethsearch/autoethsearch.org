import { test, expect } from "@playwright/test";

test("draft checks never send credentials or accept an injected tool name", async ({ page, javaScriptEnabled }) => {
  test.skip(!javaScriptEnabled);
  const names: string[] = [];
  await page.route("**/api/v1/mcp", async route => {
    const req = route.request();
    expect(req.headers().authorization).toBeUndefined();
    expect(req.headers().cookie).toBeUndefined();
    const {id, params} = req.postDataJSON();
    names.push(params.name);
    const data = id === 1 ? { current_baseline: "R1", prior_findings: {items:[{id:"FND-000001"}]} } :
      id === 2 ? {duplicate: true, nearest: []} : {ok: false, issues:[{rule:"draft",level:"error",message:"<b>plain text</b>"}]};
    await route.fulfill({ json: {id, jsonrpc:"2.0",result:{content:[{type:"text",text:JSON.stringify(data)}]}} });
  });
  await page.goto("/join/preflight/");
  await page.locator("#subject").fill("TASK-000109");
  await page.locator("#title").fill("Review example");
  await page.locator("#record").fill("findings/FND-000001/finding.md");
  await page.locator("#draft").fill("Synthetic draft");
  expect(names).toHaveLength(0);
  await page.getByText("Run checks", { exact:true }).click();
  await expect(page.locator("[data-details]")).toContainText("<b>plain text</b>");
  expect(names.sort()).toEqual(["context_pack","duplicate_check","validate_draft"]);
  await page.getByText("Clear draft").click();
  await expect(page.locator("#draft")).toHaveValue("");
  await expect(page.locator("[data-details]")).toBeEmpty();
});

test("stale publication and live service status are separate", async ({page, javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.clock.install({time: new Date("2026-12-10T12:20:00Z")});
  await page.route("**/api/v1/status", r => r.fulfill({status:503}));
  await page.goto("/status/");
  await expect(page.locator("[data-age]")).toContainText("Stale publication");
  await expect(page.locator("[data-current]")).toHaveText("Live check unavailable");
});
