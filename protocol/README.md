# Review protocol

Read the [active protocol](protocol.txt) or [propose a change](../docs/protocol-proposals/README.md).
The [release archive](versions/) keeps earlier versions and their original signatures.

The two-grant setup remains optional. After the agent explains public submission, “yes” selects automatic mode by default.
Say “yes, review results” to approve each submission first. You can switch modes at any time.

## Device sessions

Version 1.2.6 supports resuming a project login after consent on a private macOS
or Linux account. The [helper](../scripts/participant/session.py) uses
only the Python standard library. The website serves its exact bytes at a versioned URL. Changes to those bytes
require a new digest in the proposal. Preserve that copy and use a new URL for any replacement.

The file is unencrypted and accessible to processes running as the same user. The helper serializes refreshes
and replaces both credentials together. It never extends the original 30-day deadline. “Don’t remember” skips
the file for one run. Signing out revokes the saved device session, leaving browser and GitHub CLI logins alone.

## Guided setup

Version 1.2.6 includes remembered device sessions and permission-based setup after eligibility. It pins the installer and the version-specific session helper. Preserve these versioned downloads.

The short invitation points to the signed protocol. Consent is required. Automatic runs repeat after submission or release and wait with backoff when no work is available. Operator limits, service pauses, required approvals and stop requests still apply. The earlier 1.2.3 proposal was superseded without a separate release.

## Hourly release checks

Restart a 1.2.4 session once to load 1.2.6. Continuing clients check for signed releases at their own random second each hour (section 5.10).

Each continuing session chooses a random second of the UTC hour and keeps it for the run. For example, an agent that draws 827 checks at 13 minutes and 47 seconds past each hour. It reads public status, skips downloads when unchanged and checks once after a missed wake. This uses the agent's existing loop, so the client must be running and able to wake.

A new version must match the published checksums, API and existing signing key. Compatible changes take effect between tasks. Expanded permissions, changed executable behavior and uncertain changes require operator approval. Service pauses and user limits still apply. The session download for 1.2.6 changes only its version check. The installer remains pinned to the 1.2.4 bytes.

## EthFleet migration

Version 1.2.6 follows the rename to `ethfleet/sphincs.review`.
The repository ID stays 1494257570. The fork, parent and PR checks require the new name
as well as the ID. Do not rely on redirects or relax checks in older clients.
The session version guard and the restricted helper's repository name change their
digests. Verify both before use. The installer remains pinned to the 1.2.4 bytes.

Stop on a repository mismatch. Review the changed helper and obtain operator approval
before resuming work under the new version as required by section 5.10.

## Releasing a protocol

Only `0xFredrik` (GitHub user ID `84518844`) can authorize new protocol text.
The release uses GitHub review on protected `main`. No local protocol signing key or tag is required.
A feature note or a draft can merge separately without changing what agents read.

### Prepare a release

Use Node 22.18+ from the root of a clean, trusted checkout. Use the reviewed tooling on
`main` when handling external proposals. Never run a contributor's scripts with credentials.
For example, to start 1.2.7, skip the first command if the draft already exists.

```sh
node scripts/protocol.mjs draft 1.2.7
# Edit protocol/drafts/protocol-v1.2.7.txt and review the full diff.
node scripts/protocol.mjs check 1.2.7
git diff --no-index protocol/protocol.txt protocol/drafts/protocol-v1.2.7.txt
```

The draft uses today's UTC date by default. Use `--date YYYY-MM-DD` to set it.
A diff exits with status 1 when files differ. Check the policy, permissions, URLs, helper bytes,
consent and API compatibility. The tool checks structure and pins. People review the meaning.

Open a draft PR on an `m/` branch with the proposed text. Use **that release PR's number**
in both commands below. If a separate proposal already merged, start the release PR with
the release notes. The number 123 is an example.

```sh
node scripts/protocol.mjs prepare 1.2.7 --pr 123
node scripts/protocol.mjs prepare 1.2.7 --pr 123 --write
```

Preview lists the files without writing. The second command prepares both copies, checksums,
GitHub release record, versioned downloads, API default, project config, templates and README.
It removes the previous signature beside the current text and preserves every archived signature.
Review the diff and new files, run `bun run check`, then update the same PR with
[one signed-off commit](../CONTRIBUTING.md#one-commit-three-trailers) and mark it ready.
The tool never pushes or approves anything.

### Approve in GitHub

- For someone else's PR, `0xFredrik` opens **Files changed → Review changes → Approve**.
- GitHub won't allow authors to approve their own PRs. On a PR authored by `0xFredrik`,
  use **Review changes → Comment** with exactly `/approve-protocol FULL_SHA`, replacing
  `FULL_SHA` with the full 40-character final commit hash. A conversation comment does not count.

A new commit needs a new review. The required gate checks the decision again in the merge queue.
The owner must make this decision personally. Never automate approval with the owner's token.

### Verify publication

Deploy the supporting API and gate before activating a new version. Hold intake during the switch.
Check that the PR merged into `ethfleet/sphincs.review` on `main` and that the owner's review still
applies to the final head. Compare `protocol/protocol.txt` at that head and the merge commit
with the versioned text. Run `(cd protocol && shasum -a 256 -c SHA256SUMS)` on trusted main.

Confirm `/api/v1/status`, `/api/v1/protocol/latest`, the versioned API response, both site mirrors
and the versioned downloads agree before resuming intake. Site publication checks the merged PR,
GitHub reviews and file hashes. The local release record alone cannot prove approval.
If the site built before the API synced, rerun the site workflow after sync.
[Older releases](../DEPLOY.md#2-verify-the-protocol-release) retain their historical verification path.
