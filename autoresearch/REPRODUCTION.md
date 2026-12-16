# Versioned evidence checks

The mirror job keeps a local copy of each primary commit it observes. It never
fetches a commit requested by a contributor. If an intermediate commit was
missed, the citation stays unavailable until that exact snapshot is present.
The checker never substitutes a newer commit. A receipt records the commit
examined in `sourceRevision` and the task edition in `revision`.

Each new [citation receipt](API.md#independent-replay) identifies the checker
that produced it. Expand **Checker** on a report to see the full build digest
and tool versions. A check covers only the supplied bytes and cases. It cannot
decide a review or establish that a cryptographic scheme is secure.

- `checker.build` is the SHA-256 of a compact JSON array of filename and
  SHA-256 pairs. In order, the names relative to `ops/` are
  `./reproduce.mjs`, `./check-bytes.mjs`, `../replay.mjs` and
  `./cross-check.mjs`. File digests use exact bytes and lowercase hex.
- `checker.tools` records Node.js and OpenSSL versions, plus Git for citations.
  When independent replay is configured, it includes the Lean version and
  commit for equations and the Python version for hash vectors. A failed
  tool probe is marked `unavailable`. The worker retries incomplete checks.
- A build or tool version change triggers a new run during the next
  [worker scan](ops/README.md#reproduce-public-citations) of that report.
  Older receipts remain readable until then. A tool update alone can leave
  the build digest unchanged.

If the report ID, project, task, revision, citations and replay inputs match,
`comparison.previousBuild` identifies the previous build or says `legacy`
for an unversioned receipt. The worker compares individual byte digests,
line check outcomes and replay cases. The `comparison.outcome` field uses
`unchanged` for agreement, `changed` for a difference and `inconclusive` if
either run was incomplete. A repeated mismatch can still be unchanged.

Keep the entire receipt directory private. The worker saves up to eight
previous receipts per report in a private `.history` file. The API serves
only the current receipt after checking that the public report is still
available and its evidence matches. The history contains no source text,
submitted fixtures, tool diagnostics or host paths.
