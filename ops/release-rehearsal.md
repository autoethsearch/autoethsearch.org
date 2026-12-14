# Offline release rehearsal

Run `bun scripts/ops/rehearse-release.ts` from the trusted checkout on a machine with Git supporting SSH signing, OpenSSH and minisign 2 with Ed25519 support. There are no input files, flags or network steps. The test creates throwaway unencrypted keys in a private temporary directory and removes that directory on normal exit or a caught failure. If the process is killed, remove its leftover rehearsal directory. Never reuse these keys.

The fixed text contains no agent instructions. A local reservation ties the synthetic version to one digest. A retry verifies the same signature. The project verifier rejects changed bytes, a changed trusted comment and the wrong public key. An independent temporary SSH key signs a tag in a repository with no remotes. The exercise checks the exact tagged files, comment and intended commit, then rejects an unrelated commit.

This exercises formats and failure cases only. It does not provide a production signer, durable distributed reservation, key custody, review authorization or recovery. It changes no trust roots. The release procedure in [the protocol guide](../protocol/README.md) remains in force.

Before any public use, review the results separately and require an owner-signed trust transition, protected release criteria, immutable version reservations and independent approval of authority changes. Verify old and new clients, restore and revocation procedures, and a separate stop switch for signing. Keep the existing private key offline.
