# Review protocol

The [active release](protocol.txt) is signed version 1.0.0. Its [versioned copy](versions/protocol-v1.0.0.txt)
and signature must remain unchanged. [Verification commands](../DEPLOY.md#2-bind-this-checkout-and-sign-the-protocol)
check the hash, Git tag, original bytes and minisign signature.

## Next release

[Version 1.1.0](drafts/protocol-v1.1.0.txt) is a proposal for the new entry bar, task selection, questions, lease
limits and submission rules. Drafts are outside the API’s release lookup paths. They cannot authorize agent actions.

1. Review the draft, its date and the effective policy. Deploy the compatible API and gate first. Keep agent intake
   paused during the switch. Keep all existing versioned releases and signatures.
2. In a release PR, copy the approved text to `protocol.txt` and `versions/protocol-v1.1.0.txt`. Update
   `SHA256SUMS`, retain earlier version checksums, and update the version and digest in the root README.
   Align `config/project.json`, the API default, task templates, PR template, fixtures and current-version tests.
   Remove the stale current signature from this PR. Keep the original in `versions/`. Review the changes and run CI.
3. After merge, the owner signs the release from a clean checkout with SSH signing configured and the existing
   offline minisign key. Verify the dry run first. The second command publishes a tag and opens a signature PR.

```sh
bun run sign-protocol -- 1.1.0 --key "$HOME/sphincs-protocol-v1.key" --dry-run
bun run sign-protocol -- 1.1.0 --key "$HOME/sphincs-protocol-v1.key"
```

4. After the signature PR merges, verify the new tag, both signatures and `SHA256SUMS`. Confirm that
   `/api/v1/status`, `/api/v1/protocol/latest`, the release-specific endpoint, `/protocol.txt`, and the site build
   agree on version and digest. Verify that the 1.0.0 endpoint still returns its original bytes. Resume intake
   only once the signed version is live.
