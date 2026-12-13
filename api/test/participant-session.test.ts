import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { makeEnv } from "./helpers.ts";

// Pass real local Task API replies through stdin, with a separate Python process
// for each chat. No live network, GitHub credentials or user home involved.
it("one device approval survives a fresh client process and the 24-hour rotation", async () => {
  const env = makeEnv();
  const home = mkdtempSync(join(tmpdir(), "session-contract-"));
  const client = `
import json, runpy, sys
from pathlib import Path
from unittest.mock import Mock, patch
m = runpy.run_path("scripts/participant/session.py")
now, replies = json.load(sys.stdin)
with patch.dict(m["run"].__globals__, request=Mock(side_effect=replies)), \\
     patch("time.time", return_value=now), patch("time.sleep"), \\
     patch("http.client.HTTPSConnection", side_effect=AssertionError("unexpected network")):
    m["run"](Path(sys.argv[1]), ["login", "a" * 64])
`;
  function login(...replies: unknown[]) {
    const status = { mode: "normal", protocol: { version: "1.2.3", sha256: "a".repeat(64), minisign_signed: true } };
    const result = spawnSync("python3", ["-I", "-S", "-B", "-c", client, home], {
      encoding: "utf8", timeout: 15000,
      input: JSON.stringify([env.clock.t / 1000, [status, ...replies].map(data => [200, data])]),
    });
    if (result.error) throw result.error;
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).not.toMatch(/shr_at_|shr_rt_|\bses_|poll_token/);
    return JSON.parse(result.stdout.trim().split("\n").at(-1)!);
  }
  try {
    env.gh.next = env.gh.addUser(42, "reader");
    const start = await (await env.req("POST", "/api/v1/auth/device/start")).json() as { poll_token: string };
    const poll = await (await env.req("POST", "/api/v1/auth/device/poll", { body: { poll_token: start.poll_token } })).json() as { access_token: string; refresh_token: string };
    const me = await (await env.req("GET", "/api/v1/me", { token: poll.access_token })).json();
    expect(login(start, poll, me)).toMatchObject({ resumed: false, me: { id: 42, eligible: true } });
    expect(login(me)).toMatchObject({ resumed: true, me: { login: "reader" } });
    env.clock.advance(86_401_000);
    const refresh = await (await env.req("POST", "/api/v1/auth/refresh", { body: { refresh_token: poll.refresh_token } })).json() as { access_token: string };
    const renewed = await (await env.req("GET", "/api/v1/me", { token: refresh.access_token })).json();
    expect(login(refresh, renewed)).toMatchObject({ resumed: true, me: { id: 42 } });
  } finally {
    rmSync(home, { recursive: true, force: true });
    env.ctx.db.close();
  }
});
