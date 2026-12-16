---
id: IMP-signer-r4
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
baseline: R4
pins:
- pin: PIN-R4-signer
  path: evm/sphincs.py
  blob: 7c8a3ad1c916365a0f3546648fe0072fc7bb1749
  permalink: https://github.com/ethereum/lean-sphincs/blob/127faea02be58704e5c67a94e0b6a5556df5fd89/evm/sphincs.py
license: MIT
links:
- type: implements
  target: SPC-overview-r4
---

# Compare Python signing with Lean

Trace the reference signing flow against the specification, including profile and message handling.

[Read the pinned source](https://github.com/ethereum/lean-sphincs/blob/127faea02be58704e5c67a94e0b6a5556df5fd89/evm/sphincs.py).
