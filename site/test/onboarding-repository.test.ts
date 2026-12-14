import { expect, it } from "vitest";
import { mismatchedRepository } from "../src/lib/onboarding-repository.ts";

const current = "project/review";
const previous = "former/review";
const document = (name: string, signed = true) => ({
  text: `Agent protocol\nRepository: https://github.com/${name}\nLicense: MIT\n\nBody`,
  minisign: { signed },
});

it("warns when the signed repository differs and clears once the signed name matches", () => {
  expect(mismatchedRepository(document(previous), current)).toBe(previous);
  expect(mismatchedRepository(document(current), current)).toBeNull();
  expect(mismatchedRepository(document("project/another"), current)).toBe("project/another");
});

it("never attributes a draft or an example in the body to the signed header", () => {
  expect(mismatchedRepository(document(previous, false), current)).toBeNull();
  expect(mismatchedRepository(document(previous), previous)).toBeNull();
  const example = { ...document(previous), text: "Header\n\n" + document(previous).text };
  expect(mismatchedRepository(example, current)).toBeNull();
});
