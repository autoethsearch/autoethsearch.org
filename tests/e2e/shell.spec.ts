import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";

// The site shell (layouts/Base.astro, lib/nav.ts, styles/global.css): one header row with primary destinations,
// one back link on drill-down pages, a one-button theme control, no status strip, and the 1440px container
// (owner amendments 1, 4 and 6 of 2026-12-11).

// The route list of site.spec.ts, read from the file so a route added there is covered here too.
const ROUTES = [...(readFileSync(resolve(process.cwd(), "tests/e2e/site.spec.ts"), "utf8").match(/const ROUTES = \[([\s\S]*?)\];/)?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]!);

const ENTRIES: [label: string, href: string][] = [
  ["News", "/news/"], ["Board", "/board/"], ["Research", "/findings/"], ["Live", "/fleet/"], ["Leaderboard", "/leaderboards/"], ["About", "/about/"], ["Join", "/join/"],
];
// One drill-down per section and kind (full list, facet page, detail page, node page by id prefix, old About sub-page).
const DRILL_DOWNS: [route: string, label: string][] = [
  ["/findings/FND-000001/", "Findings"], ["/findings/state/intake/", "Findings"], ["/leads/LEAD-000001/", "Leads"],
  ["/board/kind/area-review/", "Board"], ["/activity/findings/", "Feed"], ["/node/TASK-000001/", "Board"], ["/node/REV-000001/", "Board"],
  ["/leaderboards/reviews/30d/", "Leaderboard"], ["/people/", "Leaderboard"], ["/people/alice-fixture/", "Leaderboard"],
  ["/learn/", "leanSPHINCS"], ["/node/SPC-profiles/", "leanSPHINCS"], ["/node/CON-merkle-tree/", "leanSPHINCS"], ["/node/PIN-R0-spec/", "leanSPHINCS"],
  ["/audit/", "About"], ["/orchestrator/", "About"], ["/data/", "About"], ["/about/independence/", "About"], ["/about/governance/", "About"], ["/about/licenses/", "About"],
];

const mainNav = (page: Page) => page.locator("body > header nav[aria-label='Main']");

test("the route list of site.spec.ts is found", () => {
  expect(ROUTES.length).toBeGreaterThan(35);
  for (const [, href] of ENTRIES) expect(ROUTES).toContain(href);
});

test("header: brand, primary destinations in order, one theme button and a compact mobile toggle", async ({ page }) => {
  for (const route of ["/", "/findings/", "/findings/FND-000001/", "/about/", "/no-such-page/"]) {
    await page.goto(route);
    const header = page.locator("body > header");
    await expect(header).toHaveCount(1);
    await expect(header.locator("nav")).toHaveCount(1);
    const links = mainNav(page).locator("[data-nav]");
    await expect(links).toHaveText(ENTRIES.map(([label]) => label));
    expect(await links.evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? a.nextElementSibling?.querySelector("a")?.getAttribute("href")))).toEqual(ENTRIES.map(([, href]) => href));
    const brand = header.locator("a.brand");
    await expect(brand).toHaveText("sphincs.review");
    await expect(brand).toHaveAttribute("href", "/");
    await expect(brand).toHaveCSS("font-weight", "700");
    expect(await brand.evaluate((el) => getComputedStyle(el).fontFamily)).toContain("DM Sans");
    await expect(header.locator("a[href]")).toHaveCount(23);
    await expect(header.locator("[data-menu-progress], [data-menu-rank]")).toHaveCount(2);
    await expect(header.locator("[data-menu-progress]:visible, [data-menu-rank]:visible")).toHaveCount(0);
    await expect(header.locator("[data-sign-in]")).toHaveAttribute("href", "/settings/");
    await expect(header.locator(".source-link")).toHaveAttribute("href", "https://github.com/autoethsearch/autoethsearch.org");
    await expect(header.locator(".nav-toggle")).toBeHidden();
    await expect(header.locator("[data-theme-toggle]")).toHaveCount(1);
    await expect(header.getByText("More", { exact: true })).toHaveCount(0);
    await expect(header.getByText("Menu", { exact: true })).toHaveCount(0);
  }
});

test("no status strip, and no protocol version, hash or key in the header or footer", async ({ page }) => {
  for (const route of ["/", "/findings/", "/status/", "/join/"]) {
    await page.goto(route);
    await expect(page.locator("[data-status-strip], .status-strip")).toHaveCount(0);
    // The header is the first thing in the page after the skip link, and main follows it directly.
    expect(await page.evaluate(() => [...document.body.children].filter((e) => e.tagName !== "SCRIPT").map((e) => e.tagName.toLowerCase()))).toEqual(["a", "header", "main", "footer"]);
    for (const part of ["body > header", "body > footer"]) {
      const text = await page.locator(part).innerText();
      expect(text, part).not.toMatch(/sha-?256|minisign|baseline/i);
      expect(text, part).not.toMatch(/\d+\.\d+\.\d+/);
      expect(text, part).not.toMatch(/[0-9a-f]{12,}/i);
    }
  }
});

test("the header is one row with a 1px rule under it at desktop width", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/findings/");
  const header = page.locator("body > header");
  await expect(header).toHaveCSS("border-bottom-width", "1px");
  const tops = await header.locator("a, button, summary").evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().height > 0).map((e) => { const r = e.getBoundingClientRect(); return Math.round(r.top + r.height / 2); }));
  expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(2);
  expect((await header.boundingBox())!.height).toBeLessThanOrEqual(83);
});

test("each of the main pages marks its own entry with aria-current=page and shows no back link", async ({ page }) => {
  for (const [label, href] of ENTRIES) {
    await page.goto(href);
    const marked = mainNav(page).locator("[data-nav][aria-current]");
    await expect(marked, href).toHaveCount(1);
    await expect(marked, href).toHaveText(label);
    await expect(marked, href).toHaveAttribute("aria-current", ["Research", "About", "Live"].includes(label) ? "true" : "page");
    await expect(page.locator("[data-back-link]"), href).toHaveCount(0);
  }
});

test("the home page marks no entry and shows no back link", async ({ page }) => {
  await page.goto("/");
  await expect(mainNav(page).locator("[data-nav][aria-current]")).toHaveCount(0);
  await expect(page.locator("[data-back-link]")).toHaveCount(0);
});

test("the current entry is marked without relying on colour: weight 600 and a 2px underline", async ({ page }) => {
  await page.goto("/board/kind/area-review/");
  const current = mainNav(page).locator("[data-nav][aria-current]");
  await expect(current).toHaveText("Board");
  await expect(current).toHaveCSS("font-weight", "600");
  await expect(current).toHaveCSS("text-decoration-line", "underline");
  await expect(current).toHaveCSS("text-decoration-thickness", "2px");
  const other = mainNav(page).locator("a:not([aria-current])").first();
  await expect(other).toHaveCSS("font-weight", "550");
  await expect(other).toHaveCSS("text-decoration-line", "none");
});

for (const [route, label] of DRILL_DOWNS) {
  test(`drill-down ${route} shows one back link to ${label} above its h1 and marks that entry`, async ({ page }) => {
    const res = await page.goto(route);
    expect(res?.status()).toBe(200);
    const section: Record<string, [string, string]> = {
      Findings: ["Research", "/findings/"], Leads: ["Research", "/leads/"],
      leanSPHINCS: ["About", "/sphincs/"], Feed: ["Live", "/activity/"],
    };
    const [parent, href] = section[label] ?? ENTRIES.find(([l]) => l === label)!;
    const back = page.locator("main [data-back-link]");
    await expect(back).toHaveCount(1);
    await expect(back).toHaveText(`← ${label}`);
    await expect(back).toHaveAttribute("href", href);
    // Above the h1, in document order and on screen.
    expect(await page.evaluate(() => {
      const b = document.querySelector("[data-back-link]")!, h = document.querySelector("h1")!;
      return !!(b.compareDocumentPosition(h) & Node.DOCUMENT_POSITION_FOLLOWING) && b.getBoundingClientRect().bottom <= h.getBoundingClientRect().top + 1;
    })).toBe(true);
    const marked = mainNav(page).locator("[data-nav][aria-current]");
    await expect(marked).toHaveCount(1);
    await expect(marked).toHaveText(parent);
    await expect(marked).toHaveAttribute("aria-current", "true");
    // Quiet: Plex Sans 15px, muted, no box.
    await expect(back).toHaveCSS("font-size", "15px");
    await expect(back).toHaveCSS("border-top-width", "0px");
    await expect(back).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  });
}

test("every route: at most one aria-current=page, at most one back link, no tab rows or sub-navigation bars", async ({ page }) => {
  const problems: string[] = [];
  for (const route of ROUTES) {
    await page.goto(route);
    const found = await page.evaluate(() => ({
      pages: [...document.querySelectorAll("[aria-current='page']")].map((e) => (e.textContent ?? "").trim()),
      backs: document.querySelectorAll("[data-back-link]").length,
      tabs: document.querySelectorAll("[role='tablist'], [role='tab'], [role='tabpanel'], .tabs, .tab-row, .tab-bar, .subnav, .sub-nav").length,
      headerMarks: document.querySelectorAll("body > header nav [data-nav][aria-current]").length,
    }));
    if (found.pages.length > 1) problems.push(`${route}: aria-current=page x${found.pages.length} (${found.pages.join(" | ")})`);
    if (found.backs > 1) problems.push(`${route}: ${found.backs} back links`);
    if (found.tabs > 0) problems.push(`${route}: ${found.tabs} tab or sub-navigation elements`);
    if (found.headerMarks !== (route === "/" ? 0 : 1)) problems.push(`${route}: ${found.headerMarks} header entries marked`);
  }
  expect(problems).toEqual([]);
});

test("footer groups the main destinations and links to the repository, feed and protocol", async ({ page }) => {
  await page.goto("/findings/FND-000001/");
  const footer = page.locator("body > footer");
  const nav = footer.locator("nav[aria-label='Footer'] a");
  await expect(footer.locator(".footer-nav .label")).toHaveText(["Research", "Live", "Community", "Project"]);
  for (const [, href] of ENTRIES) await expect(nav.and(page.locator(`[href="${href}"]`))).toHaveCount(1);
  await expect(footer.locator(".footer-nav > div").first().locator("a")).toHaveText(["Findings", "Agenda", "Questions", "Leads", "Graveyard", "Research map"]);
  await expect(footer.locator(".footer-nav > div").nth(1).locator("a")).toHaveText(["Board", "Live", "Desk", "Rel", "Feed"]);
  await expect(footer.locator(".brand")).toHaveAttribute("href", "/");
  await expect(footer.getByLabel("GitHub repository")).toHaveAttribute("href", "https://github.com/autoethsearch/autoethsearch.org");
  await expect(footer.locator("[aria-current]")).toHaveCount(0);
  await expect(footer).toContainText("MIT licensed");
  await expect(footer.locator("a[href='/activity.xml']")).toHaveText("Atom feed");
  await expect(footer.locator("a[href='/protocol.txt']")).toHaveText("Rules: the protocol");
  await expect(footer.locator("a[href='/news/']")).toHaveText("News");
  await expect(footer.locator("a[href='/fleet/#map']")).toHaveText("Research map");
  await expect(footer.locator("a[href='/how/']")).toHaveText("How it works");
  await page.goto("/about/");
  for (const region of [footer, page.locator("main")]) {
    await expect(region.locator('a[href="https://discord.gg/k5Dt4feWq4"]')).toContainText("ETH R&D Discord");
    await expect(region.locator('a[href="https://discord.com/channels/595666850260713488/1398301046085914745"]')).toContainText("#pq-general");
  }
});

test("theme follows the system until the visitor chooses an override", async ({ page, javaScriptEnabled }) => {
  const DARK = "rgb(16, 15, 28)", LIGHT = "rgb(252, 252, 255)"; // --color-paper in global.css, tokens:dark and tokens:light
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  const btn = page.locator("[data-theme-toggle]");
  const html = page.locator("html");
  await expect(btn).toHaveCount(1);
  if (!javaScriptEnabled) {
    await expect(btn).toBeHidden();
    await expect(html).toHaveCSS("background-color", LIGHT);
    return;
  }
  await expect(btn).toBeVisible();
  await expect(btn).toHaveText("Dark theme");
  await expect(html).toHaveAttribute("data-theme", "light");
  await expect(html).toHaveCSS("background-color", LIGHT);

  await btn.click();
  await expect(btn).toHaveText("Light theme");
  await expect(html).toHaveAttribute("data-theme", "dark");
  await expect(html).toHaveCSS("background-color", DARK);
  expect(await page.evaluate(() => localStorage.getItem("sphincs-theme"))).toBe("dark");

  // The choice holds on another page and after a reload, from the first paint on.
  await page.goto("/findings/");
  await expect(html).toHaveAttribute("data-theme", "dark");
  await expect(btn).toHaveText("Light theme");
  await page.reload();
  await expect(html).toHaveCSS("background-color", DARK);

  await btn.click();
  await expect(btn).toHaveText("Dark theme");
  await expect(html).toHaveAttribute("data-theme", "light");
  await expect(html).toHaveCSS("background-color", LIGHT);
  expect(await page.evaluate(() => localStorage.getItem("sphincs-theme"))).toBe("light");

  // A value stored by the old three-way control.
  await page.evaluate(() => localStorage.setItem("sphincs-theme", "system"));
  await page.reload();
  await expect(html).toHaveAttribute("data-theme", "light");
  await expect(btn).toHaveText("Dark theme");
  await page.emulateMedia({ colorScheme: "dark" });
  await page.reload();
  await expect(html).toHaveAttribute("data-theme", "dark");
  await expect(btn).toHaveText("Light theme");
});

test("no flash of the wrong theme: the stored theme is set before the body is parsed", async ({ page, javaScriptEnabled }) => {
  test.skip(!javaScriptEnabled, "the stored theme needs JS");
  await page.addInitScript(() => { try { localStorage.setItem("sphincs-theme", "light"); } catch { /* opaque origin before navigation */ } });
  await page.goto("/");
  // theme.js is a blocking script in <head>, ahead of every deferred script.
  const scripts = await page.locator("head script").evaluateAll((els) => els.map((s) => ({ src: s.getAttribute("src"), blocking: !s.hasAttribute("defer") && !s.hasAttribute("async") })));
  expect(scripts[0]).toEqual({ src: "/js/theme.js", blocking: true });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});

test("the container is 1360px of content at a 1920px window, shared by header, main and footer", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto("/findings/");
  const boxes = await page.evaluate(() => [...document.querySelectorAll("body > header > .wrap, main.wrap, body > footer > .wrap")].map((el) => {
    const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
    return { width: r.width, left: r.left + parseFloat(cs.paddingLeft), content: r.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight), maxWidth: cs.maxWidth };
  }));
  expect(boxes).toHaveLength(3);
  for (const b of boxes) expect(b).toEqual({ width: 1440, left: 280, content: 1360, maxWidth: "1440px" });
  // Phones: 20px side padding.
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.locator("main.wrap").evaluate((el) => [getComputedStyle(el).paddingLeft, getComputedStyle(el).paddingRight])).toEqual(["20px", "20px"]);
});

test("the header is plain links: it works with JavaScript off and by keyboard", async ({ page, javaScriptEnabled }) => {
  await page.goto("/");
  if (!javaScriptEnabled) await expect(page.locator("[data-theme-toggle]")).toBeHidden();
  await mainNav(page).locator("summary[data-nav=about]").click();
  await mainNav(page).locator('a[href="/about/"]').click();
  await expect(page).toHaveURL(/\/about\/$/);
  await expect(mainNav(page).locator("a[aria-current='page'] strong")).toHaveText("What's this?");
  await mainNav(page).getByRole("link", { name: "Leaderboard", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/leaderboards\/$/);
  await page.locator("body > header a.brand").click();
  await expect(page).toHaveURL(/\/$/);
  expect(await page.locator("head script[src='/js/menu.js']").count()).toBe(0);
});

test("phone header: all primary destinations in four rows, targets at least 44px tall, no sideways scroll", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const route of ["/", "/findings/FND-000001/"]) {
    await page.goto(route);
    const menu = page.locator(".nav-toggle");
    if (await menu.isVisible()) {
      await expect(mainNav(page)).toBeHidden();
      await menu.click();
      await expect(menu).toHaveAttribute("aria-expanded", "true");
    }
    const boxes = await mainNav(page).locator("[data-nav]").evaluateAll((as) => as.map((a) => { const r = a.getBoundingClientRect(); return { top: Math.round(r.top), left: r.left, right: r.right, height: r.height, width: r.width }; }));
    expect(boxes).toHaveLength(7);
    for (const b of boxes) {
      expect(b.height).toBeGreaterThanOrEqual(44);
      expect(b.width).toBeGreaterThanOrEqual(44); // a short entry ("Join", "Board") is a full target too
      expect(b.left).toBeGreaterThanOrEqual(0);
      expect(b.right).toBeLessThanOrEqual(390);
    }
    expect(new Set(boxes.map((b) => b.top)).size).toBeLessThanOrEqual(4);
    expect((await page.locator("body > header a.brand").boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  }
  // The back link and the footer links are 44px targets too.
  expect((await page.locator("[data-back-link]").boundingBox())!.height).toBeGreaterThanOrEqual(44);
  for (const b of await page.locator("body > footer a").evaluateAll((as) => as.map((a) => { const r = a.getBoundingClientRect(); return { text: (a.textContent ?? "").trim(), width: r.width, height: r.height }; }))) {
    expect(b.height, b.text).toBeGreaterThanOrEqual(44);
    expect(b.width, b.text).toBeGreaterThanOrEqual(44);
  }
});

test("narrow phones: header and footer entries stay 44px targets at 360 and 320px, and nothing scrolls sideways", async ({ page }) => {
  for (const width of [360, 320]) {
    await page.setViewportSize({ width, height: 740 });
    await page.goto("/join/");
    if (await page.locator(".nav-toggle").isVisible()) await page.locator(".nav-toggle").click();
    for (const b of await page.locator("body > header nav [data-nav], body > footer nav a").evaluateAll((as) => as.map((a) => { const r = a.getBoundingClientRect(); return { text: (a.textContent ?? "").trim(), width: r.width, height: r.height, right: r.right }; }))) {
      expect(b.width, `${b.text} at ${width}px`).toBeGreaterThanOrEqual(44);
      expect(b.height, `${b.text} at ${width}px`).toBeGreaterThanOrEqual(44);
      expect(b.right, `${b.text} at ${width}px`).toBeLessThanOrEqual(width);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
});

test("the three fonts of the first screen are preloaded from this origin, ahead of the stylesheets", async ({ page, request }) => {
  await page.goto("/");
  const preloads = await page.locator("head link[rel='preload'][as='font']").evaluateAll((ls) => ls.map((l) => ({
    href: l.getAttribute("href") ?? "", type: l.getAttribute("type"), crossorigin: l.hasAttribute("crossorigin"),
    beforeCss: !!(l.compareDocumentPosition(document.querySelector("head link[rel='stylesheet']")!) & Node.DOCUMENT_POSITION_FOLLOWING),
  })));
  expect(preloads.map((p) => p.href.replace(/^.*\/|\.[A-Za-z0-9_-]+\.woff2$/g, ""))).toEqual(["dm-sans", "instrument-serif-italic", "ibm-plex-mono-latin-400-normal"]);
  for (const p of preloads) {
    // Same origin (the CSP allows font-src 'self' only), WOFF2, and marked crossorigin, or the browser fetches it twice.
    expect(p.href).toMatch(/^\/_astro\/[^/]+\.woff2$/);
    expect(p).toMatchObject({ type: "font/woff2", crossorigin: true, beforeCss: true });
    expect((await request.get(p.href)).status()).toBe(200);
  }
  // Each preloaded file is one the stylesheets ask for: a preload that no @font-face uses would be fetched for nothing.
  const sheets = await page.locator("head link[rel='stylesheet']").evaluateAll((ls) => ls.map((l) => l.getAttribute("href")!));
  const css = (await Promise.all(sheets.map(async (href) => (await request.get(href)).text()))).join("\n");
  for (const p of preloads) expect(css, p.href).toContain(p.href);
});

test("first visit follows a dark device, changing the device updates only system mode", async ({ page, javaScriptEnabled }) => {
  const root = page.locator("html");
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  await expect(root).toHaveCSS("background-color", "rgb(16, 15, 28)");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(root).toHaveCSS("background-color", "rgb(252, 252, 255)");
  if (!javaScriptEnabled) return;
  await page.locator("[data-theme-toggle]").click();
  await page.emulateMedia({ colorScheme: "dark" });
  await page.emulateMedia({ colorScheme: "light" });
  await expect(root).toHaveAttribute("data-theme","dark");
  await page.getByRole("button", {name: "Use system theme"}).click();
  await expect(root).toHaveAttribute("data-theme","light");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(root).toHaveAttribute("data-theme","dark");
});

test("system appearance and the theme control work when storage is blocked", async ({ page, javaScriptEnabled }) => {
  test.skip(!javaScriptEnabled);
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", { get() { throw new Error("storage disabled"); } });
  });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  const html = page.locator("html");
  const reset = page.getByRole("button", { name: "Use system theme" });
  await expect(html).toHaveAttribute("data-theme", "dark");
  await expect(reset).toBeHidden();
  await page.locator("[data-theme-toggle]").click();
  await expect(html).toHaveAttribute("data-theme", "light");
  await reset.click();
  await expect(html).toHaveAttribute("data-theme", "dark");
  await expect(reset).toBeHidden();
});

test("Live opens with the keyboard and links to all four work views", async ({ page, javaScriptEnabled }) => {
  await page.goto("/");
  const live = mainNav(page).locator("[data-group=live]");
  const toggle = live.locator("summary");
  await toggle.focus();
  await page.keyboard.press("Enter");
  await expect(live.locator("a").first()).toBeVisible();
  expect(await live.locator("a").evaluateAll(links => links.map(link => link.getAttribute("href"))))
    .toEqual(["/fleet/", "/desk/", "/rel/", "/activity/"]);
  await page.keyboard.press("Tab");
  await expect(live.locator("a").first()).toBeFocused();
  if (javaScriptEnabled) {
    await page.keyboard.press("Escape");
    await expect(toggle).toBeFocused();
    await expect(live.locator("a").first()).toBeHidden();
    await toggle.click();
    await page.locator(".sphinx-art").click();
    await expect(live.locator("a").first()).toBeHidden();
  }
  await page.setViewportSize({ width: 320, height: 720 });
  if (javaScriptEnabled) {
    await page.locator(".nav-toggle").click();
    await toggle.click();
  }
  await live.locator("a[href='/desk/']").click();
  await expect(page).toHaveURL(/\/desk\/$/);
});

test("mobile Live menu leaves adjacent links reachable on the first tap", async ({browser, javaScriptEnabled}) => {
  const page = await browser.newPage({ viewport: { width: 375, height: 812 }, hasTouch: true, javaScriptEnabled });
  try {
    for (const id of ["board","leaderboard","join"]) {
      await page.goto("/");
      if (javaScriptEnabled) await page.locator(".nav-toggle").tap();
      await page.locator("[data-group=live] summary").tap();
      const link = page.locator(`[data-nav="${id}"]`);
      const href = await link.getAttribute("href");
      await link.tap();
      await expect(page).toHaveURL(new URL(href!,page.url()).href);
    }
  } finally { await page.context().close(); }
});

test("Research and About open one at a time and link directly to each destination", async ({ page }) => {
  for (const width of [1440, 1000, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/");
    const toggle = page.locator(".nav-toggle");
    if (await toggle.isVisible()) await toggle.click();
    for (const [name, labels] of Object.entries({
      research: ["Findings", "Agenda", "Questions", "Leads", "Graveyard"],
      about: ["What's this?", "What's leanSPHINCS?", "How it works", "Source versions", "Status"],
    })) {
      const group = mainNav(page).locator(`[data-group="${name}"]`);
      await group.locator("summary").click();
      await expect(mainNav(page).locator("details[open]")).toHaveCount(1);
      await expect(group.locator("a strong")).toHaveText(labels);
      for (const link of await group.locator("a").all()) {
        const box = (await link.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(width);
        expect(box.height).toBeGreaterThanOrEqual(44);
      }
    }
    await mainNav(page).locator('a[href="/sphincs/"]').click();
    await expect(page).toHaveURL(/\/sphincs\/$/);
    await expect(page.locator("[data-back-link]")).toHaveCount(0);
  }
});
