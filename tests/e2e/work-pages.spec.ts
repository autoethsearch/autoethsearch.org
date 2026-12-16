import { overclaim } from "../security-copy.ts";
import { expect, test, type Page } from "@playwright/test";

// Each Research destination can be linked directly, including by legacy Findings bookmarks.
const FULL_LISTS = ["/questions/", "/leads/", "/graveyard/"];
const RECORDS = ["/findings/FND-000001/", "/findings/FND-000090/", "/questions/QST-000001/", "/leads/LEAD-000001/", "/leads/LEAD-auto-FND-000001-1/",
  "/node/CON-merkle-tree/", "/node/TASK-000001/", "/node/REV-000001/", "/node/PIN-R0-spec/"];
// One route per page family, for the checks that run on every kind of page.
const FAMILIES = ["/findings/", "/findings/state/intake/", "/findings/FND-000001/", ...FULL_LISTS, "/questions/QST-000001/", "/leads/LEAD-000001/",
  "/leads/LEAD-auto-FND-000001-1/", "/node/TASK-000001/", "/node/SPC-profiles/"];

const count = async (page: Page, selector: string) => page.locator(selector).count();

test("Findings focuses on the complete claims table and links to the other research pages", async ({ page }) => {
  await page.goto("/findings/");
  await expect(page.locator("main h1")).toHaveText("Findings");
  await expect(page.locator("main section[data-section]")).toHaveCount(1);
  await expect(page.locator("main [data-rows], main [data-leads], main [data-graveyard-entries]")).toHaveCount(0);
  const rows = await count(page, "section[data-section='findings'] #findings-table tbody tr");
  expect(rows).toBeGreaterThanOrEqual(8);
  await expect(page.locator("[data-findings-count]")).toContainText(`${rows} findings`);
  await expect(page.locator("#findings-table thead th")).toHaveText(["ID", "Title", "State", "Severity", "Reported"]);
  for (const href of FULL_LISTS) await expect(page.locator(`main a[data-all][href='${href}']`)).toHaveCount(1);
  await page.getByText("How findings are decided").click();
  await expect(page.locator(".research-note .unverified")).toBeVisible();
  await expect(page.locator(".research-note")).toContainText("A model can accept a finding before any participant reviews it.");
});

test("old findings bookmarks reach focused pages with or without JavaScript", async ({ page, javaScriptEnabled }) => {
  for (const href of FULL_LISTS) {
    for (const suffix of ["", "-h"]) {
      const key = href.slice(1, -1);
      await page.goto("/findings/#" + key + suffix);
      if (!javaScriptEnabled) {
        const link = page.locator(`main [data-all='${key}']`);
        await expect(link).toBeInViewport();
        await link.click();
      }
      await expect(page).toHaveURL(new RegExp(href + "$"));
      await expect(page.locator("main h1")).toHaveText(key[0]!.toUpperCase() + key.slice(1));
      await expect(page.locator("#findings-table")).toHaveCount(0);
    }
  }
});

test("research tables show every column and field name on narrow screens", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  for (const route of ["/questions/", "/leads/"]) {
    await page.goto(route);
    const tables = page.locator(".research-lists .table-scroll");
    expect(await tables.count()).toBeGreaterThan(1);
    for (const table of await tables.all()) {
      await expect(table.getByRole("table")).toHaveCount(1);
      await expect(table.locator(".research-field").first()).toBeVisible();
      expect(await table.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    }
  }
});

test("related research counts match the full list pages", async ({ page }) => {
  await page.goto("/findings/");
  const n = async (key: string) => Number((await page.locator(`a[data-all='${key}']`).innerText()).match(/\d+/)?.[0]);
  const [questions, leads, entries] = [await n("questions"), await n("leads"), await n("graveyard")];
  await page.goto("/questions/");
  await expect(page.locator("[data-question-count]")).toContainText(new RegExp(`^${questions} questions?`));
  expect((await count(page, "[data-asked-question]")) + (await count(page, "[data-question]")) + (await count(page, "[data-follow-up]"))).toBe(questions);
  await page.goto("/leads/");
  expect(await count(page, "[data-lead]")).toBe(leads);
  await expect(page.locator("[data-lead-count]")).toContainText(new RegExp(`^${leads} leads?,`));
  await page.goto("/graveyard/");
  expect(await count(page, "[data-entry]")).toBe(entries);
  await expect(page.locator("[data-graveyard-count]")).toContainText(String(entries));
});

test("the filters are plain links to the facet pages, with counts; no tabs, chips or second navigation", async ({ page }) => {
  await page.goto("/findings/");
  const filters = page.locator("[data-filters]");
  const hrefs = await filters.locator("a").evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""));
  expect(hrefs.length).toBeGreaterThan(8);
  for (const h of hrefs) expect(h).toMatch(/^\/findings\/(about|type|state|decision|coverage|votes|claimed|verified|target|finder)\/[^/]+\/$/);
  await expect(filters.locator("[aria-current]")).toHaveCount(0);
  await expect(page.locator("main nav, main [role='tablist'], main [role='tab'], main .chip, main .tabs")).toHaveCount(0);
  await expect(page.locator("main [aria-current='page']")).toHaveCount(0);
  const toggle = filters.locator("[data-more-filters] > summary");
  await expect(toggle).toHaveText("Filters");
  await expect(filters.locator("[data-facet='about'] a").first()).toBeHidden();
  await toggle.click();
  for (const facet of ["state","about","claimed","finder"]) {
    await expect(filters.locator(`[data-facet='${facet}'] a`).first()).toBeVisible();
  }

  // A count beside a link is the number of rows on that facet page, and that page marks its own link.
  const link = filters.locator("[data-facet='claimed'] a[href='/findings/claimed/low/']");
  const stated = Number((await link.locator(".filter-n").innerText()).trim());
  await link.click();
  await expect(page).toHaveURL(/\/findings\/claimed\/low\/$/);
  await expect(page.locator("#findings-table tbody tr")).toHaveCount(stated);
  await expect(page.locator("main h1")).toHaveText("Findings with claimed severity “low”");
  const marked = page.locator("[data-filters] a[aria-current]");
  await expect(marked).toHaveCount(1);
  await expect(marked).toHaveAttribute("aria-current", "true");
  await expect(marked).toHaveAttribute("href", "/findings/claimed/low/");
  await expect(marked.locator(".filter-v")).toHaveCSS("font-weight", "600");
  await expect(page.locator("[data-findings-count] a[data-show-all]")).toHaveAttribute("href", "/findings/");
  await expect(page.locator("[data-findings-count]")).toContainText(`${stated} of 8 findings`);
  // A facet under "More filters" opens the fold on its own page.
  await page.goto("/findings/finder/erin-fixture/");
  await expect(page.locator("[data-more-filters]")).toHaveAttribute("open", "");
  await expect(page.locator("[data-filters] a[aria-current='true']")).toHaveText(/^erin-fixture\s*\d+$/);
});

test("filters can be combined on the page with JavaScript, on a phone too", async ({ page, javaScriptEnabled }) => {
  test.skip(!javaScriptEnabled, "the combine form is an enhancement; without JavaScript the facet pages do the work");
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/findings/");
    await page.locator("[data-more-filters] > summary").click();
    await page.locator("#findings-filter select[name='state']").selectOption("accepted");
    const visible = page.locator("#findings-table tbody tr:visible");
    await expect(visible).toHaveCount(2);
    for (const r of await visible.all()) await expect(r).toHaveAttribute("data-state", "accepted");
    await expect(page.locator("#findings-filter output")).toHaveText("2 of 8 shown");
    await page.locator("#findings-filter select[name='decision']").selectOption("reviews");
    await expect(visible).toHaveCount(1);
    await expect(visible).toContainText("FND-000001");
    await page.locator("#findings-filter select[name='finder']").selectOption("grace-fixture");
    await expect(visible).toHaveCount(1);
    await expect(visible).toContainText("FND-000001");
    await page.locator("#findings-filter select[name='decision']").selectOption("automatic");
    await expect(visible).toHaveCount(0);
    await page.locator("[data-more-filters] > summary").click();
    await page.getByRole("button", {name: "Remove Decision source · Automatic review"}).click();
    await expect(visible).toHaveCount(2);
    await expect(page).toHaveURL(/#filters\?state=accepted&finder=grace-fixture$/);
    await expect(page.getByRole("button", {name: "Remove State · accepted"})).toBeFocused();
  }
});

test("a finding with a reading note shows it first, labelled, and the list shows its plain title", async ({ page }) => {
  await page.goto("/findings/FND-000002/");
  await page.getByText("In plain words · Maintainers’ note").click();
  const note = page.locator("[data-reading-note]");
  await expect(note.locator("h2")).toHaveText("In plain words");
  await expect(note.locator("[data-plain-title]")).toHaveText("The text and the code check a signature's length in two different ways");
  await expect(note.locator("h3")).toHaveText(["What the text says", "The issue", "Does it matter", "What would fix it"]);
  await expect(note.locator("[data-note-words] > summary")).toHaveText("Words the finder uses");
  await expect(note).toContainText("not part of the finder's record");
  // The note comes before the finder's own text, whose summary heading then says whose it is.
  const order = await page.locator("main h2[id]").evaluateAll((hs) => hs.map((h) => h.id));
  expect(order.indexOf("note-h")).toBeLessThan(order.indexOf("claim-h"));
  await expect(page.locator("#claim-h")).toHaveText("The finder's summary");
  await page.goto("/findings/");
  await expect(page.locator("#findings-table tr:has(a[href='/findings/FND-000002/']) [data-row-plain]")).toHaveText("In plain words: The text and the code check a signature's length in two different ways");
  // A finding without a note keeps the plain layout.
  await page.goto("/findings/FND-000004/");
  await expect(page.locator("[data-reading-note]")).toHaveCount(0);
  await expect(page.locator("#claim-h")).toHaveText("What the contributor reports");
});

test("the About filter lists the findings on one subject, and every merged row says what it is about", async ({ page }) => {
  await page.goto("/findings/");
  await page.locator("[data-more-filters] > summary").click();
  const first = page.locator("[data-filters] [data-facet]").first();
  await expect(first).toHaveAttribute("data-facet", "about");
  await expect(first.locator("a").first()).toContainText("SPHINCS specification");
  await first.locator("a").first().click();
  await expect(page).toHaveURL(/\/findings\/about\/spec\/$/);
  await expect(page.locator("h1")).toHaveText("Findings about: SPHINCS specification");
  const rows = page.locator("#findings-table tbody tr");
  expect(await rows.count()).toBeGreaterThan(0);
  for (const r of await rows.all()) {
    expect((await r.getAttribute("data-about"))!.split(" ")).toContain("spec");
    await expect(r.locator("[data-row-about]")).toContainText("About: ");
  }
});

test("a finding page has one h1 and its header fields, then the body, then evidence and history", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/findings/FND-000001/");
  await expect(page.locator("h1")).toHaveCount(1);
  await expect(page.locator("h1")).toHaveText("Fixture signer miscounts repeated requests");
  await expect(page.locator("[data-finding-id]")).toHaveText("FND-000001");
  await expect(page.locator("[data-finding-kicker]")).toHaveText("Accepted finding");
  await expect(page.locator('[data-review-basis="reviews"]')).toContainText("Counted reviews");
  const fields = page.locator("dl[data-finding-labels], dl[data-finding-meta]");
  await expect(fields.locator("dt")).toHaveText(["State", "Severity", "Type", "About", "Target", "Found by", "Original submission", "Reported"]);
  // What the finding is about: a header field that links to the filtered list, one sentence, and the folded key to the terms.
  await expect(fields.locator("[data-field='about'] dd a")).toHaveAttribute("href", "/findings/about/spec/");
  await expect(fields.locator("[data-field='about'] dd a")).toHaveText("SPHINCS specification");
  await expect(page.locator("[data-scope-note]")).toHaveAttribute("data-core", "yes");
  await expect(page.locator("[data-scope-note]")).toContainText("This finding is about the leanSPHINCS specification in Lean");
  await expect(page.locator("details[data-terms] > summary")).toHaveText("Terms this page uses");
  await expect(page.locator("details[data-terms] dl")).toBeHidden();
  // The summary leads and the exact claim follows it.
  await expect(page.locator("#claim-h")).toHaveText("What the contributor reports");
  expect(await page.evaluate(() => !!(document.querySelector("[data-finding-summary]")!.compareDocumentPosition(document.querySelector("[data-finding-claim]")!) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
  await expect(fields.locator("[data-field='state'] dd")).toHaveText(/accepted/);
  await expect(fields.locator("[data-field='severity'] dd")).toContainText("claimed: medium");
  await expect(fields.locator("[data-field='severity'] dd")).toContainText("verified: medium");
  await expect(fields.locator("[data-field='type'] dd a")).toHaveAttribute("href", "/findings/type/sec/");
  await expect(fields.locator("[data-field='targets'] dd a")).toHaveAttribute("href", "/node/SPC-profiles/");
  await expect(fields.locator("[data-field='finder'] dd a[data-person]")).toHaveCount(2);
  await expect(fields.locator("[data-field='date'] dd time")).toHaveAttribute("datetime", "2026-12-01");
  // Put the decision alongside the summary, with the longer metadata below it.
  const status = (await page.locator("dl[data-finding-labels]").boundingBox())!;
  const summary = (await page.locator("[data-finding-summary]").boundingBox())!;
  expect(status.x + status.width).toBeLessThan(summary.x);
  expect(status.y).toBeLessThan(420);
  expect(summary.y).toBeLessThan(420);
  expect((await page.locator("dl[data-finding-meta]").boundingBox())!.y).toBeGreaterThan(summary.y);
  // Order: claim and write-up, then evidence, then review outcome, then history.
  const order = await page.locator("main h2[id]").evaluateAll((hs) => hs.map((h) => h.id));
  const at = (id: string) => { const i = order.indexOf(id); expect(i, id).toBeGreaterThanOrEqual(0); return i; };
  expect(at("claim-h")).toBeLessThan(at("detail-h"));
  expect(at("detail-h")).toBeLessThan(at("writeup-h"));
  expect(at("writeup-h")).toBeLessThan(at("pins-h"));
  expect(at("pins-h")).toBeLessThan(at("ev-h"));
  expect(at("ev-h")).toBeLessThan(at("quorum-h"));
  expect(at("quorum-h")).toBeLessThan(at("reviews-h"));
  expect(at("reviews-h")).toBeLessThan(at("gy-h"));
  expect(at("gy-h")).toBeLessThan(at("disc-h"));
  // No breadcrumb and no kicker line of the old theme; the layout's back link is the only way up.
  await expect(page.locator("main .crumb, main .kicker")).toHaveCount(0);
  await expect(page.locator("main [data-back-link]")).toHaveCount(1);
});

test("a pending record shows the count and threshold before metadata and links to the source sections", async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await page.goto("/findings/FND-000004/");
  await expect(page.locator("[data-vote-count]")).toHaveText("1 counted vote");
  await expect(page.getByText("Standard quorum · 3", {exact:true})).toBeInViewport();
  await expect(page.locator("[data-finding-summary]")).toBeInViewport();
  for (const id of ["evidence-h", "reviews-h", "quorum-h"]) {
    await page.locator(`.finding-review a[href="#${id}"]`).click();
    await expect(page.locator("#"+id)).toBeInViewport();
  }
});

test("an unreviewed claim says so in its header and shows when it was received", async ({ page }) => {
  await page.goto("/findings/FND-000090/");
  await expect(page.locator("h1")).toHaveText("Intake fixture: unscreened critical claim");
  await expect(page.locator("[data-finding-kicker]")).toHaveText("Unreviewed claim");
  await expect(page.locator("[data-vote-count]")).toHaveCount(0);
  const fields = page.locator("dl[data-finding-labels], dl[data-finding-meta]");
  await expect(fields.locator("[data-field='severity'] dd")).toContainText("claimed: critical");
  await expect(fields.locator("[data-field='severity'] dd")).toContainText("verified: not yet");
  await expect(fields.locator("[data-field='date'] dt")).toHaveText("Received");
  await expect(fields.locator("[data-field='date'] dd time")).toHaveText(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC$/);
  await expect(page.locator("[data-intake] time").first()).toHaveText(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC$/);
});

test("prose on a finding page keeps to the reading column at 1440px", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/findings/FND-000001/");
  const widths = await page.locator("main .record .prose-ugc > p, main .record > section > p").evaluateAll((ps) => ps.map((p) => {
    const probe = document.createElement("span");
    probe.textContent = "0".repeat(72);
    probe.style.cssText = "position:absolute;visibility:hidden;white-space:nowrap";
    p.appendChild(probe);
    const ch72 = probe.getBoundingClientRect().width;
    probe.remove();
    return { width: p.getBoundingClientRect().width, ch72 };
  }));
  expect(widths.length).toBeGreaterThan(5);
  for (const w of widths) expect(w.width).toBeLessThanOrEqual(w.ch72 + 1);
});

for (const route of RECORDS) {
  test(`record page ${route}: one h1, the identifier above it, header fields under it`, async ({ page }) => {
    const res = await page.goto(route);
    expect(res?.status()).toBe(200);
    await expect(page.locator("h1")).toHaveCount(1);
    const id = decodeURIComponent(route.split("/").filter(Boolean).pop()!);
    const record = page.locator(`main .record[data-record='${id}']`);
    await expect(record).toHaveCount(1);
    await expect(record.locator(".record-kicker .mono")).toHaveText(id);
    const fields = record.locator("dl.record-fields");
    await expect(fields).toHaveCount(1);
    expect(await fields.locator("dt").count()).toBeGreaterThanOrEqual(3);
    // Kicker, h1 and fields come in that order, before the first section heading.
    expect(await page.evaluate(() => {
      const q = (s: string) => document.querySelector(s)!;
      const before = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
      return before(q(".record-kicker"), q("h1")) && before(q("h1"), q("dl[data-finding-labels], dl.record-fields")) && before(q("dl[data-finding-labels], dl.record-fields"), q("main h2"));
    })).toBe(true);
    await expect(page.locator("main .crumb, main .kicker")).toHaveCount(0);
    await expect(page.locator("main [data-back-link]")).toHaveCount(1);
  });
}

test("question, lead and node pages state type, state and credit in the header fields", async ({ page }) => {
  await page.goto("/questions/QST-000001/");
  const q = page.locator("dl[data-record-fields]");
  await expect(q.locator("dt")).toContainText(["Status", "Answer", "Asked by", "Type", "Written by", "Created"]);
  await expect(q.locator("dd a[href='/questions/']")).toHaveText("question");
  await page.goto("/leads/LEAD-000001/");
  const l = page.locator("dl[data-record-fields]");
  await expect(l.locator("[data-state='investigating']")).toHaveCount(1);
  await expect(l.locator("dd a[href='/leads/']")).toHaveText("lead");
  await expect(l.locator("[data-credit] a[data-person]")).toHaveCount(1);
  await expect(page.locator("[data-lead-outcome] dt")).toHaveText(["Suggested task kind", "Resulting tasks", "Resulting findings"]);
  await page.goto("/node/TASK-000001/");
  const t = page.locator("dl[data-record-fields]");
  await expect(t.locator("dt")).toContainText(["Task state", "Slots", "Type"]);
  await expect(t.locator("dd").nth(1)).toHaveText("1 of 3 slots leased");
  // A graph-node view of a record with its own page points to that page; the page itself does not point to itself.
  await page.goto("/node/LEAD-000001/");
  await expect(page.locator("dl[data-record-fields] dd a[href='/leads/LEAD-000001/']")).toHaveCount(1);
  await page.goto("/leads/LEAD-000001/");
  await expect(page.locator("dl[data-record-fields] dd a[href='/leads/LEAD-000001/']")).toHaveCount(0);
});

test("the facts of a record are labelled rows: dates as time elements, empty lists in words", async ({ page }) => {
  await page.goto("/node/TASK-000001/");
  const facts = page.locator("dl[data-facts]");
  await expect(facts.locator("dt").first()).toHaveText(/^[A-Z][a-z]/); // sentence-case labels, not raw keys
  await expect(facts.locator("dt", { hasText: /_/ })).toHaveCount(0);
  await expect(facts.locator("dt", { hasText: "License" })).toHaveCount(1);
  await page.goto("/leads/LEAD-000001/");
  await expect(page.locator("main")).not.toContainText("[]");
  await expect(page.locator("[data-lead-outcome]")).toContainText("none yet");
});

for (const route of FAMILIES) {
  test(`no sideways overflow at 390px: ${route}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(route);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    // Nothing that is not inside its own scroll box may stick out to the right.
    const out = await page.evaluate(() => {
      const scrolls = (el: Element | null): boolean => !!el && el !== document.body && (/(auto|scroll)/.test(getComputedStyle(el).overflowX) || scrolls(el.parentElement));
      return [...document.querySelectorAll("main *")].filter((e) => {
        const r = e.getBoundingClientRect();
        return r.width > 0 && r.height > 1 && r.right > 391 && !scrolls(e) && getComputedStyle(e).position !== "absolute";
      }).slice(0, 4).map((e) => `${e.tagName.toLowerCase()}.${String(e.className).split(" ")[0]} right=${Math.round(e.getBoundingClientRect().right)}`);
    });
    expect(out).toEqual([]);
  });
}

test("on a phone the findings list is stacked rows: state, severity and date stay on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/findings/");
  const boxes = await page.locator("#findings-table tbody tr").evaluateAll((rows) => rows.map((tr) => {
    const r = (sel: string) => tr.querySelector(sel)!.getBoundingClientRect();
    return { id: r("td a.mono"), state: r("[data-state]"), sev: r("[data-severity]"), date: r("time"), row: tr.getBoundingClientRect() };
  }));
  expect(boxes.length).toBeGreaterThanOrEqual(8);
  for (const b of boxes) {
    for (const part of [b.id, b.state, b.sev, b.date]) {
      expect(part.left).toBeGreaterThanOrEqual(0);
      expect(part.right).toBeLessThanOrEqual(390);
    }
    expect(b.date.left).toBeGreaterThan(b.id.right);
    expect(b.date.top).toBeLessThan(b.id.bottom);
    expect(b.state.top).toBeGreaterThan(b.id.bottom);
    expect(b.sev.top).toBeGreaterThan(b.state.bottom);
  }
  await expect(page.locator("#findings-table .claim-title").first()).toBeInViewport();
  await expect(page.locator("#findings-table [data-state] .tag").first()).toBeInViewport();
  // It is still a table for assistive technology.
  await expect(page.getByRole("table", { name: "Findings" })).toHaveCount(1);
  expect(await page.getByRole("table", { name: "Findings" }).getByRole("row").count()).toBe(boxes.length + 1);
});

test("on a phone a link outside prose is a 44px target: table cells, row lists, header fields, definition rows, link lists", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // Links that stand alone in a cell, a field or a row. Links inside running prose are not covered here.
  const ALONE = [".table-scroll td a", ".rowlist a", ".record-fields dd a", ".kv dd a", ".link-list a", ".entry a", ".review > h3 a", ".review > p a", "[data-implementer-entry] > p a",
    ".more-link a", ".list-count a", ".filter-row a"].join(", ");
  let seen = 0;
  for (const route of [...FAMILIES, "/findings/FND-000002/", "/node/REV-000001/", "/node/PIN-R0-spec/"]) {
    await page.goto(route);
    // An inline link that wraps has one box per line; the smallest box is the one that counts.
    const links = await page.locator("main").evaluate((m, sel) => [...m.querySelectorAll<HTMLElement>(sel)]
      .filter((a) => a.getClientRects().length > 0)
      .map((a) => ({ text: a.innerText.trim().slice(0, 32), height: Math.min(...[...a.getClientRects()].map((r) => r.height)) })), ALONE);
    seen += links.length;
    expect(links.filter((l) => l.height < 44), route).toEqual([]);
  }
  expect(seen).toBeGreaterThan(200);
});

test("the taller targets move no text: a record page is laid out the same with and without them", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // The links that stay inline and get vertical padding only (pages-b.css).
  const INLINE = ".record-fields dd a, .kv dd a, .row-meta a, .entry-subject a, .entry-credit a, .review > h3 a, .review > p a";
  for (const route of ["/findings/FND-000001/", "/node/SPC-profiles/", "/graveyard/"]) {
    await page.goto(route);
    const layout = () => page.locator("main").evaluate((m, sel) => [...m.querySelectorAll<HTMLElement>(sel)].map((a) => {
      const range = document.createRange();
      range.selectNodeContents(a);
      return Math.round(range.getBoundingClientRect().top + window.scrollY);
    }).concat(document.documentElement.scrollHeight), INLINE);
    const heights = () => page.locator("main").evaluate((m, sel) => [...m.querySelectorAll<HTMLElement>(sel)].map((a) => a.getClientRects()[0]!.height), INLINE);
    const padded = await layout();
    expect(padded.length, route).toBeGreaterThan(3);
    expect(Math.min(...await heights()), route).toBeGreaterThanOrEqual(44);
    // The same links with the padding taken away: they shrink back to the text, and every line and the page height stay put.
    await page.locator("main").evaluate((m, sel) => { for (const a of m.querySelectorAll<HTMLElement>(sel)) a.style.setProperty("padding-block", "0", "important"); }, INLINE);
    expect(Math.max(...await heights()), route).toBeLessThanOrEqual(30);
    expect(await layout(), route).toEqual(padded);
  }
});

test("an anchor on a record page lands just under the pinned header, not twice the offset below it", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const [route, id] of [["/findings/FND-000001/", "detail-h"], ["/findings/FND-000001/", "REV-000001"], ["/graveyard/", "GRV-auto-FND-000006"]] as const) {
    await page.goto(`${route}#${id}`);
    const gap = () => page.evaluate((target) => document.getElementById(target)!.getBoundingClientRect().top - document.querySelector(".site-header")!.getBoundingClientRect().bottom, id);
    // The root scroll padding is the header height plus 20px: the target sits 20px under the header's rule.
    await expect.poll(gap, { message: `${route}#${id}` }).toBeGreaterThanOrEqual(15);
    expect(await gap(), `${route}#${id}`).toBeLessThanOrEqual(25);
  }
});

test("every data table sits in its own keyboard-focusable scroll box", async ({ page }) => {
  for (const route of ["/findings/", "/findings/FND-000001/", ...FULL_LISTS, "/node/TASK-000001/", "/node/FND-000001/"]) {
    await page.goto(route);
    const bare = await page.locator("main table").evaluateAll((ts) => ts
      .filter((t) => !t.closest(".prose-ugc") && !t.parentElement!.matches(".table-scroll[tabindex='0'][role='region'][aria-label]"))
      .map((t) => t.outerHTML.slice(0, 80)));
    expect(bare, route).toEqual([]);
    // No two scroll regions on a page share a name.
    const names = await page.locator("main .table-scroll").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
    expect(new Set(names).size, route).toBe(names.length);
  }
});

test("timestamps are time elements in the site's one format; no raw ISO text", async ({ page }) => {
  for (const route of FAMILIES) {
    await page.goto(route);
    // The snapshot note and the Implementer section are shared components of the About section; they are checked there.
    const times = await page.locator("main time").evaluateAll((els) => els
      .filter((t) => !t.closest("[data-snapshot-time], [data-implementer-section]"))
      .map((t) => ({ datetime: t.getAttribute("datetime") ?? "", text: (t.textContent ?? "").trim() })));
    for (const t of times) {
      expect(t.datetime, route).toMatch(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}Z)?$/);
      expect(t.text, route).toMatch(/^\d{4}-\d{2}-\d{2}( \d{2}:\d{2} UTC)?$/);
    }
    const text = await page.locator("main").evaluate((m) => {
      const copy = m.cloneNode(true) as HTMLElement;
      copy.querySelectorAll("[data-snapshot-time], [data-implementer-section], .prose-ugc, [data-untrusted]").forEach((e) => e.remove());
      return copy.textContent ?? "";
    });
    expect(text, route).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
  }
  // Every row of a list carries its date as a time element.
  await page.goto("/findings/");
  expect(await count(page, "#findings-table tbody td:last-child time")).toBe(await count(page, "#findings-table tbody tr"));
  await page.goto("/questions/");
  await page.locator(".research-index summary").click();
  expect(await count(page, "[data-rows] .row-date time")).toBe(await count(page, "[data-rows] > li"));
  await page.goto("/graveyard/");
  expect(await count(page, "[data-entry] .entry-meta time")).toBe(await count(page, "[data-entry]"));
});

test("counts use the right plural", async ({ page }) => {
  await page.goto("/findings/");
  await expect(page.locator("a[data-all='leads']")).toHaveText("1 lead →");
  await expect(page.locator("a[data-all='graveyard']")).toHaveText("4 graveyard entries →");
  await page.goto("/leads/");
  await expect(page.locator("[data-lead-count]")).toContainText(/^1 lead,/);
  await page.goto("/questions/");
  await expect(page.locator("#eq-h + p")).toHaveText("1 question");
  for (const route of FAMILIES) {
    await page.goto(route);
    expect(await page.locator("main").innerText(), route).not.toMatch(/\b1 (findings|questions|leads|entries|follow-ups|proposals|slots|targets)\b/);
  }
});

test("a long generated identifier breaks once at most and loses no character", async ({ page }) => {
  await page.goto("/questions/");
  const id = page.locator("[data-follow-up='LEAD-auto-FND-000001-1'] td:first-child a");
  await expect(id).toHaveText("LEAD-auto-FND-000001-1");
  expect(await id.evaluate((a) => ({ wbr: a.querySelectorAll("wbr").length, parts: [...a.querySelectorAll("span")].map((s) => getComputedStyle(s).whiteSpace) }))).toEqual({ wbr: 1, parts: ["nowrap", "nowrap"] });
  // On a wide screen it stays on one line.
  await page.setViewportSize({ width: 1440, height: 900 });
  const lines = await id.evaluate((a) => { const cs = getComputedStyle(a); return (a.getBoundingClientRect().height - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)) / parseFloat(cs.lineHeight); });
  expect(Math.round(lines)).toBe(1);
});

test("the graveyard keeps one anchor per entry, and a finding links to its entry", async ({ page }) => {
  await page.goto("/findings/FND-000003/");
  const link = page.locator("section[aria-labelledby='gy-h'] a[href='/graveyard/#GRV-auto-FND-000003']");
  await expect(link).toHaveCount(1);
  await link.click();
  await expect(page).toHaveURL(/\/graveyard\/#GRV-auto-FND-000003$/);
  const result = page.locator("li[id='GRV-auto-FND-000003']");
  await expect(result).toBeInViewport();
  await expect(result.locator(".entry-title")).toHaveText("Signer rejects an empty message");
  await expect(result.locator(".entry-revision")).toHaveText("Review · R0");
  await expect(result.locator(".entry-subject a")).toHaveAttribute("href", "/findings/FND-000003/");
  await expect(page.locator("[data-entry='GRV-000001'] a[href='/node/GRV-000001/']")).toBeVisible();
  await expect(result.locator(".entry-meta strong")).toHaveText("Withdrawn");
});

test("old-theme leftovers are gone: no uppercase transforms, nothing under 13px, labels in sentence case", async ({ page }) => {
  for (const route of FAMILIES) {
    await page.goto(route);
    const found = await page.locator("main").evaluate((m) => {
      const els = [...m.querySelectorAll("*")].filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 1 && r.height > 1 && [...el.childNodes].some((n) => n.nodeType === 3 && (n.textContent ?? "").trim() !== "");
      });
      return {
        upper: els.filter((el) => getComputedStyle(el).textTransform === "uppercase").map((el) => (el.textContent ?? "").trim().slice(0, 30)),
        tiny: els.filter((el) => parseFloat(getComputedStyle(el).fontSize) < 13).map((el) => `${getComputedStyle(el).fontSize} ${(el.textContent ?? "").trim().slice(0, 30)}`),
        shaped: els.filter((el) => { const s = getComputedStyle(el); return s.boxShadow !== "none" || s.clipPath !== "none" || s.backgroundImage !== "none"; }).map((el) => el.tagName),
      };
    });
    expect(found, route).toEqual({ upper: [], tiny: [], shaped: [] });
    // Headings in sentence case: no heading in capitals (identifiers aside).
    for (const h of await page.locator("main :is(h1, h2, h3)").allInnerTexts()) expect(h === h.toUpperCase() && /[A-Z]{4,} [A-Z]{4,}/.test(h), `${route}: ${h}`).toBe(false);
  }
});

test("the site's own text on these pages does not use unsupported security guarantees", async ({ page }) => {
  for (const route of FAMILIES) {
    await page.goto(route);
    const own = await page.evaluate(() => {
      const copy = document.documentElement.cloneNode(true) as HTMLElement;
      // Titles and bodies of records are data, not site copy.
      copy.querySelectorAll(".prose-ugc, [data-untrusted], .verbatim, .row-title, .col-title, title, meta[property='og:title'], meta[name='twitter:title']").forEach((e) => e.remove());
      return copy.outerHTML;
    });
    expect(overclaim.test(own), route).toBe(false);
  }
});

test("both finders can follow the same merged submission to its review outcome", async ({ page }) => {
  const pr = "https://github.com/autoethsearch/autoethsearch.org/pull/801";
  for (const login of ["erin-fixture", "grace-fixture"]) {
    await page.goto(`/people/${login}/`);
    const row = page.locator("tr").filter({ has: page.locator("[data-merged-pull]") });
    await expect(row.locator("[data-merged-pull]")).toHaveAttribute("href", pr);
    await row.locator("a[href='/findings/FND-000001/']").click();
    await expect(page.locator("[data-field='submission'] a")).toHaveAttribute("href", pr);
    await expect(page.locator("[data-field='state'] dd")).toContainText(/accepted/);
  }
  await page.goto("/findings/FND-000090/");
  await expect(page.locator("[data-merged-pull]")).toHaveCount(0);
});

test("each coauthor's profile opens the matching finder page with one row per finding", async ({ page }) => {
  for (const login of ["erin-fixture", "grace-fixture"]) {
    await page.goto(`/people/${login}/`);
    await page.locator(`a[href="/findings/finder/${login}/"]`).click();
    const rows = page.locator("#findings-table tbody tr");
    const count = await page.locator('[data-facet="finder"] [aria-current] .filter-n').innerText();
    expect(Number(count)).toBe(await rows.count());
    await expect(rows.locator('a[href="/findings/FND-000001/"]')).toHaveCount(1);
  }
});

test("task work separates snapshot holders from published authors and review decisions", async ({page}) => {
  await page.goto("/node/TASK-000001/");
  const work = page.locator("#work");
  await expect(work).toContainText("1 active lease at 2026-12-10 12:00 UTC");
  await expect(work.locator(".holders [data-person]")).toHaveText("bob-fixture");
  await expect(work.locator("[data-task-records] summary")).toHaveText("4 published records · 4 authors");
  await expect(work.locator("[data-task-record]")).toHaveCount(4);
  const accepted = work.locator('[data-task-record="FND-000001"]');
  await expect(accepted.locator("[data-person]")).toHaveText(["erin-fixture","grace-fixture"]);
  await expect(accepted.locator(".record-link")).toHaveAttribute("href","/findings/FND-000001/");
  await expect(accepted).toContainText("3 supporting");
  await expect(work.locator('[data-task-record="FND-000005"]')).toContainText("Maintainer decision DEC-000001");
  await expect(work.locator('[data-task-record="FND-000002"]')).toHaveCount(0);
  await expect(work.locator('a[href="/fleet/#task=TASK-000001"]')).toHaveCount(1);
});

test("a task roster links back to the evidence even without any public names or a board response", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  let available = false;
  await page.route("**/api/v1/board", route => available ? route.fulfill({json:{
    schema:"sphincs-board/1", generated_at:new Date().toISOString(), tasks:[{id:"TASK-000001",active:1,holders:[]}],
  }}) : route.fulfill({status:503}));
  await page.goto("/fleet/#task=TASK-000001");
  await expect(page.locator("[data-published-work]")).toHaveAttribute("href","/node/TASK-000001/#work");
  available = true;
  await page.locator("[data-retry-fleet]").click();
  await page.locator("[data-fleet-selection]").getByRole("link",{name:"Task evidence"}).click();
  await expect(page.locator("#work")).toBeInViewport();
  await expect(page.locator("[data-task-record]")).toHaveCount(4);
});

test("shared finding filters survive reload and clear within the selected facet", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled, "combined filters enhance the static facet");
  await page.goto("/findings/state/accepted/#filters?decision=reviews&finder=grace-fixture");
  const fold = page.locator("[data-more-filters]");
  const visible = page.locator("#findings-table tbody tr:visible");
  await expect(visible).toHaveCount(1);
  await expect(visible).toContainText("FND-000001");
  await expect(fold.locator("summary")).toContainText("2 active · 1 of 2 shown");
  await fold.locator("select[name=finder]").selectOption("");
  await expect(page).toHaveURL(/accepted\/#filters\?decision=reviews$/);
  await page.reload();
  await expect(fold.locator("select[name=decision]")).toHaveValue("reviews");
  await expect(visible).toHaveCount(1);
  await page.goto("/findings/state/accepted/#filters?finder=never-published");
  await expect(fold.locator("output")).toContainText("unavailable");
  await expect(visible).toHaveCount(0);
  await fold.getByRole("button",{name:"Clear combined filters"}).click();
  await expect(page).toHaveURL(/\/findings\/state\/accepted\/$/);
  await expect(visible).toHaveCount(2);
});

test("review history links to the vote, model and maintainer records without scripting", async ({page}) => {
  await page.setViewportSize({width:320,height:800});
  for (const [id,anchor,note] of [
    ["FND-000001","REV-000001","Counted this round"],
    ["FND-000002","auto-h-FND-000002","Now provisional"],
    ["FND-000005","DEC-000001","Sets the current outcome"],
  ] as const) {
    await page.goto("/findings/"+id+"/");
    const timeline = page.locator("[data-review-timeline]");
    await timeline.locator("summary").click();
    await expect(timeline).toContainText(note);
    expect(await timeline.evaluate(el=>el.scrollWidth <= el.clientWidth)).toBe(true);
    await timeline.locator('a[href="#'+anchor+'"]').first().click();
    await expect(page.locator("#"+anchor)).toBeInViewport();
  }
});

test("finding text search combines with votes and returns to a selected record", async ({page,javaScriptEnabled}) => {
  await page.setViewportSize({width:320,height:780});
  await page.goto("/findings/");
  const search = page.locator("[data-finding-search]");
  const rows = page.locator("#findings-table tbody tr:visible");
  if (!javaScriptEnabled) {
    await expect(search).toBeHidden();
    await expect(rows).toHaveCount(8);
    return;
  }
  const input = search.getByRole("searchbox");
  await input.fill("wrong input length");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("FND-000004");
  await page.locator("[data-more-filters] summary").click();
  await page.locator("#findings-filter select[name=coverage]").selectOption("pending-counted");
  await expect(page).toHaveURL(/#filters\?coverage=pending-counted&q=wrong\+input\+length$/);
  const link = rows.getByRole("link",{name:"FND-000004"});
  await link.click();
  await page.goBack();
  await expect(input).toHaveValue("wrong input length");
  await expect(link).toBeFocused();
  await input.fill("fnd-000001");
  await expect(rows).toHaveCount(0);
  await search.getByRole("button",{name:"Clear search"}).click();
  await expect(rows).toHaveCount(1);
  await expect(page).toHaveURL(/#filters\?coverage=pending-counted$/);
  await page.goto("/findings/#filters?q=a&q=b");
  await expect(rows).toHaveCount(0);
  await expect(search.getByRole("status")).toContainText("unavailable");
});

test("published task searches distinguish account and lease IDs and restore a coauthor on Back", async ({page,javaScriptEnabled}) => {
  test.skip(!javaScriptEnabled);
  await page.goto("/node/TASK-000003/#published-accounts");
  const accounts = page.getByLabel("Find a published assignment");
  const visible = page.locator(".holders li:visible");
  await accounts.fill("#9000007");
  await expect(visible).toHaveCount(1);
  await expect(visible).toContainText("grace-fixture");
  await accounts.fill("LSE-000004");
  await expect(visible).toContainText("carol-fixture");
  await accounts.fill("@carol");
  await expect(visible).toHaveCount(0);
  await page.locator("[data-task-search=accounts] [data-clear]").click();
  await expect(visible).toHaveCount(2);
  await page.goto("/node/TASK-000001/#work");
  const records = page.getByLabel("Find a published record");
  await records.fill("@grace-fixture FND-000001");
  await expect(page.locator("[data-task-record]:visible")).toHaveCount(1);
  const author = page.locator("[data-task-record] [data-person='9000007']:visible");
  await author.click();
  await page.goBack();
  await expect(records).toHaveValue("@grace-fixture FND-000001");
  await expect(author).toBeFocused();
  await expect(page).toHaveURL(/\/node\/TASK-000001\/#work$/);
});

test("a published assignment connects the profile, task and review deadline", async ({page,javaScriptEnabled}) => {
  const anchor = "#assignment-LSE-000001";
  const profile = "/people/bob-fixture/";
  const task = "/node/TASK-000001/";
  await page.goto(profile+"#leases-h");
  const assignment = page.locator(anchor);
  await expect(assignment.locator('a[href*="#assignment-"]')).toHaveAttribute("href",task+anchor);
  await assignment.getByRole("link",{name:"LSE-000001"}).click();
  await expect(page.locator("#published-accounts "+anchor)).toHaveCount(1);
  if (!javaScriptEnabled) return;
  await expect(assignment).toBeInViewport();
  await assignment.getByRole("link",{name:"LSE-000001"}).click();
  await expect(page.locator("#leases-h")).toHaveCount(1);
  await expect(assignment).toBeInViewport();
  await page.goto("/board/queue/");
  await expect(page.locator("#review-LSE-000001").getByRole("link",{name:"LSE-000001"})).toHaveAttribute("href",task+anchor);
  await page.goto(task+"#assignment-LSE-999999");
  await expect(page.locator("[data-missing-assignment]")).toBeVisible();
  await expect(page.locator("[data-missing-assignment]")).toBeFocused();
});
