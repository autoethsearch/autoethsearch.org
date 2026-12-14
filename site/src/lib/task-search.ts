export interface TaskSearchEntry {
  id: string;
  accounts: string[];
  names: string[];
  text: string;
}

// Match only actual author/holder links for identity queries. A title can
// mention someone else and numeric handles are distinct from GitHub IDs.
export function taskFilter(query: string) {
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return (entry: TaskSearchEntry) => terms.every(term => {
    if (term.startsWith("#")) return entry.accounts.includes(term.slice(1));
    if (term.startsWith("@")) return entry.names.includes(term.slice(1));
    if (/^(?:lse|fnd|cov-lse|grv)-\d{6,}$/.test(term)) return entry.id === term;
    return entry.text.includes(term);
  });
}
