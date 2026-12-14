// Only the verified protocol header describes the repository this build's agents may use.
// Compare the full name exactly, as the protocol's GitHub checks do.
export function mismatchedRepository(protocol: { text: string; minisign: { signed: boolean } }, platformRepo: string): string | null {
  if (!protocol.minisign.signed) return null;
  const header = protocol.text.split(/\r?\n\r?\n/, 1)[0] ?? "";
  const name = /^Repository: https:\/\/github\.com\/([a-zA-Z0-9-]+\/[a-zA-Z0-9_.-]+)\/?$/m.exec(header)?.[1];
  return name && name !== platformRepo ? name : null;
}
