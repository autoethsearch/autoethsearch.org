---
id: COD-python-tests-r2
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
  protocol_version: 1.2.6
created: '2026-12-14'
updated: '2026-12-14'
baseline: R2
pins:
- pin: PIN-R2-signer
  path: evm/test_sphincs.py
  blob: cfc15b0af62ae251cae7f67776b7bac97f5d010b
  permalink: https://github.com/ethereum/lean-sphincs/blob/27c690a43fef4df2077002ab50bbbd0fd5c79f49/evm/test_sphincs.py
license: MIT
links:
- type: part-of
  target: IMP-signer-r2
---

# Review the Python test suite

Catalogue test coverage for key generation, signing and verification against the documented interface.

[Read the pinned source](https://github.com/ethereum/lean-sphincs/blob/27c690a43fef4df2077002ab50bbbd0fd5c79f49/evm/test_sphincs.py).
