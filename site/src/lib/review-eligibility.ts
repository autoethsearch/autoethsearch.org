import type { GovernanceRoster, SnapshotPerson } from "@sphincs/checker";

// Match public account identities as the Task API does (api/src/people.ts).
export function registeredConflict(entry: GovernanceRoster["conflicts"][number], id:number, login:string|null) {
  return entry.id === id || !!(login && entry.login && entry.login.toLowerCase() === login.toLowerCase());
}

export function currentMembership(role: SnapshotPerson["implementer"], now:Date) {
  if (!role) return null;
  const day = now.toISOString().slice(0,10);
  return role.since.slice(0,10) <= day && (!role.expires || day < role.expires.slice(0,10)) ? role : null;
}
