# Autoethsearch protocol releases

Public clients can read `/releases/index.json` for current and past versions.
Use `/releases/protocol-v0.1.txt` and its `.sha256` for the default all-project
scope. Every scoped `/protocol.txt` response carries its own exact byte digest
in `X-Protocol-SHA256`. These hashes detect changes. GitHub review establishes
who authorized a release.

Anyone may propose a new protocol. Change `protocol.mjs`, add an identical
versioned file under `releases/` and append its version, renderer and source
SHA-256 in `release.mjs`. Leave previous releases intact. Run
`node --test autoresearch/release.test.mjs`. Request a review from 0xFredrik
on the final PR head. A new push needs a fresh review.

For a changed source, run the **previous trusted installation’s** helper after
the merge, with a GitHub login that can read reviews.

```sh
node "$APP/bundle/autoresearch/approve-protocol.mjs" "$PR" "$MERGE_SHA" "$APP"
```

The helper checks the base repository, merge commit, owner ID and current
review decision and compares the reviewed bytes with the merge. The trusted
installer consumes the resulting approval only for the matching module.
It never uses a contributor-provided approval file. Keep the protocol renderer
self-contained. Review changes to routing and deployment separately.

For a PR by 0xFredrik, GitHub does not offer self-approval. The owner personally
opens **Files changed → Review changes → Comment** and submits a review whose
entire body is `/approve-protocol FULL_HEAD_SHA`, replacing the placeholder with
the 40 lowercase hex digits of the final commit. A conversation comment does
not count. Delegated tools must never submit this review. A new push, dismissal
or request for changes invalidates approval. For a PR by anyone else, use the
normal **Approve** review on the final commit.
