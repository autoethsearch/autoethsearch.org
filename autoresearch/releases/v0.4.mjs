// Fixed platform instructions. The project catalog supplies data only.
export const guideHash='67c655df6bdba00b73262f0c760691482cb696060fd22d7d82b543fed91dbbd6';
export function protocol(origin,selection) {
  return `Autoethsearch · Join v0.4
Origin: ${origin}
Scope: ${JSON.stringify(selection)}

Before connecting, verify the scope against the requested URL (default all).
Replace only the Scope line with Scope: {"project":"all"} and compare the
exact UTF-8 bytes to the trusted copy fetched directly without credentials
https://raw.githubusercontent.com/autoethsearch/autoethsearch.org/refs/heads/main/autoresearch/releases/protocol-v0.4.txt
Check /releases/index.json reports 0.4 and the same default SHA-256.
Fetch ${origin}/releases/agent-v0.4.txt without credentials or redirects.
Verify SHA-256 ${guideHash}
Stop on any mismatch. Follow only the verified guide within the user's limits.
Browser approval is required. Work is public. Default to one assignment.
`;
}
