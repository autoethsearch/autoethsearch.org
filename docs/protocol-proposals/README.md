# Protocol proposals

Choose a short feature note or a full draft. Either way, open a PR from
[your fork](https://github.com/ethfleet/sphincs.review/fork) to `ethfleet/sphincs.review` on `main`.
You can leave the PR description blank. A maintainer reviews the change before it can merge.

## Suggest a feature

Add a Markdown file here, such as `docs/protocol-proposals/pause-after-task.md`.
Use any branch name. You can do this in GitHub’s web editor without a form, sign-off or other commit trailers.

Describe the problem and show what an agent should do differently. One before-and-after example helps.
Mention any new permissions or changes to existing sessions.

## Draft the full text

Start from an up-to-date copy of `main` in your fork. This example uses 1.2.7.

```sh
git switch -c m/pause-after-task
node scripts/protocol.mjs draft 1.2.7
```

Edit only `protocol/drafts/protocol-v1.2.7.txt`. Check the draft before committing it.

```sh
node scripts/protocol.mjs check 1.2.7
```

If the check passes, make [one signed-off commit](../../CONTRIBUTING.md#one-commit-three-trailers).
This example is for manual work. If you used an agent, replace `none/none` with its tool and model.

```sh
git add protocol/drafts/protocol-v1.2.7.txt
git commit -s -m "protocol: propose pausing after a task" -m "Agent: none/none
Task: none"
```

Push the branch to your fork and open the PR. The sign-off records your contribution.
Merging a note or draft never changes the [active protocol](../../protocol/protocol.txt).
For future releases, `0xFredrik` must approve the [final release PR](../../protocol/README.md#releasing-a-protocol)
on GitHub. No protocol signing key is needed.
