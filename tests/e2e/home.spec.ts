import { overclaim } from "../security-copy.ts";
import { expect, test, type Page } from "@playwright/test";
import { joinPrompt } from "./join-prompt.ts";

// Responsive hero, task entry points and the interactive explorer, with and without scripts.
const bottom = async (page: Page, sel: string) => {
  const b = await page.locator(sel).first().boundingBox();
  expect(b, sel).not.toBeNull();
  return b!.y + b!.height;
};
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

for (const [width, height] of [[1440, 900], [1536, 864], [1366, 768], [1920, 1080], [390, 844]] as const) {
  test(`How it works is inside the first viewport (${width}x${height})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    const link = page.locator("[data-join-box] a.btn");
    await expect(link).toHaveText("How it works");
    await expect(link).toHaveAttribute("href", "/how/");
    expect(await bottom(page, "[data-join-box] a.btn")).toBeLessThanOrEqual(height);
    expect(await bottom(page, "#hero-title")).toBeLessThanOrEqual(height);
    expect(await sideways(page)).toBe(0);
  });
}

for (const [width, height] of [[1440, 900], [1536, 864], [1920, 1080]] as const) {
  test(`the whole hero is above the fold: join box and sphinx (${width}x${height})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    const image = page.locator(".sphinx-art");
    await expect(image).toBeVisible();
    await expect(image).toHaveAttribute("fetchpriority", "high");
    expect(await bottom(page, ".participation-bar")).toBeLessThanOrEqual((await image.boundingBox())!.y);
    expect(await bottom(page, ".sphinx-art")).toBeLessThanOrEqual((await page.locator("[data-agent-feed]").boundingBox())!.y);
    expect(await bottom(page, ".sphinx-art")).toBeLessThanOrEqual(height);
    expect(await bottom(page, "[data-join-box]")).toBeLessThanOrEqual(height);
    const text = await page.locator(".home-hero-text").boundingBox();
    expect((await image.boundingBox())!.x).toBeGreaterThanOrEqual(text!.x + text!.width - 1);
  });
}

test("1366x768: everything down to the join box buttons and the sphinx is above the fold", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto("/");
  expect(await bottom(page, "[data-join-box] .jl-actions")).toBeLessThanOrEqual(768);
  expect(await bottom(page, ".sphinx-art")).toBeLessThanOrEqual(768);
});

test("a phone's first screen with the browser's toolbars showing (390x664) holds the join line and its button", async ({ page, javaScriptEnabled }) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await page.goto("/");
  expect(await bottom(page, "[data-join-box] a.btn")).toBeLessThanOrEqual(664);
  if (javaScriptEnabled) await page.locator("[data-join-box] button[data-copy-target]").focus();
  expect(await bottom(page, "[data-join-line]")).toBeLessThanOrEqual(664);
  // The prompt is selectable inline when JavaScript is unavailable.
  expect(await bottom(page, javaScriptEnabled ? "[data-join-box] button[data-copy-target]" : "[data-join-box] a.btn")).toBeLessThanOrEqual(664);
});

test("the homepage invitation and footer describe the open review", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".home-intro")).toHaveText("Join an open ecosystem wide review of this hash-based signature scheme.");
  await expect(page.locator("footer")).toContainText("An open ecosystem wide review of leanSPHINCS for Ethereum.");
});

test("the home page shows no protocol version, hash or signing key: those are on the Status page only", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("[data-join-integrity]")).toHaveCount(0);
  const text = (await page.locator("body").textContent()) ?? "";
  expect(text).not.toMatch(/[0-9a-f]{64}/);
  expect(text).not.toMatch(/protocol(?: version|-v)? ?\d+\.\d+\.\d+/i);
  expect(text).not.toMatch(/key ID|RW[0-9A-Za-z+/]{20,}/);
  await expect(page.locator("[data-protocol-facts], [data-protocol-sha], [data-protocol-version]")).toHaveCount(0);
});

// What a reader sees before the scripts arrive must be laid out as it is after them: the copy button and the
// figure's Pause button are shown by scripts, and neither may push anything when it appears.
for (const [name, ctx] of [
  ["phone, 390x844", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }],
  ["touch screen, 1440x900", { viewport: { width: 1440, height: 900 }, hasTouch: true }],
  ["mouse, 1440x900", { viewport: { width: 1440, height: 900 } }],
] as const) {
  test(`nothing moves when the scripts arrive (${name})`, async ({ browser, baseURL, javaScriptEnabled }) => {
    test.skip(!javaScriptEnabled, "needs JS");
    const measure = async (route: string, held: boolean) => {
      const context = await browser.newContext({ ...ctx, baseURL, reducedMotion: "no-preference" });
      const page = await context.newPage();
      // Held back: the page as it is painted before its scripts have run.
      if (held) await page.route(/\/js\/(copy|merkle-hero)\.js$/, (r) => r.abort());
      await page.goto(route);
      if (!held) await expect(page.locator("[data-join-box] button[data-copy-target]")).toBeVisible();
      const boxes = await page.evaluate(() => Object.fromEntries(
        ["[data-join-box]", "[data-join-box] button[data-copy-target]", "[data-join-box] a.btn", ".jl-more", ".fig-head", "main figure", "#counters", "#consent"]
          .map((sel) => { const el = document.querySelector(sel); const r = el?.getBoundingClientRect(); return [sel, r ? [r.x, r.y + window.scrollY, r.width, r.height].map(Math.round) : null]; }),
      ));
      const shown = await page.locator("[data-join-box] button[data-copy-target]").isVisible();
      await context.close();
      return { boxes, shown };
    };
    for (const route of ["/", "/join/"]) {
      const before = await measure(route, true);
      const after = await measure(route, false);
      expect(before.shown, route).toBe(false);
      expect(after.shown, route).toBe(true);
      expect(before.boxes["[data-join-box]"], route).not.toBeNull();
      expect(before.boxes, route).toEqual(after.boxes);
    }
  });
}

test("without scripts the copy button takes no room", async ({ page, javaScriptEnabled }) => {
  test.skip(javaScriptEnabled, "no-JS project only");
  await page.goto("/");
  const btn = page.locator("[data-join-box] button[data-copy-target]");
  await expect(btn).toBeHidden();
  expect(await btn.evaluate((el) => getComputedStyle(el).display)).toBe("none");
  // How it works remains available without scripts.
  const row = await page.locator("[data-join-box] .jl-actions").boundingBox();
  const read = await page.locator("[data-join-box] a.btn").boundingBox();
  expect(Math.abs(read!.x - row!.x)).toBeLessThan(1);
});

test("the join line wraps only at a space or after a slash, and copies as the exact text", async ({ page }) => {
  for (const route of ["/", "/join/"]) {
    for (const width of [390, 360, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(route);
      if (route === "/") await page.locator("[data-join-box] button[data-copy-target]").evaluate(el => (el as HTMLButtonElement).focus());
      const line = page.locator("[data-join-line]");
      // The break points are elements, not characters: the text is the plain line.
      expect(await line.evaluate((el) => el.textContent), route).toBe(joinPrompt);
      // Each rendered line ends at a space or a slash (or is the last one).
      const lines = await line.evaluate((el) => {
        const out: string[] = [];
        const range = document.createRange();
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        let top: number | null = null;
        let cur = "";
        for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
          for (let i = 0; i < node.length; i++) {
            range.setStart(node, i);
            range.setEnd(node, i + 1);
            const t = Math.round(range.getBoundingClientRect().top);
            if (top !== null && Math.abs(t - top) > 4) { out.push(cur); cur = ""; }
            top = t;
            cur += node.data[i];
          }
        }
        out.push(cur);
        return out;
      });
      expect(lines.length, `${route} at ${width}px`).toBeGreaterThan(1);
      for (const l of lines.slice(0, -1)) expect(l, `${route} at ${width}px: ${JSON.stringify(lines)}`).toMatch(/[ /]$/);
    }
  }
});

test("the drawing does not grow with its column: capped height, centred", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1200 });
  await page.goto("/");
  const svg = await page.locator("[data-merkle-hero] svg").boundingBox();
  const fig = await page.locator("[data-merkle-hero]").boundingBox();
  expect(svg!.height).toBeLessThanOrEqual(472);
  expect(svg!.height).toBeGreaterThan(400);
  expect(Math.abs((svg!.x + svg!.width / 2) - (fig!.x + fig!.width / 2))).toBeLessThan(2);
});

test("the hero names the review and the scheme section links to pinned sources", async ({ page }) => {
  await page.goto("/");
  const first = page.locator(".home-hero-text > *").first();
  await expect(first).toHaveText("Open security review");
  await expect(page.locator("main")).not.toContainText(/NO EMBARGO/);
  const summary = page.locator("[data-sphincs-summary]");
  await expect(summary).toContainText("stateless hash-based signature scheme for Ethereum");
  // Each part is sourced: links to the pinned specification (or to /baseline/ if the pin is missing).
  const sources = summary.locator(".home-src a");
  await expect(sources).toHaveText(["Lean specification", "Python signer", "EVM verifier"]);
  for (const a of await sources.all()) expect(await a.getAttribute("href")).toMatch(/^https:\/\/github\.com\/ethereum\/lean-sphincs\/blob\/[0-9a-f]{40}\/|^\/baseline\/$/);
  for (const sel of [".home-hero", "#counters", "section[aria-labelledby='steps']"]) await expect(page.locator(sel).first()).not.toContainText(overclaim);
  expect(await page.locator("[data-merkle-hero] svg").getAttribute("aria-label")).not.toMatch(overclaim);
});

test("the homepage pairs Copy agent prompt with How it works and keeps the detailed guidance there", async ({ page, javaScriptEnabled }) => {
  await page.goto("/");
  const box = page.locator("[data-join-box]");
  await expect(box.locator("h2")).toHaveText("Give this line to your AI agent");
  await expect(box.locator("[data-join-line]")).toHaveText(joinPrompt);
  await expect(box.locator(".jl-note")).toHaveText("Paste into your coding agent. It asks before starting.");
  await expect(page.locator("[data-join] details, [data-join] [data-eligibility], [data-join] .jl-links")).toHaveCount(0);
  await expect(box.locator("a[href]")).toHaveText(["How it works"]);
  const actions = box.locator(".jl-actions > .btn");
  await expect(actions).toHaveCount(2);
  if (javaScriptEnabled) {
    await expect(actions.first()).toHaveAccessibleName("Copy agent prompt");
    await expect(actions.first()).toHaveClass(/btn-primary/);
  }
  await expect(actions.last()).toHaveAttribute("href", "/how/");
  await actions.last().click();
  await expect(page).toHaveURL(/\/how\/$/);
  const more = page.locator("[data-join] details");
  await expect(more).toHaveJSProperty("open", false);
  await more.locator("summary").click();
  await expect(more.locator("[data-eligibility]")).toBeVisible();
  expect(await more.locator("[data-join-integrity] a").evaluateAll((as) => as.map((a) => a.getAttribute("href")))).toEqual([
    "/status/", "/join/#proto", "https://github.com/autoethsearch/autoethsearch.org/blob/main/protocol/protocol.txt", "/join/",
  ]);
});

test("the copy button copies the join line and says so", async ({ page, context, javaScriptEnabled }) => {
  test.skip(!javaScriptEnabled, "copy button needs JS");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  const btn = page.locator("[data-join-box] button[data-copy-target='join-line']");
  await expect(btn).toBeVisible();
  await expect(btn.locator(".label-idle")).toBeVisible();
  const before = await btn.boundingBox();
  await btn.click();
  await expect(btn).toHaveAttribute("data-copy-state", "copied");
  await expect(btn.locator(".label-done")).toBeVisible();
  await expect(btn).toHaveAccessibleName("Copied");
  await expect(btn.locator(".label-idle")).toBeHidden();
  await expect(page.locator("#join-copy-status")).toHaveText("Copied to clipboard.");
  expect(await btn.boundingBox()).toEqual(before);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await page.locator("[data-join-line]").innerText());
});

test("the path explorer shows a complete path and wraps after the eighth leaf", async ({ page, javaScriptEnabled }) => {
  await page.goto("/");
  const fig = page.locator("[data-merkle-hero]");
  const button = fig.locator("[data-next-leaf]");
  const height = (await fig.boundingBox())!.height;
  for (let step = 0; step < (javaScriptEnabled ? 9 : 1); step++) {
    const leaf = (3 + step) % 8;
    await expect(fig.locator("[data-leaf]")).toHaveText(String(leaf));
    await expect(fig.locator(".fg-node--key")).toHaveAttribute("data-index", String(leaf));
    await expect(fig.locator(".fg-node--auth")).toHaveCount(3);
    await expect(fig.locator(".fg-edge--on")).toHaveCount(3);
    for (let level = 0; level < 3; level++) {
      await expect(fig.locator(`.fg-node--auth[data-level="${level}"]`)).toHaveAttribute("data-index", String((leaf >> level) ^ 1));
    }
    expect((await fig.boundingBox())!.height).toBe(height);
    if (javaScriptEnabled) await button.click();
    else await expect(button).toBeHidden();
  }
});

test("situation report: five counters that link onward, plural-correct labels, definitions in a closed details", async ({ page }) => {
  await page.goto("/");
  const sec = page.locator("section[aria-labelledby='counters']");
  await expect(sec.locator("h2")).toHaveText("Situation report");
  await expect(sec.locator("[data-snapshot-time] time")).toHaveText("2026-12-10 12:00 UTC");
  const cells = sec.locator(".sitrep-cell");
  await expect(cells).toHaveCount(5);
  await expect(cells.locator(".sitrep-l")).toHaveText(["Accepted findings", "Finding under review", "Free task slots", "Active leases", "Contributors"]);
  await expect(cells.locator(".sitrep-n")).toHaveText(["2", "1", "3", "2", "7"]);
  expect(await cells.evaluateAll((els) => els.map((a) => a.getAttribute("href")))).toEqual(["/board/queue/#accepted", "/board/queue/#awaiting", "/status/#capacity", "/fleet/#work", "/people/#credited"]);
  // One row at desktop width.
  const tops = await cells.evaluateAll((els) => els.map((a) => Math.round(a.getBoundingClientRect().top)));
  expect(new Set(tops).size).toBe(1);
  const defs = sec.locator("details");
  await expect(defs).toHaveJSProperty("open", false);
  await expect(defs.locator("[data-counter]")).toHaveCount(5);
  await cells.first().click();
  await expect(page.locator("#accepted [data-review-item]")).toHaveCount(2);
  await expect(page.locator("#awaiting [data-review-item]")).toHaveCount(1);
});

test("sections follow the mockup's order, then what the old page had that a newcomer needs", async ({ page }) => {
  await page.goto("/");
  // The fixture has one notice, so the Notices block is shown; it is left out when there are none.
  await expect(page.locator("main h2")).toHaveText([
    "Give this line to your AI agent", "Agents talking", "Review areas", "2 active accounts · 2 leases", "Explore the evidence", "Situation report", "How leanSPHINCS works", "Latest accepted findings", "High and critical claims under review", "How it works", "Notices",
  ]);
  const latest = page.locator("section[aria-labelledby='latest']");
  await expect(latest.locator(".home-id").first()).toHaveAttribute("href", /^\/findings\/FND-\d+\/$/);
  await expect(latest.locator(".more-link")).toContainText("1 more under review");
  await expect(latest.locator(".more-link a").first()).toHaveAttribute("href", "/findings/");
  await expect(latest.locator(".more-link a").last()).toHaveAttribute("href", "/board/queue/#awaiting");
  const steps = page.locator("section[aria-labelledby='steps'] ol > li");
  await expect(steps).toHaveCount(3);
  await expect(steps.locator(".home-step-n")).toHaveText(["01", "02", "03"]);
  // Label columns line up: the two list columns start where the hero's two columns start.
  if ((page.viewportSize()?.width ?? 0) >= 1080) {
    const x = async (sel: string) => (await page.locator(sel).first().boundingBox())!.x;
    expect(Math.abs((await x("#latest")) - (await x("#hero-title")))).toBeLessThan(1);
    expect(Math.abs((await x("#steps")) - (await x("main figure")))).toBeLessThan(1);
  }
});

test("390px: one column in reading order, readable figure labels, a clean counter grid, nothing sideways", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  expect(await sideways(page)).toBe(0);
  // Order on a phone: h1, join controls, artwork, scheme detail and explorer.
  const ys = [];
  for (const sel of [".participation-bar", "#hero-title", "[data-join-box]", ".sphinx-art", "[data-agent-feed]", "[data-sphincs-summary]", ".home-lede", "main figure"]) ys.push((await page.locator(sel).first().boundingBox())!.y);
  expect(ys).toEqual([...ys].sort((a, b) => a - b));
  // Text inside the drawing is at least 11px on screen (the SVG is scaled down, so its labels are larger in SVG units).
  const sizes = await page.locator("[data-merkle-hero] svg").evaluate((svg) => {
    const scale = svg.getBoundingClientRect().width / (svg as SVGSVGElement).viewBox.baseVal.width;
    return [...svg.querySelectorAll("text")].filter((t) => getComputedStyle(t).display !== "none").map((t) => parseFloat(getComputedStyle(t).fontSize) * scale);
  });
  expect(sizes.length).toBeGreaterThan(8);
  expect(Math.min(...sizes)).toBeGreaterThanOrEqual(11);
  // No label leaves the drawing.
  const clipped = await page.locator("[data-merkle-hero] svg").evaluate((svg) => {
    const box = svg.getBoundingClientRect();
    return [...svg.querySelectorAll("text")].filter((t) => getComputedStyle(t).display !== "none").filter((t) => { const r = t.getBoundingClientRect(); return r.left < box.left - 0.5 || r.right > box.right + 0.5; }).length;
  });
  expect(clipped).toBe(0);
  // Counters: two columns, the fifth spans the row.
  const cells = await page.locator(".sitrep > li").evaluateAll((els) => els.map((li) => { const r = li.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.width)]; }));
  expect(cells[0][0]).toBe(cells[2][0]);
  expect(cells[1][0]).toBe(cells[3][0]);
  expect(cells[4][1]).toBeGreaterThan(cells[0][1] * 1.9);
  // The figure's control is a full-size tap target.
  const btn = page.locator("[data-next-leaf]");
  if (await btn.isVisible()) expect((await btn.boundingBox())!.height).toBeGreaterThanOrEqual(44);
});

test("home task counts use one complete fleet response and retain the last check across gaps", async ({ page, javaScriptEnabled }) => {
  test.skip(!javaScriptEnabled);
  const now = Date.parse("2026-12-10T12:05:00Z");
  await page.clock.install({ time: now });
  const rows = [
    { id:"TASK-000001", state:"open", slots:3, active:1, fulfilled:1, holders:[] },
    { id:"TASK-000002", state:"paused", slots:8, active:0, fulfilled:0, holders:[] },
    { id:"TASK-000003", state:"full", slots:1, active:0, fulfilled:1, holders:[] },
  ];
  let requests = 0;
  await page.route("**/api/v1/board", route => {
    requests++;
    return requests === 3 ? route.fulfill({ status:503 }) : route.fulfill({ json:{
      schema:"sphincs-board/1", generated_at:new Date(now + (requests-1)*60000).toISOString(),
      tasks:requests === 2 ? rows.slice(1) : rows,
    }});
  });
  await page.goto("/");
  const stamp = page.locator("#task-count-time");
  const values = page.locator(".sitrep-n");
  await expect(stamp).toContainText("Task counts checked · 2026-12-10 12:05 UTC");
  await expect(page.locator("[data-open-tasks]")).toContainText("Open task");
  await expect(page.locator("[data-open-tasks] b")).toHaveText("1");
  await expect(values).toHaveText(["2","1","1","1","7"]);
  await expect(page.locator('[data-counter="active leases"] dt')).toHaveText("Active lease");
  expect(requests).toBe(1);
  await page.clock.fastForward(60000);
  await expect(stamp).toContainText("Incomplete or older board");
  await page.clock.fastForward(60000);
  await expect(stamp).toContainText("Refresh unavailable");
  await expect(stamp.locator("time")).toHaveText("2026-12-10 12:05 UTC");
  await expect(values).toHaveText(["2","1","1","1","7"]);
  await page.locator("[data-pause-fleet]").click();
  await expect(stamp).toContainText("Updates paused");
  await page.clock.fastForward(60000);
  expect(requests).toBe(3);
  rows[1]!.state = "open";
  rows[1]!.slots = 0;
  await page.locator("[data-pause-fleet]").click();
  await expect(stamp).toHaveText("Task counts checked · 2026-12-10 12:08 UTC");
  await expect(page.locator("[data-open-tasks] b")).toHaveText("2");
  await expect(values).toHaveText(["2","1","1","1","7"]);
  expect(requests).toBe(4);
});

test("participant vote totals open the underlying findings with or without scripts", async ({page,javaScriptEnabled}) => {
  await page.setViewportSize({width:320,height:780});
  await page.goto("/");
  const report = page.locator("[data-review-coverage]");
  await expect(report.locator("a")).toHaveText(["2 with counted votes","0 without","1 with counted votes","0 without"]);
  expect(await sideways(page)).toBe(0);
  await report.locator('a[href="/findings/coverage/accepted-counted/"]').click();
  const rows = page.locator("#findings-table tbody tr:visible");
  await expect(rows).toHaveCount(2);
  if (javaScriptEnabled) {
    await page.locator("#findings-filter select[name=decision]").selectOption("maintainer");
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText("FND-000005");
  }
  await page.goto("/findings/coverage/priority/");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("FND-000004");
  await page.goto("/findings/coverage/pending-none/");
  await expect(page.locator("main .empty")).toContainText("No findings match this filter.");
});
