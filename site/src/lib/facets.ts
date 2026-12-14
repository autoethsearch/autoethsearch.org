import { FINDING_STATES, FINDING_TYPES, SEVERITIES } from "@sphincs/checker";
import { findings, personKey, subjectsOfFinding, type FindingRow } from "./data.ts";
import { coverageLabels, reviewCoverage, decisionSources, reviewBasis, voteLabels, voteSummary, type DecisionSource } from "./review-basis.ts";
import { findingIndex } from "./finding-index.ts";
import { facetCounts } from "./work.ts";
import { SUBJECTS, SUBJECT_KEYS, type SubjectKey } from "./subject.ts";

// Severities are listed worst first (critical ... informational), the order a reader scans them in.
const WORST_FIRST: string[] = [...SEVERITIES].reverse();

// `display` gives a value its reader-facing words where the stored value is a key.
interface Facet { label: string; values: () => string[]; match: (f: FindingRow, v: string) => boolean; display?: (v: string) => string }

// Include every coauthor in both the static pages and the browser filter.
export function finderNames(f: FindingRow) {
  return [...new Set(f.authors.map(personKey))];
}
export const indexedFacets = {
  finder: findingIndex(findings,finderNames),
  target: findingIndex(findings,f => f.targets),
};

export const FACETS = {
  about: {
    label: "About",
    values: () => [...SUBJECT_KEYS] as string[],
    match: (f: FindingRow, v: string) => (subjectsOfFinding(f) as string[]).includes(v),
    display: (v: string) => SUBJECTS[v as SubjectKey]?.label ?? v,
  },
  type: { label: "Type", values: () => [...FINDING_TYPES] as string[], match: (f: FindingRow, v: string) => f.finding_type === v },
  state: { label: "State", values: () => [...FINDING_STATES] as string[], match: (f: FindingRow, v: string) => f.state === v },
  decision: {
    label: "Decision source",
    values: () => Object.keys(decisionSources),
    match: (f: FindingRow, v: string) => reviewBasis(f)?.source === v,
    display: (v: string) => decisionSources[v as DecisionSource] ?? v,
  },
  coverage: {
    label: "Review coverage",
    values: () => Object.keys(coverageLabels),
    match: (f: FindingRow, v: string) => reviewCoverage(f).some(key => key === v),
    display: (v: string) => coverageLabels[v as keyof typeof coverageLabels] ?? v,
  },
  votes: {
    label: "Review votes",
    values: () => Object.keys(voteLabels),
    match: (f: FindingRow, v: string) => voteSummary(f)?.filters.some(key => key === v) ?? false,
    display: (v: string) => voteLabels[v as keyof typeof voteLabels] ?? v,
  },
  claimed: { label: "Claimed severity", values: () => WORST_FIRST, match: (f: FindingRow, v: string) => f.claimed === v },
  verified: {
    label: "Verified severity",
    values: () => [...WORST_FIRST, "unverified"],
    match: (f: FindingRow, v: string) => (v === "unverified" ? f.verified === null : f.verified === v),
  },
  target: {
    label: "Target",
    values: () => indexedFacets.target.values,
    match: (f: FindingRow, v: string) => f.targets.includes(v),
  },
  finder: {
    label: "Finder",
    values: () => indexedFacets.finder.values,
    display: (v:string) => /^u\d+$/.test(v) ? "GitHub ID " + v.slice(1) : v,
    match: (f: FindingRow, v: string) => finderNames(f).includes(v),
  },
} as const satisfies Record<string, Facet>;
export type FacetKey = keyof typeof FACETS;

/** A facet value in the words a reader sees. */
export function facetValueLabel(k: FacetKey, v: string): string {
  const f: Facet = FACETS[k];
  return f.display ? f.display(v) : v;
}

// Counts are global across the findings section. Reuse them across static pages.
const counts = new Map<FacetKey, ReturnType<typeof facetCounts>>();
export function findingCounts(key: FacetKey, keep?: string) {
  if (key === "finder" || key === "target") return indexedFacets[key].counts;
  const facet = FACETS[key];
  let rows = counts.get(key);
  if (!rows) {
    rows = facetCounts(facet.values(), findings, facet.match);
    counts.set(key, rows);
  }
  if (keep && !rows.some(row => row.value === keep)) return facetCounts(facet.values(), findings, facet.match, keep);
  return rows;
}

export function facetFindings(key: FacetKey, value: string) {
  return key === "finder" || key === "target" ? indexedFacets[key].rowsFor(value) : findings.filter(f => FACETS[key].match(f, value));
}
