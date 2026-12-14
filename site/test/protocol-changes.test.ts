import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { changedSpan, protocolChanges } from "../src/lib/protocol-changes.ts";

describe("signed protocol comparisons", () => {
  it("finds the new idle rule without treating the existing offline limits as new", () => {
    const release = (v: string) => readFileSync(`protocol/versions/protocol-v${v}.txt`, "utf8");
    const changes = protocolChanges(release("1.2.2"), release("1.2.4"));
    expect(changes.find(c => c.key === "11.4")).toMatchObject({ kind: "Added", to: expect.stringContaining("stay in the same session") });
    expect(changes.some(c => ["A8", "A9", "F4", "10.1"].includes(c.key))).toBe(false);
  });

  it("preserves deletions, repeated headings, and moved text", () => {
    const a = "1.1  A\n", b = "1.2  B\n";
    expect(protocolChanges(a + b, a)).toEqual([{ key: "1.2", kind: "Removed", from: b }]);
    expect(protocolChanges(a + b, b + a)).toEqual([{ key: "Full document", kind: "Reordered", from: a + b, to: b + a }]);
    expect(protocolChanges(a + a, a + a + b)[0]?.from).toEqual(a + a);
  });

  it("marks the changed range while preserving blank lines and terminal newlines", () => {
    expect(changedSpan("a\n\nnew\nb\n", "a\nold\nb\n")).toEqual(["a\n", "\nnew\n", "b\n"]);
    expect(changedSpan("a\nb", "a\nextra\nb")).toEqual(["a\n", "", "b"]);
  });
});
