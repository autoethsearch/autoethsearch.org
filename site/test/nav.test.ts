// The header and footer use one destination table.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { NAV, backLinkFor, currentFor, entryFor, isEntryPage } from "../src/lib/nav.ts";

// The e2e route list, read from the spec so a route added there is checked here too.
const spec = readFileSync(join(__dirname, "../../tests/e2e/site.spec.ts"), "utf8");
const ROUTES = [...(spec.match(/const ROUTES = \[([\s\S]*?)\];/)?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]!);

describe("navigation table", () => {
  it("has the primary destinations in header order", () => {
    expect(NAV.map((e) => e.label)).toEqual(["News", "Board", "Research", "Live", "Leaderboard", "About", "Join"]);
    expect(NAV.map((e) => e.href)).toEqual(["/news/", "/board/", "/findings/", "/fleet/", "/leaderboards/", "/about/", "/join/"]);
    expect(new Set(NAV.map((e) => e.id)).size).toBe(7);
  });

  it("maps the main entry pages to themselves, with no back link", () => {
    for (const e of NAV) {
      expect(entryFor(e.href)?.id, e.href).toBe(e.id);
      expect(isEntryPage(e.href), e.href).toBe(true);
      expect(backLinkFor(e.href), e.href).toBeNull();
      expect(currentFor(e.href, e), e.href).toBe("page");
      for (const other of NAV.filter((o) => o.id !== e.id)) expect(currentFor(e.href, other), `${e.href} vs ${other.id}`).toBeUndefined();
    }
  });

  it("gives the home page and the 404 page no entry and no back link", () => {
    for (const p of ["/", "", "/index.html", "/404/", "/404.html", "/no-such-page/"]) {
      expect(entryFor(p), p).toBeNull();
      expect(backLinkFor(p), p).toBeNull();
      for (const e of NAV) expect(currentFor(p, e), p).toBeUndefined();
    }
  });

  it("finds the e2e route list", () => {
    expect(ROUTES.length).toBeGreaterThan(35);
    expect(ROUTES).toContain("/");
    expect(ROUTES).toContain("/node/TASK-000001/");
  });

  it("maps every e2e route except the home page to an entry", () => {
    for (const route of ROUTES.filter((r) => r !== "/")) expect(entryFor(route), route).not.toBeNull();
  });

  it("marks exactly one header entry on every e2e route except the home page", () => {
    for (const route of ROUTES.filter((r) => r !== "/")) {
      const marks = NAV.map((e) => currentFor(route, e)).filter((m) => m !== undefined);
      expect(marks, route).toHaveLength(1);
      expect(marks[0], route).toBe(isEntryPage(route) ? "page" : "true");
      expect(backLinkFor(route) === null, route).toBe(isEntryPage(route));
    }
  });

  it("links directly to each menu destination and back to the relevant collection", () => {
    for (const e of NAV) for (const view of e.views ?? []) {
      expect(entryFor(view.href)?.id).toBe(e.id);
      expect(backLinkFor(view.href)).toBeNull();
      expect(currentFor(view.href, e)).toBe("page");
    }
    expect(backLinkFor("/node/GRV-000001/")?.href).toBe("/graveyard/");
    expect(backLinkFor("/leads/LEAD-000001/")?.href).toBe("/leads/");
    expect(backLinkFor("/questions/QST-000001/")?.href).toBe("/questions/");
    expect(backLinkFor("/sphincs/changes/")?.href).toBe("/sphincs/");
  });

  it("sends each drill-down to its section", () => {
    const cases: Record<string, string> = {
      "/findings/FND-000001/": "research", "/findings/state/intake/": "research", "/questions/QST-000001/": "research",
      "/leads/LEAD-000001/": "research",
      "/board/kind/area-review/": "board", "/activity/findings/": "live", "/news/finding/": "news",
      "/leaderboards/reviews/30d/": "leaderboard", "/people/": "leaderboard", "/people/alice-fixture/": "leaderboard",
      "/learn/": "about",
      "/about/independence/": "about", "/about/governance/": "about", "/about/licenses/": "about", "/notices/": "about",
      "/notices/NOT-000001/": "about", "/audit/": "about", "/audit/op/claim/": "about", "/orchestrator/": "about", "/data/": "about",
    };
    for (const [path, id] of Object.entries(cases)) {
      expect(entryFor(path)?.id, path).toBe(id);
      expect(backLinkFor(path)?.id, path).toBe(id);
    }
  });

  it("sends node pages by id prefix: TASK and REV to Board; SPC, CON and PIN to What is SPHINCS?", () => {
    const cases: Record<string, string> = {
      "/node/TASK-000001/": "board", "/node/REV-000001/": "board",
      "/node/SPC-profiles/": "about", "/node/CON-merkle-tree/": "about", "/node/PIN-R0-spec/": "about",
      "/node/IMP-signer/": "about", "/node/COD-signer-sign/": "about",
      "/node/FND-000001/": "research", "/node/QST-000001/": "research", "/node/LEAD-000001/": "research", "/node/GRV-000001/": "research", "/node/DEC-000002/": "research",
    };
    for (const [path, id] of Object.entries(cases)) {
      expect(backLinkFor(path)?.id, path).toBe(id);
      expect(currentFor(path, NAV.find((e) => e.id === id)!), path).toBe("true");
    }
    expect(entryFor("/node/")).toBeNull();
  });

  it("ignores a missing trailing slash, a query and a fragment", () => {
    expect(isEntryPage("/findings")).toBe(true);
    expect(isEntryPage("/about/#independence")).toBe(true);
    expect(backLinkFor("/about/independence?x=1")?.id).toBe("about");
    expect(isEntryPage("/findings/index.html")).toBe(true);
  });
});
