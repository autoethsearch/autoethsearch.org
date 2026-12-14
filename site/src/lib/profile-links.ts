type Identity = { id:number; login:string | null };

// Numeric paths belong exclusively to account IDs. A reused login cannot
// identify a single profile, even if only one owner fits in the preview.
export function profileLinks(people: Iterable<Identity>) {
  const handles = new Map<string,Identity | null>();
  for (const person of people) {
    if (!person.login || !/^[a-zA-Z0-9-]{1,39}$/.test(person.login)) continue;
    const key = person.login.toLowerCase();
    const previous = handles.get(key);
    handles.set(key, previous === undefined || previous?.id === person.id ? person : null);
  }
  const unique = new Map<string,string>();
  const aliases = new Map<number,string>();
  for (const [key,person] of handles) {
    if (!person?.login) continue;
    const {id,login} = person;
    if (!/^u\d+$/i.test(login)) aliases.set(id,login);
    unique.set(key,"/people/" + (aliases.get(id) ?? "u"+id) + "/");
  }
  return {unique,aliases};
}

// Compact snapshot credit for the selected public handle only. Resolve
// collisions across the whole directory before associating an account ID.
export function profileCredit(people: Iterable<Identity & {records:number; overall?:number; updates?:number}>,
  unique:ReadonlyMap<string,string>) {
  const credit = new Map<string,[number,number,number,number]>();
  const valid = (n:number) => Number.isSafeInteger(n) && n > 0;
  for (const {id,login,records,overall,updates} of people) {
    const key = login?.toLowerCase();
    if (!key || !unique.has(key) || !valid(id) || !(records === 0 || valid(records)) ||
        (overall !== undefined && !valid(overall)) || (updates !== undefined && !valid(updates))) continue;
    credit.set(key,[id,records,overall ?? 0,updates ?? 0]);
  }
  return credit;
}
