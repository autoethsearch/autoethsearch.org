import { expect, it } from "vitest";
import { profileCredit, profileLinks } from "../src/lib/profile-links.ts";

it("resolves handles across the full directory before limiting the preview", () => {
  const people = Array.from({length:10001},(_,i) => ({id:i+1,login:"person-"+i}));
  people.push({id:10002,login:"PERSON-0"});
  const {unique,aliases} = profileLinks(people);
  expect(unique.size).toBe(10000);
  expect(unique.get("person-10000")).toBe("/people/person-10000/");
  expect(unique.has("person-0")).toBe(false);
  expect(aliases.has(1)).toBe(false);
  expect(aliases.has(10002)).toBe(false);
});

it("reserves stable ID routes even for a login with the same spelling", () => {
  const {unique,aliases} = profileLinks([
    {id:5,login:"U8"}, {id:8,login:"Alice"}, {id:9,login:null},
    {id:10,login:"alice/other"}, {id:11,login:"u5"},
  ]);
  expect([...aliases]).toEqual([[8,"Alice"]]);
  expect(unique.get("alice")).toBe("/people/Alice/");
  expect(unique.get("u8")).toBe("/people/u5/");
  expect(unique.get("u5")).toBe("/people/u11/");
});

it("shows published credit only for unique handles with valid counts", () => {
  const people = [
    {id:1,login:"shared",records:1,updates:3}, {id:2,login:"Shared",records:0},
    {id:3,login:"u8",records:2,overall:8,updates:5}, {id:4,login:"new",records:0},
    {id:5,login:"missing",records:-1}, {id:6,login:"bad",records:1,updates:1.5},
    {id:7,login:"invalid",records:2,overall:0}, {id:8,login:null,records:9},
  ];
  const {unique} = profileLinks(people);
  expect([...profileCredit(people,unique)]).toEqual([["u8",[3,2,8,5]],["new",[4,0,0,0]]]);
});
