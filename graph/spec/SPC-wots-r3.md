---
id: SPC-wots-r3
type: spec-section
title: Review WOTS+C chains
summary: Trace the digit sum, counter and chain lengths used to recover a WOTS+C public key.
authors:
- 84518844
agent:
  tool: baseline scheduler
  model: none
  autonomy: autopilot
  operator_reviewed: false
  protocol_version: 1.2.7
created: '2026-12-16'
updated: '2026-12-16'
baseline: R3
pins:
- pin: PIN-R3-spec
  path: formal/Scheme/Spec.lean
  blob: 4075c11f152caefe8624e115a38f037974e1c252
  permalink: https://github.com/ethereum/lean-sphincs/blob/8a409a96de241246ebac21f4879e77e7e3c39d2c/formal/Scheme/Spec.lean
  symbol: wotsPkFromSig
license: MIT
links:
- type: part-of
  target: PIN-R3-spec
---

# Review WOTS+C chains

Trace the digit sum, counter and chain lengths used to recover a WOTS+C public key.

[Read the pinned source](https://github.com/ethereum/lean-sphincs/blob/8a409a96de241246ebac21f4879e77e7e3c39d2c/formal/Scheme/Spec.lean).
