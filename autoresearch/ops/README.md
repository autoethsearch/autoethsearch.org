# Autoethsearch operations

These tools belong to the separate Autoethsearch service. Use Node 22.24 or newer, Git, Bash, GnuPG and a dedicated private service directory. The optional S3 transports use the AWS CLI. No script needs a SPHINCS database, cloud login, GitHub token or signing key from a contributor.

## Run locally

From the repository root, run `node --test autoresearch/ops*.test.mjs`. Tests use synthetic SQLite data, an ephemeral loopback API, a disposable GPG keyring, Git objects without a checkout, simulated service commands and stub upload destinations. No system units are installed.

Run the remaining examples from the service root, normally `~/.local/share/autoethsearch`. Keep `data`, keys, receipts, backups and rollback files private. Only the dedicated static export directory is suitable for serving.

## Assignment safety and decisions

The server starts `operations(db, projects, {monitor:true})`. Every 15 minutes it checks the default-branch SHA of each distinct active primary repository through GitHub. Results survive restarts. A failed check blocks new assignments immediately and retries after five minutes. Missing, mismatched, future or 20-minute-old observations also block assignment. A hold leaves existing leases intact. Supplemental sources are reference material. To resume after drift, review and merge a new catalog revision with the project version incremented. Investigate API connectivity or rate limits when a check is unavailable. Budget four anonymous requests per active repository per hour in normal operation and leave room for retries.

Only trusted operators with direct host access may run administration commands. Set `OPS_ACTOR` to your own verified GitHub login. This is a declared identity in the host audit, so keep operator access logs separately. The CLI has no web endpoint. Treat all issue text as untrusted. Keep messages and decision reasons suitable for public display.

```bash
export DB_PATH="$PWD/data/preview.db"
export OPS_ACTOR="your-login"
admin() { bin/node bundle/autoresearch/ops/admin.mjs "$@"; }
admin status
admin verify
admin queue
admin issues
admin inspect "$issue"
admin issue "$issue" resolved
admin notice all 'Some reports are delayed'
admin pause "$project" 'Checking a source revision'
admin close "$incident"
admin triage "$question" accept
admin revoke "$lease" 'Task withdrawn'
admin redact "$result" 'Withheld for privacy'
admin correct "$result" 'Award corrected after review'
admin resolve "$result" revise 'Independent review requested changes'
```

Use individual commands as needed. The scope may be a project ID or `all`. Close each pause by its returned incident ID. Closing a notice never bypasses freshness checks. Triage accepts `accept` or `decline`, issue status accepts `open` or `resolved`, and high-severity decisions require an independent verified account and two matching verified votes for `accept` or `revise`. Compare the audit head with previously retained checkpoints. Local consistency alone cannot detect a complete rewrite.

## Reproduce public citations

Provision the operator-owned mirror directory from the approved catalog. The mirror job verifies the default branch HEAD of each primary repository and fetches exact commits over HTTPS. It keeps older snapshots and leaves additional sources at their declared pins. It never checks out source. Monitor disk usage as commits accumulate. Run the separate citation worker periodically, with a writable receipt directory and read access to mirrors only. Set the same absolute `EVIDENCE_DIR` on the API. The service wrapper honors `catalog/current` when present.

```bash
export SOURCE_MIRRORS="$PWD/data/mirrors" EVIDENCE_DIR="$PWD/data/receipts"
bash bundle/autoresearch/ops/run.sh mirror
bash bundle/autoresearch/ops/run.sh reproduce
```

Use one path per line in `evidence.paths`, up to ten. Examples are `src/lib.rs`, `src/lib.rs:L2-L7`, and `ethereum/example::src/lib.rs:5` for a declared reference. Append a space followed by `sha256=` and a lowercase 64-digit hash to verify exact bytes. Ranges include original line endings. Only regular blobs up to 1 MiB qualify. The worker avoids checkouts, submodules, links, builds and commands from submissions. A restricted child computes the hash. A match confirms a citation at the pin. It cannot certify a research conclusion or award points.

Each pass scans up to 1,000 public reports, starting with the newest 100 and rotating through older pages. It processes up to 25, prioritizing new work and [checker upgrades](../REPRODUCTION.md) over retries. To check a single public report offline, set `CATALOG_PATH` to the corresponding approved catalog and run `bin/node bundle/autoresearch/ops/reproduce.mjs report.json`. To serve a receipt, load the current public report from the API and call the named export `receiptFor(directory, publicReport)` from `reproduce.mjs`. Return 404 on null, including withdrawn, altered, missing or malformed evidence. Never serve receipt files by URL.

## Backup and recovery

Set `DB_PATH`, `BACKUP_DIR` (0700), `GNUPGHOME` and `BACKUP_RECIPIENT` (independently verified 40-hex GPG fingerprint). Import only the public encryption key on the server. Keep the decryption key separately in recoverable offline storage. For off-host backups, set `BACKUP_REMOTE=s3://private-bucket/autoethsearch` and configure a dedicated short-lived uploader identity with PutObject access only to this path. Set provider-side retention and deletion protection separately.

Run `bin/node bundle/autoresearch/ops/recovery.mjs` with these settings before enabling off-host uploads. It checks the keyring permissions, refuses secret keys and encrypts a fixed test message to the selected fingerprint without reading the database or contacting storage. A passing check cannot confirm bucket permissions, retention or access to the matching decryption key.

1. Run `bash bundle/autoresearch/ops/run.sh backup` while the service is active. SQLite copies committed WAL data, then the job checks integrity, encrypts and optionally uploads with an explicit checksum and a unique create-only key. A successful job writes `BACKUP_DIR/latest.json` and keeps 96 local encrypted snapshots. No remote URI means local-only recovery. Retain the receipt with the deployed release and catalog IDs in an independent trusted log.
2. On an isolated recovery host, retrieve the ciphertext with a separate read identity. Compare the receipt against that log. Encryption alone does not authenticate the sender. Use the offline keyring with an unlocked decryption key. Run `node autoresearch/ops/backup.mjs restore "$archive" "$sha256" "$unused_path"` from the matching release checkout. The command checks the digest and database, clears authentication, connection grants, request receipts and cached upstream heads, and refuses to overwrite an existing file.
3. Compare output counts with the receipt. Run `DB_PATH="$unused_path" node autoresearch/ops/admin.mjs verify`, check the audit checkpoint and review any newer redactions or corrections. Exercise an isolated service on loopback and confirm health and status. Rehearse after schema or key changes and regularly download a real off-host sample.
4. For actual recovery, stop public access, the service and maintenance timers. Preserve the existing DB and every WAL, SHM and journal file together. Install the verified replacement with owner-only permissions and matching approved catalog and release. Keep access closed until later privacy changes are reapplied, upstream checks pass and state is reconciled. Resume services, tell contributors to sign in and pair again, and verify another backup.

## Public fallback and alerts

Set `PUBLIC_ORIGIN=https://autoethsearch.org`. The monitor, publisher and receipt collector use anonymous reads only. Set `EXPORT_DIR` to a separate directory and optionally `EXPORT_REMOTE=s3://public-snapshots/autoethsearch` with its own restricted upload identity. Run `bash bundle/autoresearch/ops/run.sh publish`. It writes a read-only HTML page, a content-addressed catalog with audit checkpoint, and a manifest. The local directory retains 96 catalog versions. Serve the exported files from independent storage and check the timestamp and manifest digest before directing readers there during an outage. Preserve API and OAuth paths on the primary origin. Recovery routing is an operator action.

Run `bash bundle/autoresearch/ops/run.sh monitor` from an independent host with `MONITOR_STATE` set to a persistent file. A separate local instance can set `BACKUP_RECEIPT` and `EXPORT_MANIFEST` to the respective latest JSON files. It checks homepage, database health, readiness, upstream ages and incidents. The file checks require timestamps within 35 minutes and a remote backup URI. An unhealthy check exits nonzero. Optionally set `ALERT_PROGRAM` to a trusted absolute executable receiving status JSON on stdin. It receives transitions, hourly reminders and recovery. Confirm delivery and monitor the job itself from outside the application host. Check disk use, request budgets and remote object retention as the catalog grows.

Set `LOCAL_BACKUP_DIR` on the application host to the private directory of local SQLite snapshots named like `2026-01-01T10-15-00.db`. The monitor checks the newest file's permissions, modification time, schema, SQLite consistency and foreign keys. Keep this enabled even when an off-host backup is available. The remote backup and public export checks also verify the file digest relative to each receipt. They cannot detect an object deleted from a remote bucket. Test restore separately.

For external notifications, set `ALERT_WEBHOOK_FILE` to an operator-owned file (0600) containing only a private HTTPS webhook URL. Keep that URL out of source control, chat and command arguments. Choose a private operator channel and authorize delivery before enabling the setting. Discord and Slack webhooks receive a short status message. Other receivers get JSON with service, status, timestamp and issue codes. Failed deliveries are retried on the next check if the incident persists. The existing `ALERT_PROGRAM` may remain enabled for local logging. A host monitor cannot notify during a full host outage. Run a second monitor separately with just the public origin, state file and alert destination to cover that case.

The optional systemd user unit templates run every 15 minutes. Install both templates into `~/.config/systemd/user/` and provide an owner-only `~/.config/autoethsearch/<job>.ops` file with absolute paths for each configured job. Test the job first, then reload the user manager and enable only the corresponding `autoethsearch-ops@<job>.timer`. Available jobs are `backup`, `publish`, `monitor` `reproduce` and `mirror`. Use separate credentials per job. Jobs hold a shared release lock. The installer uses an exclusive lock.

## Release and rollback

Use `main` for deployments, catalog sync and new protocol reviews. Point the
host's separate `sync.sh` at `refs/heads/main` during cutover. Keep the public
compatibility branch referenced by Join v0.3 unchanged. Agents compare their
instructions against the exact release bytes at that URL.

Use an operator-controlled copy of `deploy.sh`. On an isolated build host without service credentials, run `bash deploy.sh verify "$repo" "$commit"` on a reviewed full commit ID. Retain the printed archive SHA256 after tests and review. For installation, use the canonical HTTPS origin ending in `.git`, the current `main` tip and the independently recorded digest. A changed `protocol.mjs` requires the owner's exact approved SHA256 in `$AUTOETHSEARCH_ROOT/approved-protocol.sha256`, provisioned outside the release. The installer consumes it on success.

```bash
export AUTOETHSEARCH_ROOT="$HOME/.local/share/autoethsearch"
bash deploy.sh install "$repo" "$commit" "$archive_sha256"
```

This updates an existing service with `bin/node`, `bundle`, `release`, `catalog-base`, `data/preview.db` and the Autoethsearch service, tunnel, sync timer and local backup unit. It checks ancestry, stops catalog sync, invokes the existing local backup, closes public access, saves the old bundle and database, starts the new release and checks the local socket before reopening. A failed smoke check restores the stopped-service snapshot, bundle and catalog markers together. Keep the printed rollback directory private. Check the public monitor, feed, OAuth, assignments, release markers and timers after installation. After public writes resume, reconcile those writes before any rollback. Never blindly replace a newer database with a pre-release copy.
