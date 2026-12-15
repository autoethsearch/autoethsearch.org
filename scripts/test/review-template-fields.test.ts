import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it.each(["object-review", "finding-review", "reproduce", "statement-check"])(
  "%s includes both assignment identifiers in the PR form",
  kind => {
    const template = readFileSync(`protocol/templates/${kind}.md`, "utf8");
    expect(template).toContain("- task: {{task_id}}\n- lease: {{lease_id}}");
  },
);
