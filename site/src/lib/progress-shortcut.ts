import { readRankQuery } from "./rank-lookup.ts";

export const shortcutKey = "sphincs-progress-id";

export function savedId(value: string | null | undefined) {
  return value && readRankQuery("#account=" + value) ? value : null;
}

// Do not replace an unseen choice made in another tab.
export function changeShortcut(previous: string | null, next: string | null) {
  try {
    if (savedId(localStorage.getItem(shortcutKey)) !== previous)
      return "The saved shortcut changed. Check the current ID and try again.";
    if (next === null) {
      localStorage.removeItem(shortcutKey);
      return "Shortcut removed from this browser.";
    }
    if (!savedId(next)) return "Choose a valid GitHub ID.";
    localStorage.setItem(shortcutKey, next);
    return "Saved #" + next + " on this browser.";
  } catch {
    return "Browser storage unavailable. You can still copy the progress link.";
  }
}
