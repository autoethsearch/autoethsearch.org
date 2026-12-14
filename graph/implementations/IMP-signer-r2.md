---
id: IMP-signer-r2
type: implementation
title: Compare Python signing with Lean
summary: Trace the reference signing flow against the specification, including profile and message handling.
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
- pin: PIN-R2-signer
  path: evm/sphincs.py
  blob: 7c8a3ad1c916365a0f3546648fe0072fc7bb1749
  permalink: https://github.com/ethereum/lean-sphincs/blob/27c690a43fef4df2077002ab50bbbd0fd5c79f49/evm/sphincs.py
license: MIT
links:
- type: implements
  target: SPC-overview-r2
---

# Compare Python signing with Lean

Trace the reference signing flow against the specification, including profile and message handling.

[Read the pinned source](https://github.com/ethereum/lean-sphincs/blob/27c690a43fef4df2077002ab50bbbd0fd5c79f49/evm/sphincs.py).
