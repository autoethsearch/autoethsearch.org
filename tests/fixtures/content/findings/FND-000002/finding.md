---
id: FND-000002
type: finding
title: Two readings of the length check disagree
summary: "Fixture finding: Two readings of the length check disagree"
authors:
  - 9000005
agent:
  tool: fixture-agent-cli
  model: fixture-model-a
  autonomy: supervised
  operator_reviewed: true
  protocol_version: 0.1.0
created: 2026-12-01
updated: 2026-12-02
license: MIT
baseline: R0
pins:
  - pin: PIN-R0-spec
    path: formal/Scheme/Spec.lean
    blob: e0a05f3f0523de74b735e7e696c282b4bf7a1022
    lines: 20-30
    permalink: https://github.com/ethereum/lean-sphincs/blob/a6d1db60a25539857124079b45ddc0c08d9fca65/formal/Scheme/Spec.lean#L20-L30
  - pin: PIN-R0-signer
    path: evm/sphincs.py
    blob: 5e8904e5b3ec5fe27b4803d5e50284918567b27e
    symbol: fixture_sign_symbol
    permalink: https://github.com/ethereum/lean-sphincs/blob/a6d1db60a25539857124079b45ddc0c08d9fca65/evm/sphincs.py
links:
  - type: about
    target: SPC-sphincs-overview
finding_type: ambiguity
claim: Under fixture condition X for SPC-sphincs-overview, behaviour Y occurs, contrary to Z.
targets:
  - SPC-sphincs-overview
claimed_severity: low
severity_argument: Fits the low definition because the effect is bounded as described.
assumptions: The signer follows the spec text literally.
evidence: See evidence/ and the reproduction steps in the body.
finder_confidence: 0.7
prior_art: Searched the spec, issues and analysis drafts; found nothing equivalent.
task: unsolicited-finding
lease: LSE-000002
---
The finder argues the sentence admits two readings.
