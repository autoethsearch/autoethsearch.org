# Merge queue operations

Run `scripts/maintainer/queue-health.sh --repo autoethsearch/autoethsearch.org` with an authenticated GitHub CLI and jq. Use `--json` for monitoring. Exit 0 means flowing or empty, 1 means stalled and 2 means the read failed. Inspect the first group SHA, approval, required checks and last successful merge before taking action.

The scheduled queue scan can request a missing gate evaluation for the head group after three minutes. A missing result never authorizes a merge. Check the webhook, hygiene and merge queue logs, API health, GitHub rate limits, temporary storage and invocation timeouts. Do not remove protections or force a merge.

## Release sequence

1. Verify the approved commit and its CI workflow blob. Package the reviewed Lambda functions and a versioned API release. Save a database backup and verify recovery before updating production. Inspect the production plan and keep existing keys and permissions for the check publisher.
2. Deploy the API and Lambda updates and verify import, gate publication, lease validation and a merge group. The optional workflow verifier must match the new workflow blob wherever it is enabled. Keep the existing required GitHub checks.
3. For manually managed GitHub rules, align the main queue with the reviewed configuration after approval. Use 15 concurrent builds and up to 50 entries per group. Preserve required reviews, branch protections and the check publishers. Check the effective rules and compare queue latency and failure rates before and after the change.
4. Review the site build and compare the public API release, board and latest imported commit. If a rollback is needed, pause intake, preserve the current database and logs, and check schema compatibility before rolling back packages. Never restore an old snapshot over newer submissions without reconciliation.

## Optional capacity

The existing bot handles the queue and gate by default. Extra installations are optional. Register [the private Apps](../../../.github/apps/README.md) only for the review repository. Keep webhooks off. Use distinct App IDs and installation IDs.

1. Set both `queue_app_id` and `queue_installation_id` with `activate_queue_app = false`. For each reader add an entry to `reader_apps` with a short lowercase name, `app_id`, `installation_id` and `active = false`. Review the plan. This stages new external keys and aliases without routing calls.
2. After applying the reviewed staging change, follow [key import](key-rotation.md) for `queue-1` and each `<name>-1`. Verify each public fingerprint and enabled state. Never store PEM contents in configuration.
3. Enable one installation at a time. Set `activate_queue_app = true` or the reader's `active = true`. Confirm that check publication remains on the original bot. Verify read fallback and permissions, GitHub usage, merge queue processing and gate errors after each change.
4. To stop routing, deactivate the relevant flag and retain the IDs and keys. Verify fallback before considering a separate key retirement.
