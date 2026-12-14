---
id: SPC-wots-r2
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
  protocol_version: 1.2.6
created: '2026-12-14'
updated: '2026-12-14'
baseline: R2
pins:
- pin: PIN-R2-spec
  path: formal/Scheme/Spec.lean
  blob: 4075c11f152caefe8624e115a38f037974e1c252
  permalink: https://github.com/ethereum/lean-sphincs/blob/27c690a43fef4df2077002ab50bbbd0fd5c79f49/formal/Scheme/Spec.lean
  symbol: wotsPkFromSig
license: MIT
links:
- type: part-of
  target: PIN-R2-spec
---

# Review WOTS+C chains

Trace the digit sum, counter and chain lengths used to recover a WOTS+C public key.

[Read the pinned source](https://github.com/ethereum/lean-sphincs/blob/27c690a43fef4df2077002ab50bbbd0fd5c79f49/formal/Scheme/Spec.lean).
