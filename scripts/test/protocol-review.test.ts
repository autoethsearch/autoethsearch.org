import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { changesRelease, ownerApproved, PROTOCOL_OWNER } from "../../checker/src/protocol-review.ts";
import { verifyProtocolReview } from "../ops/verify-protocol-review.ts";

const head = "b".repeat(40);
const merge = "a".repeat(40);
const approval = { user: { id: PROTOCOL_OWNER }, state: "APPROVED", commit_id: head };
const comment = { ...approval, state: "COMMENTED", body: "/approve-protocol " + head };

it("requires the latest owner decision for exactly this head", () => {
  expect(ownerApproved([approval], 5, head)).toBe(true);
  for (const state of ["DISMISSED", "CHANGES_REQUESTED"]) {
    expect(ownerApproved([approval, { ...approval, state }], 5, head)).toBe(false);
  }
  expect(ownerApproved([{ ...approval, user: { id: 1 } }], 5, head)).toBe(false);
  expect(ownerApproved([approval], 5, merge)).toBe(false);
  expect(ownerApproved([comment], 5, head)).toBe(false);
  expect(ownerApproved([comment], PROTOCOL_OWNER, head)).toBe(true);
  expect(ownerApproved([comment], PROTOCOL_OWNER, merge)).toBe(false);
  expect(ownerApproved([{ ...comment, body: "looks good" }], PROTOCOL_OWNER, head)).toBe(false);
});

it("protects the current release and both sides of renames without blocking proposals", () => {
  for (const path of ["protocol/protocol.txt", "protocol/SHA256SUMS", "protocol/versions/protocol-v1.2.7.txt.github.json",
    "site/public/protocol.txt", "site/src/pages/swarm/protocol-[version].txt.ts"]) {
    expect(changesRelease([{path}])).toBe(true);
    expect(changesRelease([{path: "docs/a.md", previous: path}])).toBe(true);
  }
  expect(changesRelease([{path: "docs/a.md", status: "renamed"}])).toBe(true);
  expect(changesRelease([{path: "protocol/drafts/protocol-v1.2.7.txt"}])).toBe(false);
});

it("checks merged main, paginated reviews, reviewed bytes and merged bytes before site publication", async () => {
  const sha256 = createHash("sha256").update("protocol").digest("hex");
  const release = { version: "1.2.7", sha256, approver_id: PROTOCOL_OWNER, pr: 42 };
  const pr = { merged: true, number: 42, base: { repo: { id: 1494257570 }, ref: "main" },
    user: { id: 5 }, head: { sha: head }, merge_commit_sha: merge };
  const file = (text: string) => ({ type: "file", encoding: "base64", content: Buffer.from(text).toString("base64") });
  const fixtures = new Map<string, unknown>([
    ["pulls/42", pr], ["pulls/42/reviews?per_page=100&page=1", Array(100).fill(approval)],
    ["pulls/42/reviews?per_page=100&page=2", []],
    ["contents/protocol/protocol.txt?ref=" + head, file("protocol")],
    ["contents/protocol/protocol.txt?ref=" + merge, file("protocol")],
  ]);
  const request = (async (url: string) => Response.json(fixtures.get(url.replace("https://api.github.com/repos/autoethsearch/autoethsearch.org/", "")))) as typeof fetch;
  await verifyProtocolReview(release, request);
  for (const sha of [head, merge]) {
    const path = "contents/protocol/protocol.txt?ref=" + sha;
    fixtures.set(path, file("other"));
    await expect(verifyProtocolReview(release, request)).rejects.toThrow("differs");
    fixtures.set(path, file("protocol"));
  }
  fixtures.set("pulls/42/reviews?per_page=100&page=2", [{ ...approval, state: "DISMISSED" }]);
  await expect(verifyProtocolReview(release, request)).rejects.toThrow("approval");
  pr.merged = false;
  await expect(verifyProtocolReview(release, request)).rejects.toThrow("merged");
});
