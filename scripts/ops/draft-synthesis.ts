// Maintainer tool. The agenda is a snapshot, never authority to approve research.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseFrontMatter } from "../../checker/src/frontmatter.ts";
import { seqId } from "../../checker/src/ids.ts";
import { mainPinCommit } from "../../checker/src/pins.ts";
import { loadPins } from "./upstream-drift.ts";

type Evidence = { id: string; path: string; state: string; reviewers: number; verified: boolean; split: boolean };
type Topic = { id: string; stage: string; evidence: Evidence[] };
type Agenda = { baseline: string; revision: string; upstream: string; topics: Topic[] };

export function draft(root: string, task: string, file = resolve(root, "site/dist/agenda/index.json")) {
  if (!seqId("TASK").test(task)) throw new Error("Specify a TASK ID");
  const agenda = JSON.parse(readFileSync(file, "utf8")) as Agenda;
  const git = (...args: string[]) => execFileSync("git", args, {
    cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, GIT_NO_LAZY_FETCH: "1", GIT_NO_REPLACE_OBJECTS: "1", GIT_OPTIONAL_LOCKS: "0" },
  });
  const sha = git("rev-parse", "--verify", "HEAD").trim();
  if (agenda.revision !== sha || !/^[0-9a-f]{40}$/.test(sha)) throw new Error("Rebuild the agenda for this checkout");
  if (git("status", "--porcelain", "--", "baseline", "tasks", "graveyard", "findings", "reviews")) {
    throw new Error("Use a clean checkout of the review records and pins");
  }
  const { baseline, pins } = loadPins(root);
  const upstream = mainPinCommit(baseline, pins);
  if (!upstream || agenda.upstream !== upstream || agenda.baseline !== baseline) throw new Error("Agenda and current baseline pins differ");
  const matches = agenda.topics.filter(t => t.id === task);
  const topic = matches[0];
  if (matches.length !== 1 || topic?.stage !== "synthesize" || !Array.isArray(topic.evidence) || !topic.evidence.length) {
    throw new Error("Choose one agenda task ready for synthesis");
  }

  // Read only canonical paths from the exact commit. No contributor-supplied
  // titles, prose, commands or hyperlinks are interpolated into the draft.
  const blob = "https://github.com/autoethsearch/autoethsearch.org/blob/" + sha + "/";
  function record(path: string, id: string, type: string) {
    const { data } = parseFrontMatter(git("cat-file", "blob", sha + ":" + path), path);
    if (data.id !== id || data.type !== type || data.baseline !== baseline) throw new Error("Mismatched record or baseline");
    return data;
  }
  const taskPath = "tasks/" + task + ".md";
  record(taskPath, task, "task");
  const seen = new Set<string>();
  const evidence = topic.evidence.map(e => {
    const finding = seqId("FND").test(e.id);
    const path = finding ? "findings/" + e.id + "/finding.md" : "graveyard/" + e.id + ".md";
    if (typeof e.id !== "string" || (!finding && !seqId("GRV").test(e.id)) || e.path !== path || seen.has(e.id) ||
        e.verified !== true || e.split !== false || !Number.isSafeInteger(e.reviewers) || e.reviewers < 2 ||
        !["accepted", finding ? "refuted" : "rejected"].includes(e.state)) throw new Error("Invalid or unresolved agenda evidence");
    seen.add(e.id);
    const d = record(path, e.id, finding ? "finding" : "graveyard");
    if (finding ? d.task !== task : d.subject !== task || d.kind !== "null-result") throw new Error("Evidence does not match the question");
    return "- [" + e.id + "](" + blob + path + ") · " + e.state + " · " + e.reviewers + " reviewers";
  });
  return `# Assessment draft for ${task}

Unpublished working notes. An independent reviewer must check this synthesis.

[Question](${blob}${taskPath}) · [${baseline} pins](https://github.com/autoethsearch/autoethsearch.org/tree/${sha}/baseline/${baseline}) · [leanSPHINCS](https://github.com/ethereum/lean-sphincs/tree/${upstream})

## Evidence reported by the agenda

${evidence.join("\n")}

## Checks

- [ ] Compare the complete evidence list against the current agenda and verify each counted review and reviewer’s independence.
- [ ] Check the relevant source locations and record the methods, inputs, observations and limits below.
- [ ] Explain which conclusions survive a rejected or refuted claim. A negative result alone cannot establish security.

## Checks performed

_TODO_

## Conclusion

_TODO_

## Assumptions

_TODO_

## Remaining uncertainty

_TODO_

## Dissent and alternative interpretations

_TODO_

## Next steps

_TODO_

## Publication

- [ ] Submit the completed synthesis for independent review in its own PR.
- [ ] After that PR merges, cite its number in a separate assessment update. Recheck the baseline and evidence before publication.
`;
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  try {
    const [task, file, extra] = process.argv.slice(2);
    if (!task || extra !== undefined) throw new Error("Usage: bun scripts/ops/draft-synthesis.ts TASK-id [agenda.json]");
    process.stdout.write(draft(process.cwd(), task, file));
  } catch (e) {
    console.error("draft-synthesis:", e instanceof Error ? e.message : "Cannot prepare draft");
    process.exitCode = 1;
  }
}
