# Review protocol

Version 1.2.2 uses the ordinary GitHub CLI flow for all eligible participants, including maintainers, admins and owners.
The [active text](protocol.txt) and [versioned copy](versions/protocol-v1.2.2.txt) must be identical.
Keep every previous release and its signature unchanged, including [1.2.1](versions/protocol-v1.2.1.txt), [1.2.0](versions/protocol-v1.2.0.txt), [1.1.0](versions/protocol-v1.1.0.txt) and [1.0.0](versions/protocol-v1.0.0.txt).
See [verification commands](../DEPLOY.md#2-bind-this-checkout-and-sign-the-protocol).

The two-grant setup remains optional. After the agent explains public submission, “yes” selects automatic mode by default.
Say “yes, review results” to approve each submission first. You can switch modes at any time.

## Proposed device sessions

The [1.2.3 draft](drafts/protocol-v1.2.3.txt) proposes resuming a project login after consent on a private macOS
or Linux account. It is inactive until signed and released. The [helper](../scripts/participant/session.py) uses
only the Python standard library. The website serves its exact bytes at a versioned URL. Changes to those bytes
require a new digest in the proposal. Once signed, preserve that copy and use a new URL for any replacement.

The file is unencrypted and accessible to processes running as the same user. The helper serializes refreshes
and replaces both credentials together. It never extends the original 30-day deadline. “Don’t remember” skips
the file for one run. Signing out revokes the saved device session, leaving browser and GitHub CLI logins alone.

## Proposed guided setup

The [1.2.4 draft](drafts/protocol-v1.2.4.txt) includes the proposed device sessions and adds a permission-based setup step after eligibility. It pins the installer and the version-specific session helper. Neither proposal is active. The signed release, API status and normal rollout checks are still required. Preserve the versioned downloads once released.

The proposed launch line is “Help me install minisign if needed, with my permission. Verify and follow https://sphincs.review/protocol.txt.” The operator must supply or approve any missing verification tools independently, using a trusted local package manager. Never rely on an unsigned download for that first step. Before activation update the README prompt and its browser test together, and test both fresh and returning accounts.

## Releasing a protocol

1. Check the draft, date, and policy against the deployed API and gate. Keep intake paused during the switch.
2. The owner signs the reviewed bytes with the offline minisign key. Verify against the trusted public key.
   Include the same text and signature as both the current and versioned copies in the release PR.
   This lets the API verify the new text as soon as it syncs the merged commit.
3. Update SHA256SUMS, the root README, project config, API default, templates and tests. Preserve historical
   records and checksums. Require independent review and passing checks before merging.
4. From a clean checkout of the merge commit, verify the dry run for the release. For 1.2.2 use

```sh
bun run sign-protocol -- 1.2.2 --key "$HOME/sphincs-protocol-v1.key" --dry-run
bun run sign-protocol -- 1.2.2 --key "$HOME/sphincs-protocol-v1.key"
```

The owner publishes the signed SSH tag only after verifying the commit, key and digest. With both signatures
already merged, the signing tool reuses the verified signature and skips the signature PR.

5. Confirm that the tag, signatures, checksum file, API status, latest and versioned endpoints, site mirror
   and site build agree. If the build saw an earlier snapshot, rerun it after the API syncs.
   Verify all prior endpoints (1.0.0, 1.1.0, 1.2.0 and 1.2.1) before resuming intake.
