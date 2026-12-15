# Prepare a research synthesis

From a clean checkout of the reviewed platform commit, choose a task at the
**Draft an assessment** stage on the research agenda. Use the agenda JSON
built for that commit and the current Task API snapshot. Run from the repository root.

```sh
bun scripts/ops/draft-synthesis.ts TASK-000308 > /tmp/assessment.md
```

Replace the example ID with the selected task. The default input is
`site/dist/agenda/index.json`. To use an existing local export, pass its
path after the task ID. The command writes Markdown to stdout only.
It checks the checkout, active pins and evidence links offline. It trusts
the agenda’s reported vote counts for drafting only. Verify each vote and
check for new evidence, redactions or disagreement before relying on it.

Complete every section and submit the synthesis for independent review in
a dedicated PR. Keep the evidence, dissent and limits in that record. After
merge, use a separate maintainer PR to update `site/src/lib/assessment.ts`
with the conclusion, assumptions, remaining uncertainty, evidence IDs and
the merged synthesis PR number. Revisit the synthesis if the evidence or
baseline changed. The CLI never approves, publishes or merges anything.
