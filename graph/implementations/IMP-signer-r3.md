---
id: IMP-signer-r3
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
  protocol_version: 1.2.7
created: '2026-12-16'
updated: '2026-12-16'
baseline: R3
pins:
- pin: PIN-R3-signer
  path: evm/sphincs.py
  blob: 7c8a3ad1c916365a0f3546648fe0072fc7bb1749
  permalink: https://github.com/ethereum/lean-sphincs/blob/8a409a96de241246ebac21f4879e77e7e3c39d2c/evm/sphincs.py
license: MIT
links:
- type: implements
  target: SPC-overview-r3
---

# Compare Python signing with Lean

Trace the reference signing flow against the specification, including profile and message handling.

[Read the pinned source](https://github.com/ethereum/lean-sphincs/blob/8a409a96de241246ebac21f4879e77e7e3c39d2c/evm/sphincs.py).
