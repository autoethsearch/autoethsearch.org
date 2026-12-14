// Each finding contributes once per value even if an author or target repeats.
// Build global counts and static facet routes from the same ordered buckets.
export function findingIndex<T>(rows: readonly T[], keys: (row:T) => readonly string[]) {
  const groups = new Map<string,T[]>();
  for (const row of rows) {
    for (const key of new Set(keys(row))) {
      const bucket = groups.get(key);
      if (bucket) bucket.push(row);
      else groups.set(key,[row]);
    }
  }
  const values = [...groups.keys()].sort();
  const countsFor = (values:string[]) => values.map(value => ({value,n:groups.get(value)!.length}));
  const counts = countsFor(values);
  // A single-finder page should not render the entire directory twice.
  // Keep the full set on the main list and on small publications.
  function scoped(subset:readonly T[]) {
    if (values.length <= 50 || subset === rows) return counts;
    const present = new Set<string>();
    for (const row of subset) for (const value of keys(row)) present.add(value);
    return countsFor([...present].sort());
  }
  return {values,counts,scoped,rowsFor:(key:string) => groups.get(key) ?? []};
}
