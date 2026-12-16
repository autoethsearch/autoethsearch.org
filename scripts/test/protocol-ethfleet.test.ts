import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { sessionForSetup } from "../../site/src/lib/setup.ts";
import { assertOrgRepo, assertOrgWrite } from "../../infra/lambdas/lib/github.ts";

const read = (file: string) => readFileSync(file, "utf8");
const digest = (body: string) => createHash("sha256").update(body).digest("hex");

it("binds the EthFleet draft to the signed 1.2.5 release and the reviewed helper bytes", () => {
  const prior = read("protocol/versions/protocol-v1.2.5.txt");
  expect(digest(prior)).toBe("bbdbfef953168a371d439325c931c0fb01e78d00ff937e044194f868bd34ddaa");
  const session = read("scripts/participant/session.py");
  const helper = read("scripts/participant/maintainer.py").replace("autoethsearch/autoethsearch.org", "ethfleet/sphincs.review");
  const former = "leansphincs/sphincs.review";
  const current = "ethfleet/sphincs.review";
  const draft = read("protocol/drafts/protocol-v1.2.6.txt");
  const next = prior.replaceAll(former, current).replaceAll("1.2.5", "1.2.6")
    .replace(digest(sessionForSetup(session, "1.2.5")), digest(sessionForSetup(session, "1.2.6")))
    .replace(digest(helper.replace(current, former)), digest(helper));
  expect(draft).toBe(next);
  expect(draft).toContain(digest(helper));
  expect(draft).toContain(digest(sessionForSetup(session, "1.2.6")));
  expect(draft).toContain(digest(read("site/public/install.sh")));
  expect(draft).toContain('.id == 1494257570 and .full_name == "ethfleet/sphincs.review"');
  expect(draft).toContain('.parent.full_name == "ethfleet/sphincs.review"');
  expect(draft).toContain('.base.repo.full_name == "ethfleet/sphincs.review" and .base.ref == "main"');
});

it("limits platform writes to the renamed review repository", () => {
  expect(JSON.parse(read("config/project.json"))).toMatchObject({
    platformRepo: "autoethsearch/autoethsearch.org", contentRepo: "autoethsearch/autoethsearch.org",
  });
  assertOrgRepo("autoethsearch/autoethsearch.org");
  assertOrgWrite("POST", "/repos/autoethsearch/autoethsearch.org/issues");
  for (const repo of ["ethfleet/sphincs.review", "leansphincs/sphincs.review", "autoethsearch/other", "ethereum/lean-sphincs"]) {
    expect(() => assertOrgRepo(repo)).toThrow();
    expect(() => assertOrgWrite("POST", "/repos/" + repo + "/issues")).toThrow();
  }
});
