import { expect, test } from "@playwright/test";

// Exact outcomes of the published rule (policy/quorum.yaml, checker/src/derive.ts) over the fixture records.
const cases: [string, string, string | null][] = [
  ["FND-000001", "accepted", "medium"],
  ["FND-000002", "refuted", null],
  ["FND-000003", "withdrawn", null],
  ["FND-000004", "in-review", null],
  ["FND-000005", "accepted", "informational"],
  ["FND-000006", "duplicate", null],
];

for (const [id, state, verified] of cases) {
  test(`${id} derives ${state}`, async ({ page }) => {
    await page.goto(`/findings/${id}/`);
    await expect(page.locator(`[data-state="${state}"]`).first()).toBeVisible();
    if (verified) await expect(page.locator(`[data-verified="${verified}"]`).first()).toBeVisible();
    else await expect(page.getByText(/UNVERIFIED CLAIM/).first()).toBeVisible();
  });
}

test("high claim with one supporting review is promoted on the homepage; refuted is not", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator('a[href*="FND-000004"]').first()).toBeVisible();
  await expect(page.locator('a[href*="FND-000002"]')).toHaveCount(0);
});

test("the public review queue separates unverified claims from accepted findings", async ({page}) => {
  await page.goto("/board/queue/#evidence");
  const section = page.locator("#evidence");
  await expect(section.locator("[data-review-intake]")).toHaveCount(1);
  await expect(section.locator('[data-review-intake="FND-000090"] a')).toHaveAttribute("href", "/findings/FND-000090/#intake-note");
  await expect(section).not.toContainText("FND-000091");
  await expect(section.locator("[data-review-item]")).toHaveCount(3);
  await expect(section.locator('[data-review-item="FND-000001"] [data-review-basis]')).toHaveText("Counted reviews");
  await expect(section.locator('[data-review-item="FND-000004"]')).toContainText("Unverified claim");
  await expect(section.locator('[data-review-item="FND-000001"]')).toContainText("Verified severity · medium");
  await expect(section.locator('[data-review-item="FND-000005"]')).toContainText("Maintainer decision DEC-000001");
  await section.locator('[data-review-item="FND-000004"] > a').click();
  await expect(page.locator("#quorum-h")).toBeVisible();
});

test("accepted findings retain opposing votes and link to each counted review", async ({page,javaScriptEnabled}) => {
  await page.setViewportSize({width:320,height:780});
  await page.goto("/board/queue/#evidence");
  await expect(page.locator('[data-review-item="FND-000005"]')).toContainText("Reviewers disagree");
  await page.locator('#evidence a[href="/findings/votes/split/"]').click();
  const rows = page.locator("#findings-table tbody tr");
  await expect(rows).toHaveCount(1);
  await expect(rows).toHaveAttribute("data-state","accepted");
  await expect(rows.locator("[data-review-basis]")).toContainText("Maintainer decision");
  await expect(rows.locator("[data-vote-summary]")).toHaveText("1 supporting · 1 refuting");
  await rows.locator('a[href="/findings/FND-000005/"]').click();
  const votes = page.locator("[data-counted-votes]");
  await expect(votes.locator("li")).toHaveCount(2);
  await expect(votes).toContainText("bob-fixture");
  await expect(votes).toContainText("carol-fixture");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await votes.locator('a[href="#REV-000009"]').click();
  await expect(page.locator("#REV-000009")).toBeInViewport();
  if (javaScriptEnabled) {
    await page.goto("/findings/");
    await page.locator("[data-more-filters] > summary").click();
    await page.locator("select[name=state]").selectOption("accepted");
    await page.locator("select[name=votes]").selectOption("refute");
    await expect(page.locator("#findings-table tbody tr:visible")).toHaveText(/FND-000005/);
  }
});

test("intake rejection stays separate from a decision on the claim", async ({page}) => {
  await page.goto("/board/queue/#evidence");
  await page.locator('#evidence a[href="/findings/state/intake-rejected/"]').click();
  const rejected = page.locator('[data-state="intake-rejected"][data-row]');
  await expect(rejected).toContainText("PR #43");
  await expect(rejected).not.toContainText("open pull request");
  await rejected.getByRole("link",{name:"FND-000091"}).click();
  await expect(page.locator("#intake-note")).toHaveText("Rejected at intake");
  await expect(page.locator("[data-intake]")).toContainText("failed the intake gate");
  await expect(page.locator("[data-intake]")).not.toContainText("after merge");
  await page.goto("/findings/FND-000090/");
  await expect(page.locator("#intake-note")).toHaveText("Awaiting review");
  await expect(page.locator("[data-intake]")).toContainText("after merge");
});

test("links the next review deadline to its active assignment", async ({page}) => {
  await page.goto("/findings/FND-000004/");
  const active = page.locator("[data-review-assignments]");
  await expect(active).toContainText("1 active review assignment");
  await expect(active).toContainText("Round unknown");
  await active.getByRole("link").click();
  await expect(page.locator("#review-LSE-000003:target")).toContainText("30 min at publication");
  await expect(page.locator('[data-review-item="FND-000004"] [data-assignment-count]')).toContainText("12:30 UTC");
  await expect(page.locator("#claim-FND-000004 [data-assignment-count] a")).toHaveAttribute("href","#review-LSE-000003");
  await expect(page.locator("[data-missing-reviews]")).toHaveCount(0);
});

test("standard support separates pending reviews and acceptance with fewer votes", async ({page}) => {
  await page.setViewportSize({width:360,height:800});
  await page.goto("/board/queue/#evidence");
  const pending = page.locator('[data-review-item="FND-000004"] [data-standard-support]');
  await expect(pending).toContainText("1 supporting at high or above · Standard quorum 3");
  await expect(pending).toContainText("Required expert support present");
  await expect(page.locator("[data-shortfall-count]")).toContainText("· 1");
  await page.locator("[data-shortfall-count]").click();
  const rows = page.locator("#findings-table tbody tr");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("Maintainer decision");
  await rows.getByRole("link",{name:"FND-000005"}).click();
  const comparison = page.locator("[data-standard-support]");
  await expect(comparison).toContainText("1 supporting at informational or above · Standard quorum 2");
  await expect(comparison.locator("meter")).toHaveAttribute("value","1");
  await expect(comparison.locator("meter")).toHaveAttribute("max","2");
  await page.goto("/findings/FND-000002/");
  await expect(page.locator("[data-standard-support]")).toHaveCount(0);
});

test("queue shortcuts and finding anchors work with or without scripts", async ({page}) => {
  await page.goto("/board/queue/");
  const totals = page.getByRole("navigation",{name:"Queue totals"});
  await expect(totals.locator("a")).toHaveCount(3);
  await totals.locator('a[href="#review-slots"]').click();
  await expect(page.locator("#review-slots:target")).toBeInViewport();
  await expect(page.locator("#review-LSE-000003")).toContainText("finding review");
  await page.goto("/board/queue/#claim-FND-000004");
  await expect(page.locator("#claim-FND-000004:target")).toBeInViewport();
});

test("queue search separates author, exact PR and assignment matches and returns focus", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.setViewportSize({width:320,height:680});
  await page.goto("/board/queue/");
  const panel = page.locator("#queue-search");
  const input = panel.getByRole("searchbox");
  const scope = panel.getByLabel("Queue section");
  const results = panel.locator("li a");
  await input.fill("#80");
  await expect(results).toHaveCount(0);
  await input.fill("#801");
  await expect(results).toHaveAttribute("href","#claim-FND-000001");
  await input.fill("@GRACE-fixture");
  await expect(results).toHaveCount(2);
  await input.fill("FND-000004");
  await expect(results).toHaveCount(2);
  await scope.selectOption("attention");
  await expect(results).toHaveAttribute("href","#review-LSE-000003");
  await results.press("Enter");
  await expect(page.locator("#review-LSE-000003:target")).toBeInViewport();
  await page.getByRole("button",{name:"Back to results"}).click();
  await expect(results).toBeFocused();
  await panel.getByRole("button",{name:"Clear"}).click();
  await expect(input).toBeFocused();
  await expect(scope).toHaveValue("");
  await expect(results).toHaveCount(0);
  await input.fill("FND-000091");
  await expect(results).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("exact PR lookup reaches historical claims outside the queue and combines with finding filters", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.setViewportSize({width:320,height:780});
  await page.goto("/board/queue/");
  const search = page.getByLabel("Search the queue");
  const history = page.locator("[data-queue-lookup]");
  await search.fill("#0");
  await expect(history).toBeHidden();
  await search.fill("#43");
  await expect(page.locator("[data-queue-results] a")).toHaveCount(0);
  await history.getByRole("link",{name:/Search all finding records/}).click();
  await expect(page).toHaveURL(/\/findings\/#filters\?pr=43$/);
  const number = page.getByLabel("Original PR number");
  const visible = page.locator("#findings-table tbody tr:visible");
  await expect(number).toHaveValue("43");
  await expect(visible).toContainText("FND-000091");
  await expect(visible.getByRole("link",{name:/Submission status/})).toHaveAttribute("href","/findings/FND-000091/#intake-note");
  await number.fill("#801");
  await expect(visible).toContainText("FND-000001");
  await expect(visible.getByRole("link",{name:/Review tally/})).toHaveAttribute("href","/findings/FND-000001/#quorum-h");
  await page.locator("#findings-filter select[name=state]").selectOption("accepted");
  await page.reload();
  await expect(number).toHaveValue("801");
  await expect(visible).toHaveCount(1);
  await number.fill("80");
  await expect(visible).toHaveCount(0);
  await number.fill("#42");
  await expect(visible).toHaveCount(0);
  await page.locator("#findings-filter select[name=state]").selectOption("");
  await expect(visible).toContainText("FND-000090");
  await number.fill("42oops");
  await expect(visible).toHaveCount(0);
  await expect(page.locator("#findings-filter output")).toContainText("positive PR number");
  await page.goto("/findings/#filters?pr=42&pr=43");
  await expect(visible).toHaveCount(0);
  await expect(page.locator("#findings-filter output")).toContainText("unavailable");
  await page.getByRole("button",{name:"Clear combined filters"}).click();
  await expect(number).toHaveValue("");
  await expect(visible).toHaveCount(8);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("mixed votes link to the comparison while matching duplicate targets stay together", async ({page}) => {
  await page.goto("/board/queue/#evidence");
  await page.locator('#evidence a[href="/findings/votes/mixed/"]').click();
  const rows = page.locator("#findings-table tbody tr");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("FND-000005");
  await rows.locator("[data-mixed-votes]").click();
  await expect(page.locator("#quorum-h")).toBeInViewport();
  await expect(page.locator("[data-counted-votes] [data-mixed-votes]")).toContainText("different conclusions");
  await page.goto("/findings/FND-000006/");
  const votes = page.locator("[data-counted-votes]");
  await expect(votes.locator("li").filter({hasText:"duplicate-of FND-000001"})).toHaveCount(2);
  await expect(votes.locator("[data-mixed-votes]")).toHaveCount(0);
});

test("acceptance checks lead to the counted dissent without changing the decision", async ({page,javaScriptEnabled}) => {
  await page.setViewportSize({width:320,height:780});
  await page.goto("/board/queue/");
  const row = page.locator("#claim-FND-000005");
  if (javaScriptEnabled) {
    const panel = page.locator("#queue-search");
    const scope = panel.getByLabel("Queue section");
    await scope.selectOption("check");
    const result = panel.locator("li a");
    await expect(result).toHaveCount(1);
    await expect(result).toContainText("1 refuting vote · Below standard quorum");
    await scope.selectOption("attention");
    await panel.getByRole("searchbox").fill("REV-000009");
    await expect(result).toHaveAttribute("href","#claim-FND-000005");
    await result.click();
  }
  await expect(page.locator("[data-check-count]")).toContainText("1 of 2 accepted findings");
  await expect(row.locator("[data-review-basis]")).toContainText("Maintainer decision");
  await expect(row.locator(".acceptance-check > a")).toHaveAttribute("href","/findings/FND-000005/#quorum-h");
  await row.locator("summary").click();
  await expect(row.locator("details a")).toHaveCount(2);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await row.getByRole("link",{name:/REV-000009 · invalid/}).click();
  await expect(page.locator("#REV-000009:target [data-independence]")).toContainText("counted toward quorum");
});

test("the queue distinguishes initial waits from active review slots", async ({page,javaScriptEnabled}) => {
  await page.goto("/board/queue/");
  if (javaScriptEnabled) {
    const panel = page.locator("#queue-search");
    await panel.getByLabel("Queue section").selectOption("zero");
    await expect(panel.locator("li a")).toHaveCount(0);
    await panel.getByLabel("Queue section").selectOption("wait");
    await expect(panel.locator("li a")).toContainText("Round 1 · 1 counted vote · Reported 2026-12-01 · 1 active assignment with unknown round");
    await expect(panel.locator("li a")).toHaveAttribute("href","#claim-FND-000004");
    await expect(panel.locator("li a")).toContainText("Waiting on initial reviews");
  }
  const wait = page.locator("#claim-FND-000004 [data-initial-wait]");
  await expect(wait.locator("[data-past-deadline]")).toHaveCount(0);
  await expect(page.locator("#claim-FND-000005 [data-initial-wait]")).toHaveCount(0);
  await wait.getByRole("link").click();
  await expect(page).toHaveURL(/FND-000004\/#quorum-h$/);
  await expect(page.locator("[data-initial-wait]")).toContainText("below its claimed severity");
});

test("returning from evidence restores the queue lookup without putting the query in a URL", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.setViewportSize({width:320,height:780});
  await page.goto("/board/queue/");
  const panel = page.locator("#queue-search");
  const input = panel.getByRole("searchbox");
  const scope = panel.getByLabel("Queue section");
  await input.fill("@bob-fixture");
  await scope.selectOption("wait");
  const result = panel.locator("li a");
  await result.click();
  await expect(page).toHaveURL(/\/queue\/#claim-FND-000004$/);
  await page.locator("#claim-FND-000004 [data-initial-wait] a").click();
  await expect(page).toHaveURL(/FND-000004\/#quorum-h$/);
  await page.goBack();
  await expect(scope).toHaveValue("wait");
  await expect(input).toHaveValue("@bob-fixture");
  const back = page.getByRole("button",{name:"Back to results"});
  await expect(back).toBeFocused();
  await back.press("Enter");
  await expect(result).toBeFocused();
  await expect(result).toHaveAttribute("href","#claim-FND-000004");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("the queue keeps unknown assignment rounds out of active and idle stage counts", async ({page,javaScriptEnabled}) => {
  await page.goto("/board/queue/");
  const breakdown = page.locator("[data-pending-stages]");
  await expect(breakdown.locator("[data-stage]")).toHaveCount(1);
  const first = breakdown.locator('[data-stage="unknown"]');
  await expect(first.locator("b")).toHaveText("1");
  if (javaScriptEnabled) {
    const search = page.locator("#queue-search");
    for (const stage of ["idle","assigned","maintainer","contested"]) {
      await search.getByLabel("Queue section").selectOption("stage-"+stage);
      await expect(search.locator("li a")).toHaveCount(0);
    }
    await search.getByLabel("Queue section").selectOption("stage-unknown");
    await expect(search.locator("li a")).toHaveAttribute("href","#claim-FND-000004");
  }
  await first.click();
  await expect(page.locator(":target [data-stage-label]")).toHaveText("Assignment status unclear");
});
