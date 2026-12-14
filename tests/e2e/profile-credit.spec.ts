import { expect, test } from "@playwright/test";

test("follows a finding balance to its ledger entry and track", async ({page}) => {
  await page.goto("/people/dave-fixture/");
  const tracks = page.locator(".credit-tracks");
  await expect(tracks.locator("div").filter({hasText:"Reviews and refutations"}).locator("dd")).toHaveText("3.00");
  await expect(tracks.locator("div").filter({hasText:"Questions"}).locator("dd")).toHaveText("4.00");
  await page.locator('[aria-labelledby="r-h"] a[href="#entry-5"]').first().click();
  await expect(page.locator("tr:target")).toContainText("review-matched");
  await expect(page.locator("tr:target")).toContainText("FND-000001");
  await tracks.getByRole("link",{name:"Reviews and refutations"}).click();
  await expect(page).toHaveURL(/\/leaderboards\/reviews\/all\/#account=9000004$/);
});

test("the reviewer board threshold counts decided finding reviews in each period", async ({page}) => {
  await page.setViewportSize({width:320,height:800});
  await page.goto("/people/dave-fixture/");
  const all = page.locator('[data-review-period="all"]');
  await expect(all).toContainText("3 decided · 1 pending · 0 excluded");
  await expect(all).toContainText("7 more needed to rank");
  await expect(all.locator("progress")).toHaveAttribute("value","3");
  await expect(page.locator('[data-review-period="30d"]')).toContainText("3 decided");
  const recent = page.locator('[data-review-period="7d"]');
  await expect(recent).toContainText("0 decided");
  await expect(recent).toContainText("10 more needed to rank");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await recent.locator("a").click();
  await expect(page).toHaveURL(/leaderboards\/reviewers\/7d\/#account=9000004$/);
});

test("reviewer links show the votes behind each period and retain all records without scripts", async ({page,javaScriptEnabled}) => {
  await page.goto("/people/dave-fixture/#reviews-30d");
  const controls = page.locator("[data-vote-filter]");
  const rows = page.locator("tr[data-vote-periods]:visible");
  if (!javaScriptEnabled) {
    await expect(controls).toBeHidden();
    await expect(page.locator("tr[data-vote=pending]").first()).toBeVisible();
    return;
  }
  await expect(rows).toHaveCount(3);
  await expect(controls.getByRole("status")).toContainText("3 decided reviews");
  await controls.locator("[data-vote-result]").selectOption("pending");
  await expect(rows).toHaveCount(1);
  await controls.locator("[data-vote-period]").selectOption("7d");
  await expect(controls.getByRole("status")).toContainText("No reviews");
  await controls.getByRole("button").click();
  await expect(rows).toHaveCount(await page.locator("tr[data-vote-periods]").count());
});

test("filtering one verdict keeps the whole period's match rate and restores the shared selection", async ({page,javaScriptEnabled}) => {
  await page.setViewportSize({width:320,height:820});
  await page.goto("/people/carol-fixture/");
  const card = page.locator('[data-review-period="30d"]');
  await expect(card).toContainText("2 matched · 1 mismatched");
  if (!javaScriptEnabled) {
    await expect(card.locator("button")).toBeHidden();
    return;
  }
  await card.locator("button").click();
  const result = page.locator("[data-vote-result]");
  await expect(result).toBeFocused();
  const status = page.locator('[data-vote-filter] [role="status"]');
  const rows = page.locator("tr[data-vote-periods]:visible");
  for (const [vote,count] of [["matched",2],["mismatched",1],["pending",0]] as const) {
    await result.selectOption(vote);
    await expect(rows).toHaveCount(count);
    await expect(status).toContainText("2 of 3 decided reviews matched");
  }
  await result.selectOption("mismatched");
  await expect(page).toHaveURL(/#reviews-30d-mismatched$/);
  const share = page.locator("[data-vote-share]");
  await expect(share).toHaveAttribute("href",/\/people\/u9000003\/#reviews-30d-mismatched$/);
  await share.click();
  await expect(page).toHaveURL(/carol-fixture\/#reviews-30d-mismatched$/);
  await page.reload();
  await expect(result).toHaveValue("mismatched");
  await expect(rows).toHaveCount(1);
  await expect(rows).toHaveAttribute("data-vote","mismatched");
  await expect(status).toContainText("2 of 3 decided reviews matched");
  await page.getByRole("button",{name:"Show all records"}).click();
  await expect(page).toHaveURL(/#r-h$/);
  await expect(rows).toHaveCount(3);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("leaderboard scores open the matching ledger period and track", async ({page,javaScriptEnabled}) => {
  await page.setViewportSize({width:320,height:820});
  await page.goto("/leaderboards/reviews/7d/");
  const score = page.locator('[data-lb-row="9000004"] [data-lb-points] a');
  await expect(score).toHaveText("3.00");
  await score.click();
  await expect(page).toHaveURL(/dave-fixture\/\?track=reviews&period=7d#l-h$/);
  const panel = page.locator("[data-ledger-filter]");
  const rows = page.locator("tr[data-cp]:visible");
  if (!javaScriptEnabled) {
    await expect(panel).toBeHidden();
    await expect(rows).toHaveCount(3);
    return;
  }
  await expect(rows).toHaveCount(2);
  await expect(panel.getByRole("status")).toHaveText("3.00 points · 2 entries");
  await expect(panel.locator("a")).toHaveAttribute("href","/leaderboards/reviews/7d/#account=9000004");
  await panel.getByLabel("Points track").selectOption("questions");
  await expect(rows).toHaveCount(0);
  await expect(panel.getByRole("status")).toContainText("No posted entries");
  await panel.getByLabel("Posting period").selectOption("all");
  await expect(panel.getByRole("status")).toHaveText("4.00 points · 1 entry");
  await page.locator('[aria-labelledby="r-h"] a[href="#entry-5"]').first().click();
  await expect(page.locator("#entry-5")).toBeFocused();
  await expect(rows).toHaveCount(3);
  await page.goBack();
  await expect(rows).toHaveCount(1);
  await panel.getByRole("button").click();
  await expect(panel.getByRole("status")).toHaveText("7.00 points · 3 entries");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
