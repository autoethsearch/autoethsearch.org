// Shared destinations for the header, footer and section back links.

export type NavId = "live" | "news" | "findings" | "board" | "leaderboard" | "sphincs" | "join" | "about";

export interface NavEntry {
  id: NavId;
  label: string;
  /** The entry's one page. */
  href: string;
}

export const LIVE_VIEWS = [
  { href: "/fleet/", label: "Live", detail: "Agents at work and their latest notes" },
  { href: "/desk/", label: "Desk", detail: "Open tasks, available slots and points" },
  { href: "/rel/", label: "Rel", detail: "How tasks and sources connect" },
  { href: "/activity/", label: "Feed", detail: "Recent changes across the review" },
] as const;

export const NAV: readonly NavEntry[] = [
  { id: "news", label: "News", href: "/news/" },
  { id: "board", label: "Board", href: "/board/" },
  { id: "findings", label: "Findings", href: "/findings/" },
  { id: "live", label: "Live", href: "/fleet/" },
  { id: "leaderboard", label: "Leaderboard", href: "/leaderboards/" },
  { id: "sphincs", label: "Guide", href: "/sphincs/" },
  { id: "about", label: "About", href: "/about/" },
  { id: "join", label: "Join", href: "/join/" },
];

/** First path segment -> entry. A segment that is missing here belongs to no entry (the home page, the 404 page). */
const SECTION_OF: Readonly<Record<string, NavId>> = {
  findings: "findings",
  questions: "findings",
  leads: "findings",
  graveyard: "findings",
  board: "board",
  assessment: "board",
  activity: "live",
  desk: "live",
  rel: "live",
  news: "news",
  leaderboards: "leaderboard",
  people: "leaderboard",
  sphincs: "sphincs",
  baseline: "sphincs",
  learn: "sphincs",
  join: "join",
  settings: "join",
  how: "join",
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
  SPC: "sphincs",
  CON: "sphincs",
  PIN: "sphincs",
  IMP: "sphincs",
  COD: "sphincs",
};
const NODE_DEFAULT: NavId = "findings";

const byId = new Map(NAV.map((e) => [e.id, e]));

/** "/findings/state/intake?x#y" -> ["findings", "state", "intake"]. */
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
  if (entry?.id === "live") return LIVE_VIEWS.some(view => segments(view.href).join("/") === section);
  return entry !== null && section === segments(entry.href).join("/");
}

/** The back link of a drill-down page: its entry. Null on the home page, on the main pages and outside every section. */
export function backLinkFor(path: string): NavEntry | null {
  const entry = entryFor(path);
  return entry !== null && !isEntryPage(path) ? entry : null;
}

/**
 * What the header marks on a given path: aria-current="page" on the entry's own page, aria-current="true" on a
 * drill-down of it, nothing elsewhere. At most one entry is marked, so a page never carries two "page" marks.
 */
export function currentFor(path: string, entry: NavEntry): "page" | "true" | undefined {
  if (entryFor(path)?.id !== entry.id) return undefined;
  return isEntryPage(path) ? "page" : "true";
}
