import { afterEach, expect, it, vi } from "vitest";
import { changeShortcut, savedId, shortcutKey } from "../src/lib/progress-shortcut.ts";

afterEach(() => { vi.unstubAllGlobals(); });

it("accepts only canonical account IDs from browser storage", () => {
  for (const raw of ["", null, undefined, "0", "01", " 12", "alice", "#123", "9007199254740992", "42&next=/", "1.5"])
    expect(savedId(raw)).toBeNull();
  expect(savedId("9007199254740991")).toBe("9007199254740991");
});

it("stores only one public ID and leaves newer changes in other tabs alone", () => {
  const values = new Map([["sphincs-theme","dark"]]);
  vi.stubGlobal("localStorage", {
    getItem:(key:string) => values.get(key) ?? null,
    setItem:(key:string, value:string) => values.set(key,value),
    removeItem:(key:string) => values.delete(key),
  });
  expect(changeShortcut(null,"other")).toContain("valid GitHub ID");
  expect(values.size).toBe(1);
  expect(changeShortcut(null,"23")).toContain("Saved #23");
  expect(changeShortcut("23","45")).toContain("Saved #45");
  expect(changeShortcut("23",null)).toContain("changed");
  expect(values.get(shortcutKey)).toBe("45");
  expect(changeShortcut("45",null)).toContain("removed");
  expect([...values]).toEqual([["sphincs-theme","dark"]]);
});

it("does not claim a save when storage is denied or full", () => {
  vi.stubGlobal("localStorage", {getItem:() => null, setItem:() => { throw Error("Full"); }});
  expect(changeShortcut(null,"123")).toContain("unavailable");
  vi.stubGlobal("localStorage", {getItem:() => { throw Error("Disabled"); }});
  expect(changeShortcut("123",null)).toContain("unavailable");
});
