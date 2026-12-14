import { expect, it } from "vitest";
import { retryAfter, retryTime } from "../src/lib/retry-after.ts";

const now = Date.parse("2026-12-14T12:00Z");
function deadline(status: number, value?: string) {
  return retryAfter(new Response(null, {status, headers: value === undefined ? {} : {"Retry-After": value}}), now);
}

it("respects delays and HTTP dates for busy public endpoints", () => {
  for (const status of [429,503]) {
    expect(deadline(status,"90")).toBe(now + 90_000);
    expect(deadline(status,"0")).toBe(now);
    expect(deadline(status,"Mon, 14 Dec 2026 12:05:00 GMT")).toBe(now + 300_000);
  }
  expect(retryTime(now)).toBe("Mon, 14 Dec 2026 12:00:00 GMT");
  expect(deadline(404,"60")).toBe(0);
});

it("defaults to a minute only for rate limits with missing or malformed delays", () => {
  for (const value of [undefined,"","-1","1.5","9".repeat(100),"tomorrow"]) {
    expect(deadline(429,value)).toBe(now + 60_000);
    expect(deadline(503,value)).toBe(0);
  }
});
