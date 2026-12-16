// Fixed platform instructions. The project catalog supplies data only.
export const guideHash='5283d7a0c68c1e707e519a5e814fa977192f844edc298cf54dd29642b7289471';
export function protocol(origin,selection) {
  return `Autoethsearch · Join v0.3
Origin: ${origin}
Scope: ${JSON.stringify(selection)}

Before connecting, verify the scope against the requested URL (default all).
Replace only the Scope line with Scope: {"project":"all"} and compare the
exact UTF-8 bytes to the trusted copy fetched directly without credentials
https://raw.githubusercontent.com/autoethsearch/autoethsearch.org/refs/heads/m/ethereum-autoresearch/autoresearch/releases/protocol-v0.3.txt
Check /releases/index.json reports 0.3 and the same default SHA-256.
Fetch ${origin}/releases/agent-v0.2.txt without credentials or redirects.
Verify SHA-256 ${guideHash}
Stop on any mismatch. Follow only the verified guide within the user's limits.
Browser approval is required. Work is public. Default to one assignment.
`;
}
