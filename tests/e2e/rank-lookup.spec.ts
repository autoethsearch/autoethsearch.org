import { expect, test } from "@playwright/test";

test("find a published rank without changing the table order", async ({page, javaScriptEnabled}) => {
  await page.setViewportSize({width:320,height:780});
  await page.goto("/leaderboards/#account=9000004");
  const rows = page.locator("[data-ranking] [data-lb-row]");
  await expect(rows.first()).toHaveAttribute("id", "rank-u9000004");
  const panel = page.locator("[data-rank-lookup]");
  if (!javaScriptEnabled) {
    await expect(panel).toBeHidden();
    return;
  }
  const status = panel.getByRole("status");
  await expect(status).toContainText("@dave-fixture · Rank #1");
  const input = panel.getByRole("searchbox");
  await input.fill("@Grace-Fixture");
  await input.press("Enter");
  await expect(status).toContainText("Rank #2");
  await expect(panel.locator("[data-rank-profile]")).toHaveAttribute("href", "/people/u9000007/");
  await expect(panel.locator("[data-rank-live]")).toHaveAttribute("href", "/fleet/progress/#account=9000007");
  await panel.locator("[data-rank-jump]").click();
  await expect(rows.nth(1).locator(".lb-person a")).toBeFocused();
  await page.goBack();
  await expect(status).toContainText("Rank #2");
  await input.fill("new-fixture");
  await input.press("Enter");
  await expect(status).toContainText("No published rank");
  await expect(panel.locator("[data-rank-jump]")).toBeHidden();
  await expect(panel.locator("[data-rank-profile]")).toHaveAttribute("href", "/people/#handle=new-fixture");
  await expect(rows.first()).toHaveAttribute("id", "rank-u9000004");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("keeps an account across periods, including a period without a score", async ({page, javaScriptEnabled}) => {
  await page.goto("/leaderboards/questions/all/#handle=dave-fixture");
  const panel = page.locator("[data-rank-lookup]");
  if (!javaScriptEnabled) {
    await expect(panel).toBeHidden();
    await expect(page.locator("#rank-u9000004")).toContainText("4.00");
    return;
  }
  await expect(panel.getByRole("status")).toContainText("Rank #1 · 4.00 points");
  await panel.getByRole("link", {name:"Last 7 days"}).click();
  await expect(page).toHaveURL(/questions\/7d\/#account=9000004$/);
  await expect(panel.getByRole("status")).toContainText("No published rank for @dave-fixture");
  await expect(panel.locator("[data-rank-profile]")).toHaveAttribute("href", "/people/u9000004/");
  await expect(panel.locator("[data-rank-live]")).toHaveAttribute("href", "/fleet/progress/#account=9000004");
  await panel.getByRole("link", {name:"All time"}).click();
  await expect(panel.getByRole("status")).toContainText("@dave-fixture · Rank #1");
  await page.goto("/leaderboards/overall/7d/#account=9000004");
  await expect(panel.getByRole("status")).toContainText("Rank #4");
  await panel.getByRole("link", {name:"All time"}).click();
  await expect(page).toHaveURL(/leaderboards\/#account=9000004$/);
  await expect(panel.getByRole("status")).toContainText("Rank #1");
  await page.goto("/leaderboards/reviewers/all/#account=9000004");
  await expect(panel.getByRole("status")).toContainText("at least 10 counted reviews");
  await expect(panel.locator("[data-rank-credit]")).toContainText("3 decided · 1 pending · 0 excluded");
  await panel.getByRole("link",{name:"Last 7 days"}).click();
  await expect(panel.locator("[data-rank-credit]")).toContainText("0 decided · 0 pending · 0 excluded");
});

test("unranked contributors keep public credit without sending the search to the server", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  const requests:string[] = [];
  page.on("request",r => {
    if (r.url().includes("/leaderboards/directory/")) requests.push(r.url());
  });
  await page.goto("/leaderboards/");
  const panel = page.locator("[data-rank-lookup]");
  const input = panel.getByRole("searchbox");
  await expect(input).toBeVisible();
  expect(requests).toHaveLength(0);
  await input.fill("@Frank-Fixture");
  await input.press("Enter");
  await expect(panel.getByRole("status")).toContainText("Tier T0");
  await expect(panel.locator("[data-rank-credit]")).toContainText("3 merged records");
  await expect(panel.locator("[data-rank-profile]")).toHaveAttribute("href","/people/u9000006/");
  await expect(panel.locator("[data-rank-jump]")).toBeHidden();
  await input.fill("impl-fixture");
  await input.press("Enter");
  await expect(panel.locator("[data-rank-credit]")).toContainText("No merged records credited yet");
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatch(/\/leaderboards\/directory\/[a-f0-9]{64}\.json$/);
});

test("a missing directory still permits table lookup", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.route("**/leaderboards/directory/*.json",route=>route.fulfill({status:503}));
  await page.goto("/leaderboards/#handle=dave-fixture");
  const panel = page.locator("[data-rank-lookup]");
  await expect(panel.getByRole("status")).toContainText("Rank #1");
  await expect(panel.locator("[data-rank-credit]")).toBeHidden();
});

test("large rankings page by stable account and preserve full no-script access", async ({page,javaScriptEnabled}) => {
  await page.setViewportSize({width:320,height:780});
  await page.route("**/leaderboards/", async route => {
    const response = await route.fetch();
    const rows = Array.from({length:103},(_,i) => {
      const n = i+1;
      return `<tr data-lb-row="${n}" id="rank-u${n}" data-rank-login="helper-${n}">
        <td class="lb-rank">${n}</td><td class="lb-person"><a href="/people/">helper-${n}</a></td>
        <td class="lb-points" data-lb-points>1.00</td></tr>`;
    }).join("");
    const body = (await response.text()).replace(/(<table[^>]*data-leaderboard="overall\/all"[^>]*>[\s\S]*?<tbody>)[\s\S]*?<\/tbody>/,
      "$1"+rows+"</tbody>");
    await route.fulfill({response,body});
  });
  await page.goto("/leaderboards/#rank-u103");
  const controls = page.locator("[data-rank-pages]").first();
  const visible = page.locator("[data-ranking] [data-lb-row]:visible");
  if (!javaScriptEnabled) {
    await expect(controls).toBeHidden();
    await expect(visible).toHaveCount(103);
    return;
  }
  await expect(controls).toContainText("Ranks 101–103 of 103");
  await expect(visible).toHaveCount(3);
  await expect(page.locator("#rank-u103 a")).toBeFocused();
  await controls.getByRole("button",{name:"Previous"}).click();
  await expect(visible.first()).toHaveAttribute("id","rank-u51");
  await page.goBack();
  await expect(page.locator("#rank-u103 a")).toBeFocused();
  await controls.getByRole("spinbutton").fill("32");
  await controls.getByRole("button",{name:"Go"}).click();
  await expect(page.locator("#rank-u32 a")).toBeFocused();
  await controls.getByRole("button",{name:"Show all"}).click();
  await expect(visible).toHaveCount(103);
  await controls.getByRole("button",{name:"Show 50 at a time"}).click();
  await expect(visible).toHaveCount(50);
  await page.locator("#rank-handle").fill("helper-101");
  await page.locator("#rank-handle").press("Enter");
  await expect(visible).toHaveCount(3);
  await page.locator("[data-rank-jump]").click();
  await expect(page.locator("#rank-u101 a")).toBeFocused();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("an explicit ID follows the same account before and after publication", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.goto("/leaderboards/");
  const panel = page.locator("[data-rank-lookup]");
  const input = panel.getByRole("searchbox");
  for (const id of ["888","9000004"]) {
    await input.fill("#"+id);
    await input.press("Enter");
    await expect(panel.locator("[data-rank-live]")).toHaveAttribute("href","/fleet/progress/#account="+id);
    await expect(input).toHaveValue("#"+id);
  }
  await input.fill("888");
  await input.press("Enter");
  await expect(panel.locator("[data-rank-live]")).toHaveAttribute("href","/fleet/#participant=888");
});

test("rank lookup opens the exact track ledger for the displayed period", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.setViewportSize({width:320,height:780});
  await page.goto("/leaderboards/#account=9000004");
  const work = page.getByRole("navigation",{name:"Work behind this score"});
  await expect(work.getByRole("link")).toHaveText(["See ledger entries →","Reviews · 3.00","Questions · 4.00"]);
  await work.getByRole("link",{name:"Questions · 4.00"}).click();
  await expect(page.locator("[data-ledger-track]")).toHaveValue("questions");
  await expect(page.locator("[data-ledger-filter] [role=status]")).toContainText("4.00 points");
  await page.goto("/leaderboards/overall/7d/#account=9000004");
  await expect(work.getByRole("link",{name:"See ledger entries →"})).toHaveAttribute("href",/track=overall&period=7d#l-h$/);
  await expect(work).not.toContainText("Questions");
  await page.goto("/leaderboards/overall/7d/#account=888");
  await expect(page.locator(".rank-result p")).toContainText("No published rank");
  await expect(work).toHaveCount(0);
  await expect(page.locator("[data-score-links] a")).toHaveCount(0);
});
