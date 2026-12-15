// Display only capabilities present in the verified text served by this build.
// A draft in the repository must never change the instructions visitors see.
export function participation(text: string | null | undefined, verified: boolean) {
  const sharedCli = verified && !!text?.includes("F10. The normal contributor flow is open to everyone");
  const automaticDefault = sharedCli && !!text?.includes("Automatic mode is the default after explicit consent.");
  return { sharedCli, automaticDefault };
}

export function rememberedSessions(text: string | null | undefined, verified: boolean): boolean {
  return verified && !!text?.includes("3.1  RESUME FIRST.");
}

export function guidedSetup(text: string | null | undefined, verified: boolean): boolean {
  return verified && !!text && ["A12. After eligibility,", "4.0  OPTIONAL TOOL SETUP.",
    "5.9  Repeat Part 5", '11.4 "no-work"'].every(marker => text.includes(marker));
}
