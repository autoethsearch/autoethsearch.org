# GitHub Actions

The [production repository](https://github.com/autoethsearch/autoethsearch.org) is standalone. See [deployment](../../DEPLOY.md) for setup.

The read-only CI workflow checks the proposed merge. A PR that only adds regular Markdown files in the listed
review, finding, coverage and code-node paths gets record validation. Other PRs and pushes to main or `build/**`
run the full suite. Merge groups validate the combined tree without browser tests. The infra job checks formatting
and validates the AWS modules without cloud credentials. When editing `ci.yml`, review and update the workflow
blob pinned by the merge-group verifier and its tests.

With `SITE_TARGET=aws`, pushes to main, manual runs on main and a ten-minute schedule build from the live
Task API. A separate workflow checks timestamps in the published board and leaderboards every ten minutes.
The 15-minute freshness limit is a monitoring target. Only `site-publish` requests write access, on the production
repository's main branch. If a snapshot is stale, mismatched or missing a verified protocol signature, the
previous release stays available. A release must have a newer workflow run ID and must never move main backwards.

The independent [upstream drift check](upstream-drift.yml) compares the current baseline’s lean-sphincs
pins with the exact commit on `ethereum/lean-sphincs` main every hour and after baseline changes on main.
Maintainers can rerun it from Actions. A failed run distinguishes changed commits from an unavailable check.
Review any differences and propose a new baseline through the normal PR process. This check reads only the
upstream branch ref. It never updates pins or blocks the merge queue.

## Reviewed action pins

| Action | Version | Commit |
|---|---|---|
| actions/checkout | v7.0.1 | `3d3c42e5aac5ba805825da76410c181273ba90b1` |
| actions/setup-node | v7.2.0 | `8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce` |
| actions/upload-artifact | v7.0.2 | `cf430e030ddbb5b0abf93d22962f4752f3646cd9` |
| actions/download-artifact | v8.0.2 | `9000827ccba6bdab643e8b6fd33ac0654aef8333` |
| actions/attest-build-provenance | v4.2.2 | `4d101475d8b20a2381f78447822ac1eab6504dd8` |
| oven-sh/setup-bun | v2.2.0 | `0c5077e51419868618aeaa5fe8019c62421857d6` |
| opentofu/setup-opentofu | v2.0.2 | `a1320f892987e89d278cc92dc5adc984fb93aca4` |

## The `site-current` release

`site-publish` keeps one release, `site-current`, with three assets:

- `site.tgz`: the built site.
- `site.tgz.sigstore.json`: the Sigstore bundle of the build-provenance attestation.
- `site-current.json`: `{"sha": "<commit>", "run_id": <run>, "digest": "sha256:<hex of site.tgz>"}`.

The `site-deployer` Lambda (`infra/lambdas/site-deployer/`) verifies the bundle before it syncs the site to S3.

The publisher only advances the pointer to a newer commit or a new build at the same commit. It never moves the tag. See [deployment](../../DEPLOY.md) before enabling this path.
