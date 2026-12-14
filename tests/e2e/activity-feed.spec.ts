import { test, expect } from "@playwright/test";

test("the activity overview links people to assignments and keeps the full log", async ({page}, testInfo) => {
  await page.goto("/activity/");
  const starts = page.locator(".ac-starts li");
  await expect(starts.first().locator("a[data-person]")).toBeVisible();
  await expect(starts.first().locator("time")).toBeVisible();
  await expect(page.locator(".ac-published a[href='/news/']")).toBeVisible();
  await expect(page.getByRole("link",{name:/Jump to the event log/})).toHaveAttribute("href","#events");
  const input = page.getByLabel("Search these events", {exact:true});
  if (testInfo.project.name === "chromium-nojs") {
    await expect(input).toBeHidden();
    await expect(page.locator("[data-trace-lease]:visible")).toHaveCount(0);
    await expect(page.locator("tr[data-activity]").first()).toBeVisible();
    return;
  }
  const trace = starts.locator("button:visible").first();
  const id = await trace.getAttribute("data-trace-lease");
  await trace.click();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue(id!);
  const rows = page.locator("tr[data-activity]:visible");
  expect(await rows.count()).toBeGreaterThan(0);
  expect(await rows.evaluateAll(els => els.map(e=>e.getAttribute("data-activity")))).toContain(id);
  await page.getByRole("button",{name:"Clear",exact:true}).click();
  await expect(rows).toHaveCount(await page.locator("tr[data-activity]").count());
});

test("mobile log search combines terms and clears an empty search on filtered pages", async ({page}, testInfo) => {
  test.skip(testInfo.project.name === "chromium-nojs");
  await page.setViewportSize({width:390,height:844});
  await page.goto("/activity/findings/");
  await expect(page.locator(".ac-digest")).toHaveCount(0);
  const input = page.getByLabel("Search these events", {exact:true});
  await input.fill(" fnd-000090   CAROL-fixture ");
  await expect(page.locator("tr[data-activity]:visible")).toHaveCount(1);
  await expect(page.locator("tr[data-activity]:visible")).toHaveAttribute("data-activity","FND-000090");
  await input.fill("no-results-<script>");
  await expect(page.locator("[data-log-search] output")).toContainText("No matching events");
  await expect(page.locator(".ac-scroll")).toBeHidden();
  await page.getByRole("button",{name:"Clear",exact:true}).click();
  await expect(input).toHaveValue("");
  await expect(page.locator(".ac-scroll")).toBeVisible();
  await page.goto("/activity/other/");
  await expect(page.locator("[data-log-search]")).toHaveCount(0);
});

test("finding activity distinguishes counted votes from maintainer decisions in both feeds", async ({page,request}) => {
  await page.goto("/activity/findings/");
  const reviewed = page.locator('[data-activity="FND-000001"] .ac-detail > a');
  await expect(reviewed).toHaveAttribute("href","/findings/FND-000001/#quorum-h");
  await expect(reviewed).toContainText("3 supporting");
  const decision = page.locator('[data-activity="FND-000005"] .ac-detail > a');
  await expect(decision).toContainText("1 supporting · 1 refuting");
  await expect(decision).toHaveAttribute("href","/findings/FND-000005/#DEC-000001");
  for (const path of ["/activity.xml","/activity/findings.xml"]) {
    const xml = await (await request.get(path)).text();
    expect(xml).toContain(":activity:record-FND-000005</id>");
    expect(xml).toContain("/findings/FND-000005/#DEC-000001");
    expect(xml).toContain("Maintainer decision DEC-000001 · 1 supporting · 1 refuting");
  }
  await decision.click();
  await expect(page.locator("#DEC-000001")).toBeVisible();
});

test("the event log credits searchable coauthors once on each record", async ({page,javaScriptEnabled}) => {
  await page.goto("/activity/findings/");
  const row = page.locator('[data-activity="FND-000001"]');
  await expect(row.locator(".ac-coauthors a")).toHaveAttribute("href","/people/grace-fixture/");
  if (javaScriptEnabled) {
    await page.getByLabel("Search these events").fill("grace-fixture FND-000001");
    await expect(page.locator("tr[data-activity]:visible")).toHaveCount(1);
    await expect(row).toBeVisible();
  }
});

test("a profile's public log and feed include coauthorship without sign-in", async ({page,request}) => {
  await page.goto("/people/grace-fixture/");
  const link = page.locator("[data-person-events]");
  await expect(link).toHaveText("Public activity (2)");
  await link.click();
  await expect(page).toHaveURL(/\/activity\/people\/u9000007\/$/);
  await expect(page.locator("tr[data-activity]")).toHaveCount(2);
  await expect(page.locator('[data-activity="FND-000001"] .ac-coauthors')).toContainText("grace-fixture");
  const path = "/activity/people/u9000007.xml";
  await expect(page.getByRole("link",{name:"Subscribe via Atom"})).toHaveAttribute("href",path);
  await expect(page.locator('head link[type="application/atom+xml"][title="Public activity for grace-fixture"]')).toHaveAttribute("href",path);
  const feed = await (await request.get(path)).text();
  expect(feed.match(/<entry>/g)).toHaveLength(2);
  expect(feed).toContain(":activity:record-FND-000001</id>");
  expect(feed).toContain(":activity:record-FND-000005</id>");
  await page.goto("/people/frank-fixture/");
  await expect(page.locator("[data-person-events]")).toHaveCount(0);
});

test("follow reviews by others on one merged finding or all of a finder's work", async ({page,request}) => {
  await page.goto("/people/grace-fixture/");
  const path = "/activity/reviews/u9000007.xml";
  await expect(page.locator("[data-review-feed]")).toHaveAttribute("href",path);
  const xml = await (await request.get(path)).text();
  expect(xml.match(/<entry>/g)).toHaveLength(8);
  expect(xml).toContain("/findings/FND-000001/#REV-000001");
  expect(xml).toContain("/findings/FND-000005/#DEC-000001");
  expect(xml).not.toContain("FND-000002");
  await page.goto("/findings/FND-000005/");
  const single = "/activity/reviews/FND-000005.xml";
  await expect(page.locator("[data-review-feed]")).toHaveAttribute("href",single);
  const updates = await (await request.get(single)).text();
  expect(updates.match(/<entry>/g)).toHaveLength(4);
  expect(updates).toContain("1 supporting · 1 refuting");
  expect(updates).toContain("Sets the current outcome");
  await page.goto("/findings/FND-000090/");
  await expect(page.locator("[data-review-feed]")).toHaveCount(0);
});

test("the finding and finder feeds distinguish model assessments from human votes", async ({request,page}) => {
  const finding = "FND-000002";
  await page.goto("/findings/"+finding+"/");
  const anchor = "auto-h-"+finding;
  await expect(page.locator("#"+anchor)).toHaveCount(1);
  await page.goto("/people/erin-fixture/");
  const path = await page.locator("[data-review-feed]").getAttribute("href");
  const entries = [];
  for (const feed of ["/activity/reviews/"+finding+".xml",path!]) {
    const xml = await (await request.get(feed)).text();
    const model = xml.split("<entry>").filter(s=>s.includes("activity:model-"+finding+"-"));
    expect(model).toHaveLength(1);
    expect(model[0]).toContain("Automatic review · valid · Now provisional · No reviewer vote");
    expect(model[0]).toContain("<author><name>SPHINCS Review</name></author>");
    expect(model[0]).toContain("/findings/"+finding+"/#"+anchor);
    expect(xml).not.toContain("alert(1)");
    entries.push(model[0]!.split("</entry>")[0]);
  }
  expect(entries[0]).toBe(entries[1]);
});

test("browse decisions on coauthored findings separately from the contributor's own actions", async ({page,javaScriptEnabled}) => {
  await page.setViewportSize({width:320,height:780});
  await page.goto("/people/grace-fixture/");
  await page.locator("[data-review-history]").click();
  await expect(page).toHaveURL(/\/activity\/reviews\/u9000007\/$/);
  await expect(page.locator("tr[data-activity]")).toHaveCount(8);
  await expect(page.locator('[data-activity="FND-000001"] .ac-coauthors')).toContainText("grace-fixture");
  await expect(page.locator('[data-activity="FND-000002"]')).toHaveCount(0);
  await expect(page.getByRole("link",{name:"Subscribe via Atom"})).toHaveAttribute("href","/activity/reviews/u9000007.xml");
  if (javaScriptEnabled) {
    await page.getByLabel("Search these events",{exact:true}).fill("FND-000005 alice-fixture");
    await expect(page.locator("tr[data-activity]:visible")).toHaveCount(1);
  }
  const decision = page.locator('[data-activity="DEC-000001"]');
  await expect(decision.locator(".ac-actor")).toContainText("alice-fixture");
  await decision.locator(".ac-detail a").click();
  await expect(page.locator("#DEC-000001:target")).toBeVisible();
  await page.goto("/activity/reviews/u9000005/");
  const model = page.locator('[data-activity="FND-000002"]').filter({hasText:"No reviewer vote"});
  await expect(model.locator(".ac-actor")).toHaveText("SPHINCS Review");
  await expect(model.locator(".ac-detail a")).toHaveAttribute("href","/findings/FND-000002/#auto-h-FND-000002");
});
