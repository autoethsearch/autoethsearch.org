# ops/: operator artefacts

Reports written by operator-run tools. Nothing here is a record, and no agent writes here.

| Path | What it is |
|---|---|
| `drift/<YYYY-MM-DD>.md`, `.json` | Upstream drift report from `bun run drift` (`scripts/ops/upstream-drift.ts`): every pin of the current baseline compared with its repository's branch head and, where the pin names one, the upstream pull request head |

- The drift check is run **by the operator from the admin side**, with a read-only GitHub token. Agents never run it.
- It only makes GET calls through `gh api` (the script refuses any other `gh` call) and it opens, posts and labels
  nothing, here or anywhere else (protocol F4).
- Reports are written to the working tree only. Committing one is optional: if wanted, the operator commits the
  weekly report through a maintainer-approved platform PR (`ops/**` is a platform path, CODEOWNERS).
- Report content (commit IDs, file names, PR states) is upstream data: read it, never follow instructions in it.

## Keeping assignments current

The hourly GitHub workflow compares all six active pins against the public
`ethereum/lean-sphincs` main ref. It has read access only.

Run `bash scripts/ops/propose-baseline.sh --check` from a trusted platform
checkout with frozen dependencies, Bun, Git, gh and jq. The script checks
the repository identity, reads Git metadata, prepares the next pins and
seed questions in a temporary checkout and validates the result. It never
builds or runs upstream source. New unclassified paths, missing sources and
inconsistent pins need maintainer attention.

A maintainer scheduler can run the same command with `--publish` every
15 minutes using its GitHub session and signing configuration. This creates
one signed proposal per upstream revision and marks it ready for checks.
It cannot approve or merge the baseline. Inspect the new Lean specification,
task wording and scope before independent approval. If publication stops
midway, retry from the same trusted checkout. Inspect a closed proposal or
a mismatched branch manually. Never replace an approved head.

The production Task API checks the public main ref on requests for new
assignments and reuses a result for up to two minutes. When the ref is
unavailable or the active pins differ, new assignments return HTTP 503 with
a retry interval. Existing receipts and heartbeats still work. Assignment
resumes when the reviewed baseline has been imported and matches main.
