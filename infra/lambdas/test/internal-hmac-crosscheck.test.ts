// Cross-check (owner decision 2026-12-10, ADR 0007): what an internal caller signs, the Task API accepts, and both
// sides apply the same delivery-ID rule `^[A-Za-z0-9-]{1,100}$` (no dots).
import { describe, expect, it } from "vitest";
import { DELIVERY_ID_RE, signInternal, verifyInternal } from "../../../checker/src/internal-hmac.ts";
import { signInternal as ingestSign } from "../webhook-ingest/core.ts";
import { makeEnv } from "../../../api/test/helpers.ts";

const ev = { type: "question.needs-expert", object: "discussion:7" };

async function post(env: ReturnType<typeof makeEnv>, headers: Record<string, string>, raw: string) {
  return env.app.request("/internal/events", { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: raw });
}

describe("internal HMAC: one implementation shared by callers and the API", () => {
  it("webhook-ingest re-exports the shared signer", () => {
    expect(ingestSign).toBe(signInternal);
  });

  it("the API accepts a request signed by the shared caller helper", async () => {
    const env = makeEnv();
    const raw = JSON.stringify(ev);
    const ts = String(Math.floor(env.clock.now().getTime() / 1000));
    const res = await post(env, { ...ingestSign(env.hmacKey, ts, "gh-delivery-1", raw, { method: "POST", url: new URL("https://test/internal/events") }) }, raw);
    expect(res.status).toBe(200);
  });

  it("dotted or over-long delivery IDs are refused by the signer and by the API", async () => {
    const env = makeEnv();
    const raw = JSON.stringify(ev);
    const ts = String(Math.floor(env.clock.now().getTime() / 1000));
    for (const bad of ["a.b", "x".repeat(101), "", "a_b", "a:b"]) {
      expect(DELIVERY_ID_RE.test(bad)).toBe(false);
      expect(() => signInternal(env.hmacKey, ts, bad, raw)).toThrow();
    }
    // A hand-signed dotted ID: valid MAC, but the API must still reject it as malformed.
    const { createHmac } = await import("node:crypto");
    const sig = `sha256=${createHmac("sha256", env.hmacKey).update(`${ts}.a.b.${raw}`).digest("hex")}`;
    const res = await post(env, { "x-sphincs-timestamp": ts, "x-sphincs-delivery": "a.b", "x-sphincs-signature-256": sig }, raw);
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ reason: "malformed-signature-headers" });
  });

  it("verifyInternal mirrors the API's reasons", () => {
    const now = new Date("2026-12-10T12:00:00Z");
    const ts = String(now.getTime() / 1000);
    const h = signInternal("k", ts, "d-1", "{}");
    const hh = { timestamp: h["x-sphincs-timestamp"], delivery: h["x-sphincs-delivery"], signature: h["x-sphincs-signature-256"] };
    expect(verifyInternal("k", hh, "{}", now)).toMatchObject({ ok: true, delivery: "d-1" });
    expect(verifyInternal("k", hh, "{} ", now)).toMatchObject({ ok: false, reason: "bad-signature" });
    expect(verifyInternal("k", hh, "{}", new Date(now.getTime() + 301_000))).toMatchObject({ ok: false, reason: "outside-replay-window" });
    expect(verifyInternal("k", { ...hh, delivery: "d.1" }, "{}", now)).toMatchObject({ ok: false, reason: "malformed-signature-headers" });
  });
});

it("binds internal requests to method, path and the exact query, even during rollout", async () => {
  for (const allowLegacyInternalHmac of [true, false]) {
    const env = makeEnv({ config: { allowLegacyInternalHmac } });
    const ts = String(Math.floor(env.clock.now().getTime() / 1000));
    const path = "/api/v1/leases?include_grace=1&name=a%20b";
    const get = (url: string, headers: Record<string, string>) => env.app.request(url, { headers });
    const sign = (method: string, url: string) => ({
      ...signInternal(env.hmacKey, ts, "read-1", "", { method, url: new URL(url, "https://test") }),
    });
    expect((await get(path, sign("GET", path))).status).toBe(200);
    for (const headers of [sign("POST", path), sign("GET", "/internal/leases/verify"), sign("GET", path + "&name=b"),
      sign("GET", "/api/v1/leases?include_grace=1&name=a+b"), { ...sign("GET", path), "x-sphincs-signature-v2": "" }]) {
      expect((await get(path, headers)).status).toBe(401);
    }
    const legacy = { ...signInternal(env.hmacKey, ts, "read-1", "") };
    expect((await get(path, legacy)).status).toBe(allowLegacyInternalHmac ? 200 : 401);
  }
});
