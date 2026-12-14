import { test, expect } from "@playwright/test";
import { joinPrompt } from "./join-prompt.ts";

test("both invitations preview on hover or focus, copy only on click and dismiss with Escape", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", {value: {
    writeText: async (text:string) => { document.body.dataset.clip = text; },
  }}));
  await page.goto("/");
  const prompt = page.locator("#effort-prompt");
  const top = page.locator("[data-effort-trigger]");
  const main = page.locator("[data-join-box] button[data-copy-target]");
  await expect(prompt).toBeHidden();
  await top.hover();
  await expect(prompt).toContainText("Click to copy this line");
  await expect(prompt).toBeVisible();
  expect(await page.locator("body").getAttribute("data-clip")).toBeNull();
  expect((await prompt.boundingBox())!.y).toBeGreaterThan((await top.boundingBox())!.y);
  await top.click();
  await expect(page.locator("body")).toHaveAttribute("data-clip",joinPrompt);
  await expect(prompt).toContainText("Copied to your clipboard");
  await expect(top).toHaveAttribute("data-copied","");
  await page.keyboard.press("Escape");
  await expect(prompt).toBeHidden();
  await page.mouse.move(0,0);
  await page.keyboard.press("Tab");
  await main.focus();
  await expect(main).toHaveAttribute("aria-expanded","true");
  await expect(prompt).toBeVisible();
  expect((await prompt.boundingBox())!.y).toBeLessThan((await main.boundingBox())!.y);
  await main.press("Enter");
  await expect(prompt).toContainText("Copied to your clipboard");
  // The preview can cover the heading. Click the artwork outside it.
  await page.locator(".sphinx-art").click();
  await expect(prompt).toBeHidden();
});

test("only confirmed first tasks say Just joined and live notes render as unverified plain text", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  const started = Date.now();
  await page.clock.install({ time: started });
  let calls = 0;
  await page.route("**/api/v1/board", route => route.fulfill({ json:{
    schema:"sphincs-board/1", generated_at:new Date(started+calls*60000).toISOString(), field_notes:true,
    active_accounts:2, tasks:[{id:"TASK-000001",active:2,holders:["Bob","Alice"]}],
    first_starts:[{login:"Alice",at:new Date(started-120000).toISOString()}],
  }}));
  await page.route("**/api/v1/field-notes",route => {
    const at = new Date(started+calls++*60000).toISOString();
    return route.fulfill({json:{schema:"sphincs-field-notes/1",generated_at:at,notes:[
      {type:"progress",login:"Alice",task:"TASK-000001",at,text:"<img src=x> check " + calls},
      {type:"secret",login:"Bob",task:"TASK-000001",at,text:"ignored"},
    ]}});
  });
  await page.goto("/");
  await expect(page.locator("[data-crew-label]")).toHaveText("Just joined");
  await expect(page.locator("[data-crew-list] strong")).toHaveText(["@Alice"]);
  await expect(page.locator("[data-home-now]")).toHaveText("2 working on it now");
  const panel = page.locator("[data-agent-feed]");
  await expect(panel).toContainText("Unverified task notes");
  await expect(panel.locator("blockquote")).toHaveText(["<img src=x> check 1"]);
  await expect(panel.locator("blockquote img")).toHaveCount(0);
  await expect(panel).toHaveAttribute("data-live","");
  await page.clock.fastForward(60000);
  await expect(panel.locator("blockquote")).toHaveText(["<img src=x> check 2"]);
  await page.locator("[data-pause-fleet]").click();
  await expect(panel).not.toHaveAttribute("data-live","");
  await expect(panel.locator("[data-note-check]")).toHaveText("Updates paused");
});

test("the participant strip advances only when visible and respects manual pause and reduced motion", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.setViewportSize({width:390,height:844});
  const now = Date.now();
  await page.clock.install({time:now});
  const holders = Array.from({length:8},(_,i) => "Reviewer" + i);
  await page.route("**/api/v1/board", route => route.fulfill({ json:{
    schema:"sphincs-board/1", generated_at:new Date(now).toISOString(),
    active_accounts:holders.length, tasks:[{id:"TASK-000001",active:holders.length,holders}],
  }}));
  await page.goto("/");
  const strip = page.locator("[data-crew]");
  const position = () => strip.evaluate(el => el.scrollLeft);
  const pause = page.getByRole("button",{name:"Pause scrolling"});
  await expect(pause).toBeVisible();
  await strip.hover();
  await page.clock.fastForward(5100);
  expect(await position()).toBe(0);
  await page.mouse.move(0,0);
  await page.clock.fastForward(5100);
  await expect.poll(position).toBeGreaterThan(0);
  await pause.click();
  const resume = page.getByRole("button",{name:"Resume scrolling"});
  await expect(resume).toBeVisible();
  await page.clock.fastForward(1500);
  const stopped = await position();
  await page.clock.fastForward(5100);
  expect(await position()).toBe(stopped);
  await resume.click();
  await page.emulateMedia({reducedMotion:"reduce"});
  await expect(page.locator("[data-crew-toggle]")).toBeHidden();
  await page.clock.fastForward(5100);
  expect(await position()).toBe(stopped);
  await expect(strip.locator("[data-crew-list] a")).toHaveCount(holders.length);
});
