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
