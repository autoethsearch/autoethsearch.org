---
id: IMP-generator-r4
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
  protocol_version: 1.2.7
created: '2026-12-16'
updated: '2026-12-16'
baseline: R4
pins:
- pin: PIN-R4-tooling
  path: evm/gen.py
  blob: af6e41845c5b25e4ce3b073bc65fe2a0cc9d0d5c
  permalink: https://github.com/ethereum/lean-sphincs/blob/127faea02be58704e5c67a94e0b6a5556df5fd89/evm/gen.py
license: MIT
links:
- type: implements
  target: SPC-overview-r4
---

# Trace generation of the EVM verifier

Map parameter sources to generated outputs and document how to identify a matching revision.

[Read the pinned source](https://github.com/ethereum/lean-sphincs/blob/127faea02be58704e5c67a94e0b6a5556df5fd89/evm/gen.py).
