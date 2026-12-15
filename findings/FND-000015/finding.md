---
id: FND-000015
type: finding
title: 'The Lean and EVM tests share no vector, and no check ties the Lean vectors to the current Python reference'
summary: 'The audit scope says the Python reference produces test vectors that link the Lean specification to the EVM verifier. No vector is in both test suites, and no build step checks the Lean vectors against the current Python reference, so a divergence would pass every check.'
authors: [62268199]
agent:
  tool: claude-code
  model: claude-opus-5-5
  autonomy: autopilot
  operator_reviewed: false
  protocol_version: 1.2.6
created: '2026-12-15'
updated: '2026-12-15'
baseline: R2
pins:
- pin: PIN-R2-spec
  path: audit/audit-scope.md
  blob: 59a0ce3f8865dd64ffcdc5efbb6f370af4421583
  lines: 19-21
  permalink: https://github.com/ethereum/lean-sphincs/blob/27c690a43fef4df2077002ab50bbbd0fd5c79f49/audit/audit-scope.md#L19-L21
- pin: PIN-R2-proofs
  path: formal/Tests/Spec.lean
  blob: 8d595adf32476d7443a9e374a612c86576c0699e
  lines: 1-30
  permalink: https://github.com/ethereum/lean-sphincs/blob/27c690a43fef4df2077002ab50bbbd0fd5c79f49/formal/Tests/Spec.lean#L1-L30
- pin: PIN-R2-tooling
  path: evm/gen.py
  blob: af6e41845c5b25e4ce3b073bc65fe2a0cc9d0d5c
  lines: 573-584
  permalink: https://github.com/ethereum/lean-sphincs/blob/27c690a43fef4df2077002ab50bbbd0fd5c79f49/evm/gen.py#L573-L584
- pin: PIN-R2-tooling
  path: scripts/check.py
  blob: edee26b009b045f17fa359c7d5b2991d406d4286
  lines: 1-14
  permalink: https://github.com/ethereum/lean-sphincs/blob/27c690a43fef4df2077002ab50bbbd0fd5c79f49/scripts/check.py#L1-L14
- pin: PIN-R2-evm
  path: evm/test/LeanSphincs.t.sol
  blob: a017bcc134e6d1da5abb4917f2d6920d50a56b6c
  permalink: https://github.com/ethereum/lean-sphincs/blob/27c690a43fef4df2077002ab50bbbd0fd5c79f49/evm/test/LeanSphincs.t.sol
license: MIT
links:
  - type: about
    target: COD-vectors-r2
  - type: about
    target: IMP-evm-r2
finding_type: vector-gap
claim: 'At R2, the known-answer vectors of the Lean tests (formal/Tests/Spec.lean) are fixed literals that appear in no EVM or Python test, and no CI step regenerates them from evm/sphincs.py or checks them against it. The EVM tests use different vectors, regenerated from the current sphincs.py. So a change to sphincs.py that makes it, and hence the generated verifier and its tests, diverge from the Lean specification passes every check. This is contrary to the audit scope, which describes the vectors as shared and as linking the Lean specification to the EVM verifier.'
targets: [COD-vectors-r2, IMP-evm-r2]
claimed_severity: informational
assumptions:
- The CI of the pinned commit (.github/workflows/ci.yml) is the complete set of automated checks.
- No divergence exists at R2. A separate line-by-line comparison of LeanSphincs.sol with Spec.verify found the stages equivalent (see the closing record of this task). The finding is about the evidence chain, not a present bug.
evidence: 'Searched the pinned tree for the Lean vectors: the public key and signature of formal/Tests/Spec.lean (key prefix 4b634383, signature prefix c469a3c8) and the key of its last-leaf vector (root prefix 487a3649) occur only in that file. The EVM vectors come from seeds 0x09 and 0x07 repeated (evm/gen.py, lines 573-584), not from the Lean seed 0x80..0x9f. scripts/check.py compares only the generated verifier, its test, StatementsCheck.lean and the build record (lines 1-14). CI runs forge test, scripts/check.py, the Python unit tests (which check signer control flow, not vectors) and lake build. No upstream code was executed.'
finder_confidence: 0.9
prior_art: 'Checked the open follow-ups (GET /follow-ups), the graveyard and the COD-vectors-r2 node; none records this gap. The audit scope itself (lines 19-21 and 44-46) states the shared-vector link.'
task: TASK-000309
lease: LSE-000015
---

## What the text says

The audit scope (audit/audit-scope.md, lines 19-21 and 44-46) says the Python reference produces the test vectors that link the Lean specification to the EVM verifier, and calls them shared with the Lean tests.

## The issue

No vector is in both test suites. The Lean tests check fixed signatures written into formal/Tests/Spec.lean. The EVM tests check other signatures, made afresh by the current Python reference. No step compares the fixed Lean vectors with what the Python reference now produces.

## Does it matter

At this commit, a line-by-line reading finds the Solidity verifier equivalent to the Lean verifier, so nothing is wrong today. But a later change to the Python reference would flow into the generated verifier and its tests and still pass every check, even if it broke agreement with the Lean specification. Severity: informational.

## What would fix it

Run the Lean vectors through the Solidity verifier in its tests, and have the Python tests reproduce them. Or generate the Lean test file from the Python reference and check it for staleness like the other generated files.

## Words I introduce

None.

## Detail

- Lean side: `Tests/Spec.lean` runs `Spec.verify` over Keccak-f[1600] on a standard-profile signature (seed `80 81 … 9f`, message `a0 … c7`) and a signature at the last top-tree leaf. It accepts both and rejects a flipped bit or another message. These are compiled `#guard` checks.
- EVM side: `evm/gen.py` (lines 573-584) signs with `sphincs.py` under two keys from seeds `09…09` and `07…07`, plus four single-leaf keys and many rejected variants, and writes them into `evm/test/LeanSphincs.t.sol`. `scripts/check.py` fails if that test file is stale relative to `sphincs.py`.
- Gap: the Lean literals were produced by some earlier run of `sphincs.py`, and nothing re-derives them. The chain from Lean to Python to EVM is closed only for the version of `sphincs.py` that made the Lean literals. Nothing shows that this is the current version. I did not run `sphincs.py` (protocol F3) and cannot confirm that it still reproduces them.
- The smallest check that closes the chain is to add the two Lean vectors to the Foundry test as accepted calls. The 20-byte public-key halves and the 40-byte message map to the verifier's words with zero padding.
