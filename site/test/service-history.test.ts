import { expect, it } from "vitest";
import { serviceHistory } from "../src/lib/service-history.ts";

it("keeps UTC boundaries, incomplete days and the audit log's original page offsets", () => {
  const ops = [
    ["control.pause","2027-01-02T03:01Z"], ["content.sync","2027-01-02T02:45Z"],
    ["control.pause","2027-01-02T00:00Z"], ["control.resume","2027-01-01T23:59Z"],
    ["control.pause","2027-01-01T10:00Z"], ["lease.issue","2026-12-04T00:00Z"],
    ["lease.issue","2026-12-03T23:59Z"],
  ] as const;
  const h=serviceHistory(ops.map(([op,at],i)=>({op,at,seq:7-i})),"2027-01-02T03:00Z",2)!;
  expect(h.dates).toHaveLength(30);
  expect(h.dates[0]).toBe("2026-12-04");
  expect(h.firstDay).toBe(0);
  const pauses=h.rows.find(r=>r.op==="control.pause")!;
  expect(pauses.total).toBe(2);
  expect(pauses.latest).toBe("/audit/page/2/#seq-5");
  expect(pauses.days[28]?.latest).toBe("/audit/page/3/#seq-3");
  expect(pauses.days[29]?.count).toBe(1);
  expect(h.rows[0]?.total).toBe(1);
  expect(h.rows.find(r=>r.op==="control.resume")?.days[28]?.count).toBe(1);
});

it("distinguishes an empty or invalid history from an observed day", () => {
  const rows=[{op:"task.import",at:"2026-12-12T10:12Z",seq:1}];
  expect(serviceHistory([],"2026-12-12",50)).toBeNull();
  expect(serviceHistory(rows,"unavailable",50)).toBeNull();
  expect(serviceHistory(rows,"2026-12-13",50)?.firstDay).toBe(28);
});
