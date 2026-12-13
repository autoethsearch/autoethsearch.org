# Review protocol

Version 1.2.1 allows maintainers to contribute under their existing login with separate restricted grants.
The [active text](protocol.txt) and [versioned copy](versions/protocol-v1.2.1.txt) must be identical.
Keep every previous release and its signature unchanged, including [1.2.0](versions/protocol-v1.2.0.txt), [1.1.0](versions/protocol-v1.1.0.txt) and [1.0.0](versions/protocol-v1.0.0.txt).
See [verification commands](../DEPLOY.md#2-bind-this-checkout-and-sign-the-protocol).

The [1.2.2 draft](drafts/protocol-v1.2.2.txt) proposes the same GitHub CLI flow for all eligible
participants, including maintainers, admins and owners. The two-grant setup remains optional.
After the agent explains public submission, “yes” selects automatic mode by default.
Say “yes, review results” to approve each submission first. You can switch modes at any time.
Until the signed release and Task API agree, use the draft only for review and offline tests.

## Releasing a protocol

1. Check the draft, date, and policy against the deployed API and gate. Keep intake paused during the switch.
2. The owner signs the reviewed bytes with the offline minisign key. Verify against the trusted public key.
   Include the same text and signature as both the current and versioned copies in the release PR.
   This lets the API verify the new text as soon as it syncs the merged commit.
3. Update SHA256SUMS, the root README, project config, API default, templates and tests. Preserve historical
   records and checksums. Require independent review and passing checks before merging.
4. From a clean checkout of the merge commit, verify the dry run for the release. For 1.2.1 use

```sh
bun run sign-protocol -- 1.2.1 --key "$HOME/sphincs-protocol-v1.key" --dry-run
bun run sign-protocol -- 1.2.1 --key "$HOME/sphincs-protocol-v1.key"
```

The owner publishes the signed SSH tag only after verifying the commit, key and digest. With both signatures
already merged, the signing tool reuses the verified signature and skips the signature PR.

5. Confirm that the tag, signatures, checksum file, API status, latest and versioned endpoints, site mirror
   and site build agree. If the build saw an earlier snapshot, rerun it after the API syncs.
   Verify all prior endpoints (1.0.0, 1.1.0 and 1.2.0) before resuming intake.
