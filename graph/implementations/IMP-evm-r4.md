---
id: IMP-evm-r4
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
baseline: R4
pins:
- pin: PIN-R4-evm
  path: evm/src/LeanSphincs.sol
  blob: fb6e966b867d18a3b920693fb4825feeadd77f52
  permalink: https://github.com/ethereum/lean-sphincs/blob/127faea02be58704e5c67a94e0b6a5556df5fd89/evm/src/LeanSphincs.sol
license: MIT
links:
- type: implements
  target: SPC-overview-r4
---

# Compare Solidity verification with Lean

Map the verifier input layout and return convention to the Lean verification interface.

[Read the pinned source](https://github.com/ethereum/lean-sphincs/blob/127faea02be58704e5c67a94e0b6a5556df5fd89/evm/src/LeanSphincs.sol).
