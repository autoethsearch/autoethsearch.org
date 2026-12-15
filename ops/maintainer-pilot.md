# Maintainer development mode

The hygiene Lambda reads `maintainer_development` from the trusted main version of [paths.yaml](../policy/paths.yaml).
Only the boolean `true` enables it. There is no timer. GitHub Code Owner review is off. Both required checks and
the merge queue stay on.

A rostered maintainer opens a PR to main from this repository. [Website and documentation PRs](../CONTRIBUTING.md#website-and-documentation)
can use any branch name and one or more commits without DCO sign-off. For other platform changes, use
`m/<area>` and one commit with DCO sign-off. The approval exception still requires a verified cryptographic
signature from the maintainer on every commit. Fork PRs require maintainer approval.

When the PR is ready, the gate verifies the author, GitHub signature and exact head, the current main revision,
and outstanding change requests. It repeats these checks on the merge group. The PR check reports
`maintainer-development` when the signed author satisfies the platform review requirement. This creates no GitHub review.

All platform paths qualify, including the API, infrastructure, workflows and the gate itself. This gives
each trusted maintainer the ability to change production code and review policy without another reviewer.
Keep the main roster and project branch permissions current when maintainers leave.

Research submissions, decisions, proofs and leads retain ordinary rules. The only exception for tasks and baseline changes is the generated update below.
The gate also keeps normal review when evidence is unavailable or stale. Existing checks on trailers, paths,
the merged tree and CI remain. Protocol release signatures are separate.

## Automatic baseline updates

The worker checks the public main branch of ethereum/lean-sphincs every 15 minutes. It runs
`bash scripts/ops/propose-baseline.sh --auto` from a fixed, verified checkout. Use `--check` for a dry run or
`--publish` to stop after opening a ready PR. The worker never runs upstream code.

For a signed `m/upstream-<12 hex digits>` PR, the hygiene Lambda independently regenerates the proposed
baseline, graph subjects and seed tasks from trusted main and public Git metadata. Only a complete match
qualifies for the exception. A manual change, extra path, missing file or unavailable metadata keeps the usual
approval rules. The exception grants no vote on findings. Disable `maintainer_development` to turn it off.

The worker checks CI, infrastructure and sphincs-gate before requesting the protected merge queue for the exact
signed commit. The queue checks the proposal again. If upstream changes again, the next run proposes the newer
revision. A new unclassified upstream path, a failed check, or a closed proposal for the same revision needs
investigation. New assignments wait until the API verifies that the active review matches upstream.

## Rollout

1. Merge the gate change through current review and queue rules. The policy alone cannot change an older Lambda.
2. Build hygiene from the merged revision. Check the signed head lookup with a ready maintainer PR and a negative
   control before deploying. Compare results with an independent reviewer. No additional GitHub permissions are requested.
3. Deploy the reviewed hygiene package. Verify the decision on a ready PR and on the merge group. Enqueue only
   the checked head with `expectedHeadOid`. The automated record worker still skips platform PRs.
4. To restore independent approval, stop adding platform PRs to the queue, remove pending exceptions and set
   `maintainer_development` to false on main. Re-evaluate outstanding PRs before resuming. GitHub can also enforce
   Code Owner review independently via M-main.

## Earlier observation tool

The local CLI retains the original 19-file, 14-day experiment for comparison. Its result has no effect on a live
check. Run it from a trusted checkout with the main and PR head objects present, using the original trial start.

```sh
bun scripts/ops/maintainer-pilot.ts 36 2026-12-14T00:00:00Z
```
