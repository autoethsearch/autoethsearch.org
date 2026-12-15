// The one implementation of the `/internal/*` HMAC (ADR 0007, owner decision 2026-12-10; 01 §6.1, 03 §2.3 A).
// Used by the Task API middleware and by every internal caller (webhook-ingest, hygiene, dispatcher, ...).
// Legacy signed string: `<timestamp>.<delivery>.<body>`; HMAC-SHA256, lowercase hex, header value `sha256=<hex>`.
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

export const HEADER_TIMESTAMP = "x-sphincs-timestamp";
export const HEADER_DELIVERY = "x-sphincs-delivery";
export const HEADER_SIGNATURE_V2 = "x-sphincs-signature-v2";
export const HEADER_SIGNATURE = "x-sphincs-signature-256";

/** Delivery IDs: letters, digits and `-` only, 1–100 characters. No dots, so the signed string is unambiguous. */
export const DELIVERY_ID_RE = /^[A-Za-z0-9-]{1,100}$/;
/** Unix seconds, decimal. */
export const TIMESTAMP_RE = /^\d{9,12}$/;
/** Replay window in seconds. */
export const REPLAY_WINDOW_S = 300;

export interface InternalHeaders {
  [HEADER_TIMESTAMP]: string;
  [HEADER_DELIVERY]: string;
  [HEADER_SIGNATURE]: string;
  [HEADER_SIGNATURE_V2]?: string;
}

export function internalSignature(secret: string | Buffer, timestamp: string, delivery: string, body: string): string {
  return `sha256=${createHmac("sha256", secret).update(`${timestamp}.${delivery}.${body}`, "utf8").digest("hex")}`;
}

export interface RequestTarget {
  method: string;
  url: URL;
}

// Domain-separated and unambiguous. Bind the exact serialized request target,
// preserving query order, duplicate parameters and percent encoding.
export function routeSignature(secret: string | Buffer, timestamp: string, delivery: string, body: string, target: RequestTarget): string {
  const { pathname, search } = target.url;
  const message = JSON.stringify(["sphincs-internal-v2", timestamp, delivery, target.method, pathname + search, body]);
  return `sha256=${createHmac("sha256", secret).update(message, "utf8").digest("hex")}`;
}

/** Headers for a signed internal request. Throws on a malformed timestamp or delivery ID (caller bug). */
export function signInternal(secret: string | Buffer, timestamp: string, delivery: string, body: string, target?: RequestTarget): InternalHeaders {
  if (!TIMESTAMP_RE.test(timestamp)) throw new Error(`internal-hmac: bad timestamp ${JSON.stringify(timestamp)}`);
  if (!DELIVERY_ID_RE.test(delivery)) throw new Error(`internal-hmac: bad delivery id ${JSON.stringify(delivery)}`);
  return {
    [HEADER_TIMESTAMP]: timestamp,
    [HEADER_DELIVERY]: delivery,
    ...(target ? { [HEADER_SIGNATURE_V2]: routeSignature(secret, timestamp, delivery, body, target) } : {}),
    [HEADER_SIGNATURE]: internalSignature(secret, timestamp, delivery, body),
  };
}

/** Convenience for callers: current time and a fresh UUID delivery ID unless given. */
export function signInternalNow(secret: string | Buffer, body: string, opts: { now?: Date; delivery?: string; target?: RequestTarget } = {}): InternalHeaders {
  const ts = String(Math.floor((opts.now ?? new Date()).getTime() / 1000));
  return signInternal(secret, ts, opts.delivery ?? randomUUID(), body, opts.target);
}

export type InternalVerifyResult =
  | { ok: true; delivery: string; timestamp: number }
  | { ok: false; reason: "missing-signature-headers" | "malformed-signature-headers" | "bad-signature" | "outside-replay-window" };

/** Verify headers + body. Constant-time compare; the replay window is checked after the signature. */
export function verifyInternal(
  secret: string | Buffer,
  h: { timestamp: string | undefined | null; delivery: string | undefined | null; signature: string | undefined | null; signatureV2?: string | null },
  body: string,
  now: Date,
  target?: RequestTarget,
  allowLegacy = false,
): InternalVerifyResult {
  if (!h.timestamp || !h.delivery || !h.signature) return { ok: false, reason: "missing-signature-headers" };
  if (!TIMESTAMP_RE.test(h.timestamp) || !DELIVERY_ID_RE.test(h.delivery)) return { ok: false, reason: "malformed-signature-headers" };
  const expected = Buffer.from(internalSignature(secret, h.timestamp, h.delivery, body), "utf8");
  const given = Buffer.from(h.signature, "utf8");
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return { ok: false, reason: "bad-signature" };
  if (h.signatureV2 !== undefined && h.signatureV2 !== null) {
    if (!target) return { ok: false, reason: "bad-signature" };
    const bound = Buffer.from(routeSignature(secret, h.timestamp, h.delivery, body, target));
    const received = Buffer.from(h.signatureV2);
    if (bound.length !== received.length || !timingSafeEqual(bound, received)) return { ok: false, reason: "bad-signature" };
  } else if (target && !allowLegacy) {
    return { ok: false, reason: "missing-signature-headers" };
  }
  const ts = Number(h.timestamp);
  if (Math.abs(now.getTime() / 1000 - ts) > REPLAY_WINDOW_S) return { ok: false, reason: "outside-replay-window" };
  return { ok: true, delivery: h.delivery, timestamp: ts };
}
