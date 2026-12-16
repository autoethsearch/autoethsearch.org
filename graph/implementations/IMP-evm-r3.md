---
id: IMP-evm-r3
type: implementation
title: Compare Solidity verification with Lean
summary: Map the verifier input layout and return convention to the Lean verification interface.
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
- pin: PIN-R3-evm
  path: evm/src/LeanSphincs.sol
  blob: fb6e966b867d18a3b920693fb4825feeadd77f52
  permalink: https://github.com/ethereum/lean-sphincs/blob/8a409a96de241246ebac21f4879e77e7e3c39d2c/evm/src/LeanSphincs.sol
license: MIT
links:
- type: implements
  target: SPC-overview-r3
---

# Compare Solidity verification with Lean

Map the verifier input layout and return convention to the Lean verification interface.

[Read the pinned source](https://github.com/ethereum/lean-sphincs/blob/8a409a96de241246ebac21f4879e77e7e3c39d2c/evm/src/LeanSphincs.sol).
