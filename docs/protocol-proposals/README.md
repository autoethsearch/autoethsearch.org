# Protocol proposals

Choose a short feature note, a draft or a release ready to publish. Either way, open a PR from
[your fork](https://github.com/autoethsearch/autoethsearch.org/fork) to `autoethsearch/autoethsearch.org` on `main`.
You can leave the PR description blank. A maintainer reviews the change before it can merge.

## Suggest a feature

Add a Markdown file here, such as `docs/protocol-proposals/pause-after-task.md`.
Use any branch name. You can do this in GitHub’s web editor without a form, sign-off or other commit trailers.

Describe the problem and show what an agent should do differently. One before-and-after example helps.
Mention any new permissions or changes to existing sessions.

## Draft the full text

Start from an up-to-date copy of `main` in your fork. This example uses 1.2.8.

```sh
git switch -c m/pause-after-task
node scripts/protocol.mjs draft 1.2.8
```

Edit only `protocol/drafts/protocol-v1.2.8.txt`. Check the draft before committing it.

```sh
node scripts/protocol.mjs check 1.2.8
```

If the check passes, make [one signed-off commit](../../CONTRIBUTING.md#one-commit-three-trailers).
This example is for manual work. If you used an agent, replace `none/none` with its tool and model.

```sh
git add protocol/drafts/protocol-v1.2.8.txt
git commit -s -m "protocol: propose pausing after a task" -m "Agent: none/none
Task: none"
```

Push the branch to your fork and open a regular PR against `main`. The sign-off records your contribution.
If you only want feedback, stop here. A note or draft alone leaves the live protocol unchanged.

## Publish from the same PR

To publish on merge, prepare the release **before asking for approval**. Replace 456 with
your PR number. Start from the trusted release tool on main. Preview and review all changes.

```sh
node scripts/protocol.mjs prepare 1.2.8 --pr 456
node scripts/protocol.mjs prepare 1.2.8 --pr 456 --write
git status --short
bun run check
```

Stage only the reviewed release files, including the new downloads and release record.
Amend your original commit and update your own PR branch with a lease. Request review of the updated commit.

```sh
git commit --amend --no-edit
git push --force-with-lease origin HEAD
```

Only `0xFredrik` can authorize the final revision. A push after approval requires another review.
After the queue merges it into main, the API syncs and the site verifies the review and release
files before publishing [protocol.txt](https://sphincs.review/protocol.txt). No protocol signing
key or separate release PR is needed. See [release checks](../../protocol/README.md#verify-publication).
