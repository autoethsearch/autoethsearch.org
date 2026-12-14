# Maintainer review pilot

This is a read-only experiment. A candidate still needs independent review, code owner approval, CI, the project gate and the normal merge queue. No deployment, approval, ruleset change or key is part of this tool.

## Observe a PR

Run the following from the trusted base checkout with the main and PR head Git objects available locally. Never run the PR's copy of the tool. Use a GitHub CLI identity that can read checks and team membership. Use the same UTC start for every observation in the 14-day trial. This example uses a sample date.

```sh
bun scripts/ops/maintainer-pilot.ts 36 2026-12-14T00:00:00Z
```

Record the time, PR, base, head, result and the independent reviewer's assessment locally. Missing evidence, a stale base, a non-regular file or unavailable checks return a negative result. An error exit is inconclusive. Use a ready PR before approval to observe the case where the gate waits only for independent approval. Already approved or merged changes do not qualify. Skipped, pending and failed required checks do not qualify.

Only verified single-commit edits to the exact [listed files](../infra/lambdas/hygiene/pilot.ts) by a listed founder on the active team and roster can qualify. Review new paths independently. A change to a prompt, installer, gate, policy, protocol, research record, dependency, workflow or signing path stays outside this trial. Even display changes can mislead readers.

## Decide separately

Compare candidate decisions with actual reviews, including missed issues. Record false positives, false negatives and missing evidence separately. Stop by discontinuing the command. The sample start is operator input and the command has no authority to activate or extend a live pilot.

Before any activation, have an independent maintainer review the results and a separate change covering protected branch enforcement, fixed server-side expiry, required checks, queue-time revalidation and rollback. Recheck permissions and membership at each decision. Keep sensitive paths owned. Test both an eligible example and a held example before considering any relaxation. On failure retain or restore the existing independent review path. The signing rehearsal is independent of this decision.
