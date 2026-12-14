---
id: IMP-generator-r2
type: implementation
title: Trace generation of the EVM verifier
summary: Map parameter sources to generated outputs and document how to identify a matching revision.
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
- pin: PIN-R2-tooling
  path: evm/gen.py
  blob: af6e41845c5b25e4ce3b073bc65fe2a0cc9d0d5c
  permalink: https://github.com/ethereum/lean-sphincs/blob/27c690a43fef4df2077002ab50bbbd0fd5c79f49/evm/gen.py
license: MIT
links:
- type: implements
  target: SPC-overview-r2
---

# Trace generation of the EVM verifier

Map parameter sources to generated outputs and document how to identify a matching revision.

[Read the pinned source](https://github.com/ethereum/lean-sphincs/blob/27c690a43fef4df2077002ab50bbbd0fd5c79f49/evm/gen.py).
