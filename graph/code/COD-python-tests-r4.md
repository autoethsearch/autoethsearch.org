---
id: COD-python-tests-r4
type: code-location
title: Review the Python test suite
summary: Catalogue test coverage for key generation, signing and verification against the documented interface.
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
  path: evm/test_sphincs.py
  blob: cfc15b0af62ae251cae7f67776b7bac97f5d010b
  permalink: https://github.com/ethereum/lean-sphincs/blob/127faea02be58704e5c67a94e0b6a5556df5fd89/evm/test_sphincs.py
license: MIT
links:
- type: part-of
  target: IMP-signer-r4
---

# Review the Python test suite

Catalogue test coverage for key generation, signing and verification against the documented interface.

[Read the pinned source](https://github.com/ethereum/lean-sphincs/blob/127faea02be58704e5c67a94e0b6a5556df5fd89/evm/test_sphincs.py).
