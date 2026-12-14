import { test, expect } from "@playwright/test";

test("expanded map retains the selection and names only public assignments on fresh boards", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  const now = Date.now();
  await page.clock.install({time:now});
  let call = 0;
  await page.route("**/api/v1/board", r => {
    const active = call++ === 0;
    return r.fulfill({ json:{schema:"sphincs-board/1", generated_at:new Date(now + (call-1)*60_000).toISOString(),
      tasks:[{id:"unsolicited-finding",active:0,holders:[]},
        {id:"TASK-000109",active:active ? 2 : 0,holders:active ? ["Example"] : []}]} });
  });
  await page.goto("/fleet/#map");
  const map = page.locator("[data-atlas]");
  const info = map.locator("[data-detail]:visible [data-current-task]");
  await expect(info).toContainText("2 active assignments · @Example");
  await expect(map.locator(".working")).toHaveCount(1);
  await map.getByRole("button",{name:"EVM",exact:true}).click();
  await expect(map.locator(".atlas-tag").first()).toBeHidden();
  const expand = map.locator("[data-expand]");
  if (await page.evaluate(() => document.fullscreenEnabled)) {
    await expand.click();
    await expect(expand).toHaveText("Exit");
    await expand.click();
    await expect(expand).toHaveText("Expand");
  }
  await expect(map.locator("[data-scale]")).toHaveText("240%");
  await page.clock.fastForward(61000);
  await expect(map.locator(".working")).toHaveCount(0);
  await expect(info).toBeHidden();
  await expect(map.locator("[data-detail]:visible h3")).toContainText("Equivalence");
});
