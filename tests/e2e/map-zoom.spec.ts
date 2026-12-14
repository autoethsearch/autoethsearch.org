import { test, expect } from "@playwright/test";

test("a pinch holds the same research point under the moving midpoint", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.setViewportSize({width:390,height:844});
  await page.goto("/fleet/#map");
  const map = page.locator("[data-atlas]");
  const graph = map.locator(".atlas-space svg");
  await graph.evaluate(e => e.scrollIntoView({block:"center"}));
  const box = (await graph.boundingBox())!;
  const x = Math.round(box.x + box.width/2) + 35;
  const y = Math.round(box.y + box.height/2) - 48;
  const point = await graph.evaluate((svg, p) => {
    const m = (svg as SVGSVGElement).getScreenCTM()!.inverse();
    const world = new DOMPoint(p.x,p.y).matrixTransform(m);
    return {x:world.x, y:world.y};
  }, {x,y});
  const session = await page.context().newCDPSession(page);
  const fingers = (radius: number, drift: number) => [-1,1].map((dir,id) => ({x:x+drift+dir*radius, y:y+drift, id}));
  await session.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:fingers(30,0)});
  await session.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:fingers(60,8)});
  await session.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
  await expect(map.locator("[data-scale]")).toHaveText("200%");
  const error = await graph.evaluate((svg, {point,x,y}) => {
    const m = (svg as SVGSVGElement).getScreenCTM()!;
    const after = new DOMPoint(point.x,point.y).matrixTransform(m);
    return Math.hypot(after.x-x, after.y-y);
  }, {point,x:x+8,y:y+8});
  expect(error).toBeLessThan(2);
});

test("the wheel scrolls the page until the map is expanded", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.goto("/fleet/#map");
  const map = page.locator("[data-atlas]");
  const graph = map.locator(".atlas-space svg");
  const scale = map.locator("[data-scale]");
  await graph.evaluate(e => e.scrollIntoView({block:"center"}));
  const box = (await graph.boundingBox())!;
  const x = box.x + box.width/2 - 130;
  const y = box.y + box.height/2 + 90;
  await page.mouse.move(x,y);
  const top = await page.evaluate(() => window.scrollY);
  await page.mouse.wheel(0,100);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(top);
  await expect(scale).toHaveText("100%");
  await graph.evaluate(e => e.scrollIntoView({block:"center"}));
  await page.mouse.dblclick(x,y);
  await expect(scale).toHaveText("200%");
  await expect(map.locator("[data-overview]")).toBeVisible();
  await page.keyboard.down("Shift");
  await page.mouse.dblclick(x,y);
  await page.keyboard.up("Shift");
  await expect(scale).toHaveText("100%");
  await expect(map.locator("[data-overview]")).toBeHidden();
  await map.locator("[data-expand]").click();
  await expect(map.locator("[data-expand]")).toHaveText("Exit");
  await graph.hover();
  await page.mouse.wheel(0,-100);
  await expect(scale).not.toHaveText("100%");
  await map.locator("[data-expand]").click();
  await expect(map.locator("[data-expand]")).toHaveText("Expand");
});

test("narrow map controls fit above the graph and support keyboard zoom and reset", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.setViewportSize({width:320,height:568});
  await page.goto("/fleet/#map");
  const space = page.locator(".atlas-space");
  await space.press("=");
  await expect(space.locator("[data-scale]")).toHaveText("140%");
  await space.press("Escape");
  await expect(space.locator("[data-scale]")).toHaveText("100%");
  await page.keyboard.press("Tab");
  await expect(space.getByRole("button",{name:"Zoom out"})).toBeFocused();
  expect(await space.evaluate(el => {
    const frame = el.getBoundingClientRect();
    const top = el.querySelector("svg")!.getBoundingClientRect().top;
    return [...el.querySelectorAll(".atlas-tools > :not([hidden])")].every(control => {
      const box = control.getBoundingClientRect();
      return box.left >= frame.left && box.right <= frame.right && box.bottom <= top;
    });
  })).toBe(true);
});

test("step through active topics at a retained zoom on a narrow map", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.setViewportSize({width:320,height:820});
  await page.route("**/api/v1/board", route => route.fulfill({json:{
    schema:"sphincs-board/1", generated_at:new Date().toISOString(), tasks:[
      {id:"TASK-000101",active:1,holders:[]},
      {id:"TASK-000103",active:2,holders:["other"]},
      {id:"TASK-000109",active:1,holders:["example"]},
    ],
  }}));
  await page.goto("/fleet/#map");
  const map = page.locator("[data-atlas]");
  const position = map.locator("[data-active-position]");
  const next = map.getByRole("button",{name:"Next active topic"});
  await expect(position).toContainText("3 of 3 active topics");
  await next.click();
  await expect(position).toContainText("1 of 3 active topics · 1 active assignment");
  await expect(map.locator(".selected")).toHaveAttribute("data-topic","TASK-000101");
  await expect(map.locator("[data-scale]")).toHaveText("240%");
  await map.locator(".atlas-space").press("=");
  await next.click();
  await expect(position).toContainText("2 of 3 active topics · 2 active assignments");
  await expect(map.locator("[data-scale]")).toHaveText("336%");
  const read = map.locator("[data-active-read]");
  await read.click();
  await expect(map.locator("[data-detail]:visible h3")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(read).toBeFocused();
  await map.getByRole("button",{name:"Previous active topic"}).click();
  await expect(map.locator(".selected")).toHaveAttribute("data-topic","TASK-000101");
  await map.getByRole("searchbox").fill("TASK-000103");
  await next.click();
  await expect(position).toContainText("1 of 1 active topic");
  await expect(map.locator(".selected")).toHaveAttribute("data-topic","TASK-000103");
  await map.getByRole("searchbox").fill("no matching topic");
  await expect(next).toBeHidden();
});

test("browse filtered questions and files at the current zoom", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.setViewportSize({width:320,height:820});
  await page.goto("/fleet/#map");
  const map = page.locator("[data-atlas]");
  const space = map.locator(".atlas-space");
  const search = map.getByRole("searchbox",{name:"Search questions and files"});
  const picker = map.locator("#map-picker");
  const prev = map.locator("[data-result-prev]");
  const next = map.locator("[data-result-next]");
  const position = map.locator("[data-result-position]");
  await search.fill("evm");
  const options = await picker.locator("option:not([hidden])").allTextContents();
  expect(options.length).toBeGreaterThan(1);
  await space.press("=");
  await space.press("Shift+ArrowLeft");
  await expect(position).toHaveText(options.length+" of "+options.length);
  await expect(space.locator(".atlas-readout")).toHaveText(options.at(-1)!);
  await next.click();
  await expect(position).toHaveText("1 of "+options.length);
  await expect(space.locator(".atlas-readout")).toHaveText(options[0]!);
  await prev.click();
  await expect(space.locator("[data-scale]")).toHaveText("140%");
  await expect(search).toHaveValue("evm");
  await expect(picker.locator("option:checked")).toHaveText(options.at(-1)!);
  await search.fill("TASK-000101");
  await expect(position).toHaveText("1 of 1");
  await expect(next).toBeHidden();
  await search.fill("no-match-at-all");
  await expect(position).toBeHidden();
  await expect(prev).toBeHidden();
  await space.press("Shift+ArrowRight");
  await space.press("Enter");
  await expect(search).toBeFocused();
});

test("phone map links land on the graph with a shortcut to activity", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  for (const [width,height] of [[320,568],[390,844]] as const) {
    await page.setViewportSize({width,height});
    await page.goto("/fleet/?focus=TASK-000109#map");
    const graph = page.locator(".atlas-space svg");
    await expect(graph).toBeInViewport({ratio:0.5});
    await expect(page.locator("[data-scale]")).toHaveText("240%");
    await page.locator(".atlas-links a[href='#map-activity']").click();
    await expect(page.locator("[data-map-activity]")).toBeInViewport();
  }
});

test("map search matches graph labels, counts results and supports keyboard browsing", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.setViewportSize({width:320,height:680});
  await page.goto("/fleet/#map");
  const map = page.locator("[data-atlas]");
  const input = map.getByRole("searchbox", {name:"Search questions and files"});
  const picker = map.getByRole("combobox", {name:"Question or source"});
  const count = map.locator("[data-browse-count]");
  const clear = map.getByRole("button", {name:"Clear map search"});
  await expect(count).toHaveText("Browse all 15");
  const inputTop = () => input.evaluate(el => el.getBoundingClientRect().top + scrollY);
  await page.evaluate(() => document.fonts.ready);
  const initialTop = await inputTop();
  await input.fill(" X1   signing ");
  await expect(count).toHaveText("Browse 1 match");
  expect(await inputTop()).toBeCloseTo(initialTop, 0);
  await expect(picker).toHaveValue(/^Extension 1/);
  await input.fill("e2");
  await expect(picker).toHaveValue(/^EVM 2/);
  await input.fill("keccak");
  await expect(count).toHaveText("Browse 2 matches");
  await input.press("ArrowDown");
  await expect(picker).toHaveValue(/^Q5/);
  await input.press("ArrowUp");
  await expect(picker).toHaveValue(/^Q4/);
  await input.press("Enter");
  await expect(map.locator("[data-detail]:visible h3")).toBeFocused();
  await input.press("Escape");
  await expect(input).toHaveValue("");
  await expect(picker).toHaveValue(/^Q4/);
  await input.fill("unknown file.xyz");
  await expect(picker).toBeDisabled();
  await expect(count).toHaveText("0 matches");
  expect(await inputTop()).toBeCloseTo(initialTop, 0);
  await clear.click();
  await expect(input).toBeFocused();
  await expect(picker).toBeEnabled();
  await expect(count).toHaveText("Browse all 15");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});
