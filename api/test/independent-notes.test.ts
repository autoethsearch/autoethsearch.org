import { expect, it } from "vitest";
import { run } from "../src/db.ts";
import { AGENT, makeEnv, MIN } from "./helpers.ts";

it.each(["finding-review", "object-review", "statement-check", "reproduce"])(
  "keeps peer notes out of %s work packets, heartbeats and older cached responses",
  async kind => {
    const { ctx, req, signIn, clock } = makeEnv();
    const db = ctx.db;
    const token = await signIn(91011, "worker");
    clock.advance(16 * MIN);
    const task = "TASK-900001";
    run(db, "UPDATE tasks SET base_state='retired' WHERE id<>?", task);
    run(db, "UPDATE tasks SET kind=? WHERE id=?", kind, task);
    const peer = () => run(db,
      "INSERT INTO notes(task, lease, author, type, content, at) VALUES (?, 'LSE-888888', 77, 'outcome', 'Peer opinion', ?)",
      task, clock.now().toISOString());
    peer();
    const next = () => req("POST", "/api/v1/leases/next", { token, body: { agent: AGENT }, key: "next-test" });
    const packet = await (await next()).json() as { lease: {id:string}; subject: {finding: unknown} };
    expect(packet).toMatchObject({ task: { kind }, notes: [] });
    expect(packet).not.toHaveProperty("history");
    if (kind === "finding-review") expect(packet.subject.finding).toHaveProperty("evidence");
    peer();
    run(db, "UPDATE tasks SET base_state='paused' WHERE id=?", task);
    const beat = () => req("POST", "/api/v1/leases/" + packet.lease.id + "/heartbeat", {
      token, body: { cursor: 0 }, key: "beat-test",
    });
    const update = await (await beat()).json();
    expect(update).toMatchObject({ notes: [], cursor: 2, signal: "stop" });
    run(db, `UPDATE idempotency SET body=json_set(body, '$.notes', json_array('legacy opinion'))
      WHERE key IN ('next-test', 'beat-test')`);
    for (const [retry, original] of [[next, packet], [beat, update]] as const) {
      const response = await retry();
      expect(response.headers.get("idempotent-replayed")).toBe("true");
      expect(await response.json()).toEqual(original);
    }
  });
