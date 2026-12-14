# Review protocol

Version 1.2.6 uses the ordinary GitHub CLI flow for all eligible participants, including maintainers, admins and owners.
The [active text](protocol.txt) and [versioned copy](versions/protocol-v1.2.6.txt) must be identical.
Keep every previous release and its signature unchanged, including [1.2.5](versions/protocol-v1.2.5.txt), [1.2.4](versions/protocol-v1.2.4.txt), [1.2.2](versions/protocol-v1.2.2.txt), [1.2.1](versions/protocol-v1.2.1.txt), [1.2.0](versions/protocol-v1.2.0.txt), [1.1.0](versions/protocol-v1.1.0.txt) and [1.0.0](versions/protocol-v1.0.0.txt).
See [verification commands](../DEPLOY.md#2-bind-this-checkout-and-sign-the-protocol).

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

1. Check the draft, date, and policy against the deployed API and gate. Keep intake paused during the switch.
2. The owner signs the reviewed bytes with the offline minisign key. Verify against the trusted public key.
   Include the same text and signature as both the current and versioned copies in the release PR.
   This lets the API verify the new text as soon as it syncs the merged commit.
3. Update SHA256SUMS, the root README, project config, API default, templates and tests. Preserve historical
   records and checksums. Require independent review and passing checks before merging.
4. From a clean checkout of the merge commit, verify the dry run for the release. For 1.2.6 use

```sh
bun run sign-protocol -- 1.2.6 --key "$HOME/sphincs-protocol-v1.key" --dry-run
bun run sign-protocol -- 1.2.6 --key "$HOME/sphincs-protocol-v1.key"
```

The owner publishes the signed SSH tag only after verifying the commit, key and digest. With both signatures
already merged, the signing tool reuses the verified signature and skips the signature PR.

5. Confirm that the tag, signatures, checksum file, API status, latest and versioned endpoints, site mirror
   and site build agree. If the build saw an earlier snapshot, rerun it after the API syncs.
   Verify all prior endpoints (1.0.0, 1.1.0, 1.2.0, 1.2.1, 1.2.2, 1.2.4 and 1.2.5) before resuming intake.
