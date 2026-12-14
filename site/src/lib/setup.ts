// The new session client differs from the original in its protocol version check only.
export function sessionForSetup(source: string): string {
  const parts = source.split('VERSION = "1.2.3"');
  if (parts.length !== 2) throw new Error("Review the versioned session helper");
  return parts.join('VERSION = "1.2.4"');
}
