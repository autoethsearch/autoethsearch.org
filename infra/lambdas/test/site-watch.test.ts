import { expect, it } from "vitest";
import { snapshotAge, watchSite } from "../broker/site-watch.ts";
import { brokerFromEnv } from "../broker/main.ts";

const now = Date.parse("2026-12-13T10:00:00Z");
const at = (age: number) => new Date(now - 60000 * age).toISOString();
const page = (age: number) => '<p data-snapshot-time="' + at(age) + '">';
const run = { created_at: at(20), updated_at: at(19), event: "push", status: "completed" };
async function simulate(age: number, runs = [run], dispatchStatus = 204) {
  const calls: string[] = [];
  const result = await watchSite(async (url, init) => {
    expect(init?.redirect).toBe("error");
    if (url.startsWith("https://sphincs.review/")) {
      expect(init?.headers).toBeUndefined();
      return new Response(page(url.endsWith("/board/") ? 1 : age));
    }
    calls.push(url);
    if (url.endsWith("/dispatches")) {
      expect(init?.body).toBe('{"event_type":"refresh-public-site"}');
      expect(init?.method).toBe("POST");
      return new Response(null, {status: dispatchStatus});
    }
    return Response.json({workflow_runs: runs});
  }, now, async () => "fixture");
  return { calls, ...result };
}
it("checks both pages, refuses invalid timestamps and dispatches a fixed event", async () => {
  expect(snapshotAge("", now)).toBe(Infinity);
  expect(snapshotAge(page(-2), now)).toBe(Infinity);
  expect(snapshotAge(page(15), now)).toBe(900000);
  expect(await simulate(7)).toEqual({fresh:true, action:"current", calls:[]});
  const result = await simulate(16);
  expect(result).toMatchObject({fresh:false, action:"refresh"});
  expect(result.calls.at(-1)).toBe("https://api.github.com/repos/autoethsearch/autoethsearch.org/dispatches");
  expect(await simulate(8)).toMatchObject({fresh:true,action:"refresh"});
  await expect(simulate(18, [], 500)).rejects.toThrow("Missing publication history");
  await expect(simulate(18, [run], 500)).rejects.toThrow("Publication request failed");
});
it("respects active jobs, cooldown and a rolling cap", async () => {
  expect((await simulate(17,[{...run,status:"queued"}])).action).toBe("busy");
  expect((await simulate(17,[{...run,updated_at:at(1)}])).action).toBe("cooldown");
  expect((await simulate(17,Array(7).fill({...run,event:"repository_dispatch"}))).action).toBe("limited");
});
it("never provides a token to the scheduler", async () => {
  const broker = brokerFromEnv({BROKER_MODE:"site-watch",BROKER_APP:"bot",AWS_REGION:"us-east-1",
    KMS_KEY_ID:"fixture", GITHUB_APP_ID:"123", GITHUB_INSTALLATION_ID:"234",CONTENT_REPO:"autoethsearch/autoethsearch.org"},
    {now:()=>now,fetch:async()=>new Response(page(2))});
  await expect(broker.handle({action:"token"})).rejects.toThrow();
  await expect(broker.installationToken()).rejects.toThrow();
  expect(await broker.handle({action:"check-site"})).toEqual({fresh:true,action:"current"});
});
