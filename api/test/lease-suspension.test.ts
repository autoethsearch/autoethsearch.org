import { expect, it } from "vitest";
import { allAudit } from "../src/audit.ts";
import { issueLease, leaseRow, parseAgent, release } from "../src/leases.ts";
import { control, verifyLease } from "../src/ops.ts";
import { requirePerson } from "../src/people.ts";
import { taskRow } from "../src/tasks.ts";
import { AGENT, makeEnv } from "./helpers.ts";

it("suspension revokes only active leases, blocks grace verification and never restores revoked work", async () => {
  const { ctx, signIn } = makeEnv();
  await signIn(881, "one");
  await signIn(882, "two");
  const issue = (id: number) => issueLease(ctx, requirePerson(ctx, id), taskRow(ctx, "unsolicited-finding")!, parseAgent(AGENT), "lease").id;
  const grace = issue(881);
  release(ctx, 881, grace, { reason: "submitted" }, "submit");
  const first = issue(881), second = issue(881), other = issue(882);
  const change = (action: string) => control(ctx, "operator:test", { person: 881, action, reason: "temporary hold" }, action);
  expect(verifyLease(ctx, { lease: grace })).toMatchObject({ valid: true, in_grace: true });
  expect(change("suspend")).toMatchObject({ revoked_leases: [first, second] });
  expect(change("suspend")).toMatchObject({ revoked_leases: [] });
  expect(verifyLease(ctx, { lease: grace })).toMatchObject({ valid: false, reason: "holder-suspended" });
  expect(verifyLease(ctx, { lease: other }).valid).toBe(true);
  expect(leaseRow(ctx, first)).toMatchObject({ state: "revoked", public_reason: "account-suspended" });
  expect(allAudit(ctx.db).filter(e => e.op === "lease.revoke").map(e => e.object)).toEqual([first, second]);
  change("unsuspend");
  expect(verifyLease(ctx, { lease: first })).toMatchObject({ valid: false, reason: "lease-revoked" });
  expect(leaseRow(ctx, second)?.state).toBe("revoked");
});
