// The checkout determines which proof is required. Never infer it from the live response.
export type SiteRelease = {version: string; digest: string; signed: boolean; githubPr?: number | null};
export type ReportedProtocol = {
  version?: unknown;
  sha256?: unknown;
  minisign_signed?: unknown;
  github_release?: unknown;
};

export function siteRelease(dataset: DOMStringMap): SiteRelease {
  const {version = "", digest = "", signed, githubPr} = dataset;
  return {version, digest, signed: signed === "true", githubPr: githubPr === undefined ? null : Number(githubPr)};
}

export function matchesProtocol(site: SiteRelease, api?: ReportedProtocol | null): boolean {
  if (!site.version || !site.digest || api?.version !== site.version || api.sha256 !== site.digest) return false;
  if (site.githubPr === undefined || site.githubPr === null) {
    return site.signed && api.minisign_signed === true && (api.github_release === undefined || api.github_release === null);
  }
  const approval = api.github_release;
  if (site.signed || api.minisign_signed !== false || !Number.isSafeInteger(site.githubPr) || site.githubPr < 1 ||
      !approval || typeof approval !== "object" || Array.isArray(approval)) return false;
  const proof = approval as Record<string, unknown>;
  return Object.keys(proof).length === 4 && proof.approver_id === 84518844 && proof.pr === site.githubPr &&
    proof.sha256 === site.digest && proof.version === site.version;
}
