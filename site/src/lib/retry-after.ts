// Public availability reads only. Keep the deadline local to the current page.
export function retryAfter(response: Response, now = Date.now()): number {
  if (response.status !== 429 && response.status !== 503) return 0;
  const value = response.headers.get("Retry-After")?.trim() ?? "";
  const fallback = response.status === 429 ? now + 60_000 : 0;
  if (/^\d+$/.test(value)) {
    const until = now + Number(value) * 1000;
    return until <= 8.64e15 ? until : fallback;
  }
  const date = new Date(value);
  return date.toUTCString() === value && Number.isFinite(date.getTime()) ? date.getTime() : fallback;
}

export function retryTime(until: number) {
  return new Date(until).toUTCString();
}
