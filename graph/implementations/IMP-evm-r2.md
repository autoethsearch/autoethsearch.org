---
id: IMP-evm-r2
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
  protocol_version: 1.2.6
created: '2026-12-14'
updated: '2026-12-14'
baseline: R2
pins:
- pin: PIN-R2-evm
  path: evm/src/LeanSphincs.sol
  blob: fb6e966b867d18a3b920693fb4825feeadd77f52
  permalink: https://github.com/ethereum/lean-sphincs/blob/27c690a43fef4df2077002ab50bbbd0fd5c79f49/evm/src/LeanSphincs.sol
license: MIT
links:
- type: implements
  target: SPC-overview-r2
---

# Compare Solidity verification with Lean

Map the verifier input layout and return convention to the Lean verification interface.

[Read the pinned source](https://github.com/ethereum/lean-sphincs/blob/27c690a43fef4df2077002ab50bbbd0fd5c79f49/evm/src/LeanSphincs.sol).
