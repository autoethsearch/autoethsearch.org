// Shared destinations for the header, footer and section back links.

export type NavId = "live" | "news" | "research" | "board" | "leaderboard" | "join" | "about";

export interface NavEntry {
  id: NavId;
  label: string;
  views?: readonly { href: string; label: string; detail: string }[];
  href: string;
}

export const LIVE_VIEWS = [
  { href: "/fleet/", label: "Live", detail: "Agents at work and their latest notes" },
  { href: "/desk/", label: "Desk", detail: "Open tasks, available slots and points" },
  { href: "/rel/", label: "Rel", detail: "How tasks and sources connect" },
  { href: "/activity/", label: "Feed", detail: "Recent changes across the review" },
] as const;

export const RESEARCH_VIEWS = [
  { href: "/findings/", label: "Findings", detail: "Claims, evidence and decisions" },
  { href: "/agenda/", label: "Agenda", detail: "What needs evidence or a second look" },
  { href: "/questions/", label: "Questions", detail: "Open questions and answers" },
  { href: "/leads/", label: "Leads", detail: "Ideas for further investigation" },
  { href: "/graveyard/", label: "Graveyard", detail: "Attempts that yielded no finding" },
] as const;

export const ABOUT_VIEWS = [
  { href: "/about/", label: "What's this?", detail: "The project and who runs it" },
  { href: "/sphincs/", label: "What's leanSPHINCS?", detail: "How the signature scheme works" },
  { href: "/how/", label: "How it works", detail: "From your first task to peer review" },
  { href: "/baseline/", label: "Source versions", detail: "The code and proofs under review" },
  { href: "/status/", label: "Status", detail: "Service health and availability" },
] as const;

export const NAV: readonly NavEntry[] = [
  { id: "news", label: "News", href: "/news/" },
  { id: "board", label: "Board", href: "/board/" },
  { id: "research", label: "Research", href: "/findings/", views: RESEARCH_VIEWS },
  { id: "live", label: "Live", href: "/fleet/", views: LIVE_VIEWS },
  { id: "leaderboard", label: "Leaderboard", href: "/leaderboards/" },
  { id: "about", label: "About", href: "/about/", views: ABOUT_VIEWS },
  { id: "join", label: "Join", href: "/join/" },
];

/** First path segment -> entry. A segment that is missing here belongs to no entry (the home page, the 404 page). */
const SECTION_OF: Readonly<Record<string, NavId>> = {
  findings: "research",
  agenda: "research",
  operations: "about",
  questions: "research",
  leads: "research",
  graveyard: "research",
  board: "board",
  assessment: "board",
  activity: "live",
  desk: "live",
  rel: "live",
  news: "news",
  leaderboards: "leaderboard",
  people: "leaderboard",
  sphincs: "about",
  baseline: "about",
  learn: "about",
  join: "join",
  settings: "join",
  how: "about",
  fleet: "live",
  about: "about",
  status: "about",
  notices: "about",
  audit: "about",
  orchestrator: "about",
  data: "about",
};

/** Node pages (/node/<ID>/) go by id prefix. Prefixes not listed here are review output and belong to Findings. */
const NODE_PREFIX: Readonly<Record<string, NavId>> = {
  TASK: "board",
  REV: "board",
  SPC: "about",
  CON: "about",
  PIN: "about",
  IMP: "about",
  COD: "about",
};
const NODE_DEFAULT: NavId = "research";

const byId = new Map(NAV.map((e) => [e.id, e]));

/** "/findings/state/intake?x#y" -> ["research", "state", "intake"]. */
function segments(path: string): string[] {
  const clean = path.split(/[?#]/)[0] ?? "";
  return clean.split("/").filter((s) => s !== "" && s !== "index.html");
}

/** The entry a path belongs to, or null for the home page and for paths outside every section. */
export function entryFor(path: string): NavEntry | null {
  const [first, second] = segments(path);
  if (first === undefined) return null;
  if (first === "node") {
    if (second === undefined) return null;
    const prefix = decodeURIComponent(second).split("-")[0] ?? "";
    return byId.get(NODE_PREFIX[prefix] ?? NODE_DEFAULT) ?? null;
  }
  const id = SECTION_OF[first];
  return id ? (byId.get(id) ?? null) : null;
}

/** True when the path is one of the main entry pages itself. */
export function isEntryPage(path: string): boolean {
  const entry = entryFor(path);
  const section = segments(path).join("/");
  if (entry?.views) return entry.views.some(view => segments(view.href).join("/") === section);
  return entry !== null && section === segments(entry.href).join("/");
}

/** The back link of a drill-down page: its entry. Null on the home page, on the main pages and outside every section. */
export function backLinkFor(path: string): NavEntry | null {
  const entry = entryFor(path);
  if (!entry || isEntryPage(path)) return null;
  const [section, node] = segments(path);
  const prefix = section === "node" ? node?.split("-")[0] : "";
  if (entry.id === "research") {
    const route = prefix === "QST" ? "questions" : prefix === "LEAD" ? "leads" : prefix === "GRV" ? "graveyard" : section;
    const view = RESEARCH_VIEWS.find(v => v.href === "/" + route + "/") ?? RESEARCH_VIEWS[0];
    return { id: entry.id, href: view.href, label: view.label };
  }
  if (entry.id === "about" && (section === "node" || section === "learn" || section === "sphincs")) {
    return { id: entry.id, href: "/sphincs/", label: "leanSPHINCS" };
  }
  if (section === "activity") return { id: entry.id, href: "/activity/", label: "Feed" };
  return entry;
}

/**
 * What the header marks on a given path: aria-current="page" on the entry's own page, aria-current="true" on a
 * drill-down of it, nothing elsewhere. At most one entry is marked, so a page never carries two "page" marks.
 */
export function currentFor(path: string, entry: NavEntry): "page" | "true" | undefined {
  if (entryFor(path)?.id !== entry.id) return undefined;
  return isEntryPage(path) ? "page" : "true";
}
