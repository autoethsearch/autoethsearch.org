// Compare the actual release files. Keep the header, unnumbered passages,
// and the API appendix as well as additions and deletions of numbered rules.
function passages(text: string) {
  const sections = new Map<string, string>();
  const starts = [...text.matchAll(/^(?:(?:=+\n)?PART (\d+)\.|(\d+\.\d+) +|     ([AF]\d+)\. )/gm)];
  sections.set("Header", text.slice(0, starts[0]?.index));
  starts.forEach((match, index) => {
    const key = match[1] ? "Part " + match[1] : (match[2] ?? match[3])!;
    if (sections.has(key)) return;
    sections.set(key, text.slice(match.index, starts[index + 1]?.index));
  });
  // Fall back to the full document for unfamiliar or repeated headings.
  if ([...sections.values()].join("") !== text) return new Map([["Full document", text]]);
  return sections;
}

export function protocolChanges(before: string, after: string) {
  const old = passages(before);
  const current = passages(after);
  const keys = new Set([...current.keys(), ...old.keys()]);
  const changes = [...keys].flatMap(key => {
    const from = old.get(key), to = current.get(key);
    if (from === to) return [];
    return [{ key, from, to, kind: from === undefined ? "Added" : to === undefined ? "Removed" : "Changed" }];
  });
  // A move should never disappear, even if other rules also changed.
  if ([...old.keys()].filter(k => current.has(k)).join("/") !== [...current.keys()].filter(k => old.has(k)).join("/"))
    return [{ key: "Full document", from: before, to: after, kind: "Reordered" }];
  return changes;
}

// Keep unchanged context visible, marking just the span between the first
// and last differing lines. Each side still reproduces the original text.
export function changedSpan(text: string, other = "") {
  const lines = text.split(/(?<=\n)/), reference = other.split(/(?<=\n)/);
  const limit = Math.min(lines.length, reference.length);
  let start = 0, end = 0;
  while (start < limit && lines[start] === reference[start]) start++;
  while (end < limit - start && lines.at(-1 - end) === reference.at(-1 - end)) end++;
  return [lines.slice(0, start).join(""), lines.slice(start, lines.length - end).join(""), lines.slice(lines.length - end).join("")];
}
