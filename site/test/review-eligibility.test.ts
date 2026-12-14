import { expect, it } from "vitest";
import { currentMembership, registeredConflict } from "../src/lib/review-eligibility.ts";

it("matches the conflicts register by stable ID or case-insensitive public login", () => {
  const entry = {relationship:"fixture", date:"2026-12-01", source:"self-declared"};
  expect(registeredConflict({...entry,id:8,login:"old"},8,"renamed")).toBe(true);
  expect(registeredConflict({...entry,login:"Contributor"},9,"contributor")).toBe(true);
  expect(registeredConflict({...entry,login:"Contributor"},9,"contributor2")).toBe(false);
  expect(registeredConflict(entry,9,null)).toBe(false);
});

it("uses the publication day for public implementer memberships, including accepted ones", () => {
  const now = new Date("2026-12-10T12:00Z");
  const role = {scope:["spec"],source:"accepted",since:"2026-12-10T08:30:00Z",expires:null,affiliation:null} as const;
  const membership = {...role,scope:[...role.scope]};
  expect(currentMembership(membership,now)).toBe(membership);
  expect(currentMembership({...membership,source:"roster",expires:"2026-12-10"},now)).toBeNull();
  expect(currentMembership({...membership,since:"2026-12-11"},now)).toBeNull();
  expect(currentMembership(null,now)).toBeNull();
});
