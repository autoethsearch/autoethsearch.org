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

test("map links reopen the selected question and reject unknown keys", async ({page,javaScriptEnabled}) => {
  await page.goto("/assessment/");
  const link = page.locator("#TASK-000102 a[href*='focus=']");
  await expect(link).toHaveAttribute("href","/fleet/?focus=TASK-000102#map");
  await link.click();
  await expect(page.locator("#map")).toBeVisible();
  if (!javaScriptEnabled) return;
  const map = page.locator("[data-atlas]");
  await expect(map.locator(".selected")).toHaveAttribute("data-topic","TASK-000102");
  await expect(map.locator("[data-scale]")).toHaveText("240%");
  await map.getByRole("searchbox").fill("TASK-000109");
  await expect(map.locator("[data-detail]:visible [data-focus]")).toHaveAttribute("href","/fleet/?focus=TASK-000109#map");
  await page.goto("/fleet/?focus=missing#map");
  await expect(map.locator("[data-scale]")).toHaveText("100%");
  await expect(map.locator(".selected")).toHaveAttribute("data-topic","TASK-000109");
});

test("a connection needs both endpoints and a real edge, and Back restores the keyboard view", async ({ page, javaScriptEnabled }) => {
  test.skip(!javaScriptEnabled);
  // The R0 fixture has no R1 source files. Add one synthetic pin to the rendered
  // question list before the map script runs, with a connection to Q9 only.
  await page.route("**/js/evidence-map.js", route => route.fulfill({ contentType:"application/javascript",body:"" }));
  const load = async (id:string) => {
    await page.goto("/fleet/?focus=" + id + "&file=formal%2FExample.lean#map");
    await page.locator("[data-atlas]").evaluate(map => {
      const topics = map.querySelectorAll("[data-detail]");
      const file = topics.length;
      map.querySelector("svg")!.insertAdjacentHTML("beforeend", `
        <path id="line-8-0" data-from="8" data-to="0" d="M0 61 L38 146"/>
        <path class="atlas-hit" data-hit="line-8-0" d="M0 61 L38 146"/>
        <g data-node="${file}" transform="translate(38 146)"><circle r="5"/></g>`);
      map.querySelector("optgroup:last-child")!.append(new Option("formal/Example.lean"));
      topics[8]!.insertAdjacentHTML("beforeend", `
        <div class="atlas-relation"><button data-go="${file}">File</button><button data-trace>Trace</button></div>`);
      map.querySelector("[aria-live]")!.insertAdjacentHTML("beforeend", `
        <div data-detail hidden><a data-focus="formal/Example.lean"></a><a data-source href="/baseline/">File</a></div>
        <template data-matches="line-8-0"><ol><li><a href="/news/">Sample credit</a></li></ol></template>`);
    });
    await page.addScriptTag({url:"/js/evidence-map.js?fixture=one-link"});
  };
  const map = page.locator("[data-atlas]");
  const panel = map.locator("[data-connection]");
  await load("TASK-000101");
  await expect(panel).toBeHidden();
  await expect(map.locator(".selected")).toHaveAttribute("data-topic","TASK-000101");
  await load("TASK-000109");
  await expect(panel).toBeVisible();
  await expect(panel.locator("[data-connection-url]")).toHaveAttribute("href","/fleet/?focus=TASK-000109&file=formal%2FExample.lean#map");
  await expect(panel.locator("[data-connection-records] a")).toHaveText("Sample credit");
  await panel.locator("[data-return]").click();
  const view = await map.locator("svg").getAttribute("viewBox");
  const trace = map.locator("[data-trace]");
  await page.evaluate(() => document.fonts.ready);
  for (const width of [320, 390, 960, 1440]) {
    await page.setViewportSize({width,height:900});
    expect(await trace.evaluate(button => {
      const range = document.createRange();
      range.selectNodeContents(button);
      return range.getClientRects().length === 1 && button.scrollWidth <= button.clientWidth &&
        button.parentElement!.scrollWidth <= button.parentElement!.clientWidth;
    })).toBe(true);
  }
  await trace.focus();
  await page.keyboard.press("Enter");
  await expect(panel.locator("h3")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(trace).toBeFocused();
  await expect(map.locator("svg")).toHaveAttribute("viewBox",view!);
  await map.locator("[data-hit]").click();
  await expect(panel).toBeVisible();
  await map.getByRole("searchbox").fill("TASK-000102");
  await expect(panel).toBeHidden();
  await expect(map.locator(".selected")).toHaveAttribute("data-topic","TASK-000102");

  // On a phone the details grow with the page. Simulate a long list of records.
  await page.setViewportSize({width:320,height:568});
  await map.getByRole("searchbox").fill("TASK-000109");
  await trace.evaluate(button => { button.parentElement!.style.marginTop = "750px"; });
  await trace.press("Enter");
  await expect(panel.locator("h3")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(trace).toBeFocused();
  await expect(trace).toBeInViewport({ratio:1});
  await map.locator("[data-go]").press("Enter");
  await expect(map.locator("#map-picker")).toBeFocused();
  await expect(map.locator("#map-picker")).toBeInViewport({ratio:1});
});
