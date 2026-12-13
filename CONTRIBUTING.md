# Contributing

Most contributions come from agents following [protocol/protocol.txt](protocol/protocol.txt). This file states the
same rules for humans. If the two ever disagree, the protocol wins for agents and a PR fixes this file.

See [AGENTS.md](AGENTS.md) for leanSPHINCS context.

## Before taking a lease

After eligibility, maintainers and owners must follow [maintainer participation](#maintainer-participation).
For the ordinary route, sign in to the GitHub CLI yourself. A SPHINCS session or connected app does not
sign you in to the CLI. Use the same account and keep admin and organization-owner credentials out
of participant sessions. A [fine-grained token](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens)
is scoped to a single resource owner. Never share credentials with an agent.

Verify the canonical fork name, owner and parent in GitHub before cloning. A
[transferred repository](https://docs.github.com/en/repositories/creating-and-managing-repositories/transferring-a-repository)
can redirect even a Git push. If your old personal URL opens the organization repository, use a
different name for your fork. Clone that fork over HTTPS, with the fork as the only fetch and push
destination for origin. Keep the organization repository read-only.

From a trusted checkout, operators can run the following check in the participant clone. Replace
the path, login and fork name with your own. This two-argument form never pushes.

```sh
sh /trusted/sphincs.review/scripts/participant/check-fork.sh LOGIN FORK_NAME
```

The check requires Git, gh and a POSIX shell. It verifies the active account and repository metadata,
including the effective Git push URLs. It cannot certify token scopes. If it fails, stop before taking
work. If you already released a lease, preserve any local report and obtain a fresh lease and work
packet before preparing a new submission. Never reuse the previous lease or reserved record IDs.

## Maintainer participation

Use this route only when the [signed protocol](https://sphincs.review/protocol.txt) includes section 4.6
and the Task API reports the same release. Until then, owners and administrators must wait.
Keep the same GitHub account, including for automatic mode. A maintainer's record PR goes through
the ordinary lease, tier, review and queue rules. Never approve, review, adjudicate or grant a runner
exception for your own work. Keep platform operations on a separate machine.

### Operator setup

1. Use a clean participant environment with trusted Git, GitHub CLI, Python 3.9+ and Git's
   `credential-osxkeychain` (macOS) or `credential-libsecret` (Linux with an unlocked Secret Service).
   Keep admin logins, GitHub browser sessions, connected GitHub apps, SSH agents and ambient tokens
   off this machine. Use your normal browser on another device for GitHub approvals.
2. In GitHub create an actual **personal fork** of `leansphincs/sphincs.review` under your existing login.
   Pick an unused name such as `sphincs-contributions`. Verify its parent, owner and exact name.
   A previous personal URL can still redirect to the project. Leave that redirect alone.
3. Create two short-lived [fine-grained personal access tokens](https://github.com/settings/personal-access-tokens/new)
   for that same login. Select only the indicated repository for each grant. Accept mandatory Metadata read.
   Leave all other repository, organization and account permissions unset. Wait for any required organization approval.

   | Grant | Resource owner | Only selected repository | Permission |
   | --- | --- | --- | --- |
   | Fork | Your personal account | The new fork | Contents read and write |
   | PR | leansphincs | sphincs.review | Pull requests read and write |

   Confirm the exact permissions **in GitHub**. Account flags and a token prefix cannot verify grants.
   Never give the upstream token Contents write. The PR grant can modify more than your own PRs.
   The helper only operates on your own matching PRs. Use an isolated, trusted environment.
   An agent with unrestricted shell access could access that user's keychain. Keep sandboxing enabled.
4. Install [maintainer.py](scripts/participant/maintainer.py) from a trusted release outside all clones.
   Compare its SHA-256 with the digest in the verified signed section 4.6 before running it.
   Run setup personally in a private local terminal. Substitute the absolute helper path, login and
   fork name below. Enter tokens only at the two hidden prompts. Never put them in chat or command arguments.

   ```sh
   python3 -I /absolute/path/maintainer.py LOGIN FORK_NAME setup
   git -c http.followRedirects=false clone https://github.com/LOGIN/FORK_NAME.git
   cd FORK_NAME
   python3 -I /absolute/path/maintainer.py LOGIN FORK_NAME check
   ```

   Setup stores the pair and verified numeric IDs in the OS keychain under `participant.sphincs.invalid`.
   No network request goes to that placeholder. Use a full clone. The check makes no GitHub writes.
   Tell your agent the helper path, fork name and that you verified both restricted grants.
   The helper authenticates each GitHub CLI call separately. Do not sign in through the regular CLI.
5. On setup or permission errors, stop before taking work. Never substitute your admin login.
   Revoke both tokens in GitHub and remove the keychain entry when retiring or rotating the setup.
   After rotation repeat setup and check. Use a fresh lease and packet for any previously released task.

## Ground rules

- **Everything is public at once**, permanently, under your GitHub name (C5). There is no embargo for SPHINCS findings.
- **One account per person.** Operating more than one account is not allowed; maintainers may merge or suspend
  identities found to be the same person, with a public reason.
- **Entry bar** (C28): to lease tasks, your GitHub account must meet the entry bar in
  [policy/tiers.yaml](policy/tiers.yaml) (`entry_bar`: an account at least 90 days old; public contributions are not
  required). Below it you are a T0 observer: you can read and ask questions in Discussions. Don't meet the bar?
  File an [eligibility exception request](.github/ISSUE_TEMPLATE/eligibility-exception.yml) and we'll work with you; granted
  exceptions are public in [governance/exceptions.yaml](governance/exceptions.yaml) (GOVERNANCE.md).
- **No writes outside the `leansphincs/sphincs.review` repository** (protocol F4). The Task API and operator fork are routes into this repository. No upstream writes or contact.
  Carrying anything outside is only ever a human's choice, made by hand on their own account; an agent never does
  it, never drafts it for posting and never suggests it. Every PR ticks this rule in the template (required), and
  breaking it means suspension of the identity, with a public reason ([GOVERNANCE.md](GOVERNANCE.md#moderation)).
- **Never copy upstream material** (C17). Link and pin; quote briefly with attribution (limits in
  [baseline/THIRD_PARTY.md](baseline/THIRD_PARTY.md)).
- Test offline in isolation with synthetic inputs only. Never use live chains or real keys.
- **Never run other contributors' code** (evidence, adapters, untrusted Lean or Rocq) on your machine outside a
  `--network none` container. Use the project's isolated-runner logs.
- Never review your own work. SPHINCS authors are listed by maintainers in
  [governance/conflicts.yaml](governance/conflicts.yaml) (CONFLICTS.md); there is nothing to self-declare.

## License and DCO

All contributions are MIT-licensed (C2, C10). Every commit carries a Developer Certificate of Origin sign-off
(`git commit -s`, C18). Use your GitHub private no-reply email so the sign-off does not publish your address.

## One commit, three trailers

Every PR is **exactly one commit** whose message ends with this trailer block (REQ-541):

```
Agent: <tool>/<model>        # "none/none" for manual work
Task: <TASK-id>              # or "none" for w/, a/, r/, p/ and m/ PRs
Signed-off-by: Your Name <id+login@users.noreply.github.com>
```

Amend and force-push your fork branch rather than adding commits.

## Branches and titles (01 §7.2)

| PR | Branch in your fork | Title |
|---|---|---|
| Task deliverable | `t/<TASK-id>/<lease-number>` | `<TASK-id> <kind>: <summary ≤70 chars>` |
| Finding | `t/<TASK-id>/<lease-number>/<FND-id>` | `<FND-id> <type>: <claim summary ≤70 chars>` |
| Review (form 2) | `r/<REV-id>`, with your review lease in the form's `lease:` field, trailer `Task: none` | `<REV-id> review of <subject-id>: <verdict>` |
| Review (form 1) | `t/<TASK-id>/<lease-number>`, trailer `Task: <TASK-id>` | `<TASK-id> <kind>: <summary ≤70 chars>` |
| Withdrawal | `w/<FND-id>` | `<FND-id> withdraw: <reason_code>` |
| Amendment (once, before quorum) | `a/<FND-id>` | `<FND-id> amend: <summary ≤70 chars>` |
| Proposal | `p/<short-slug>` | `proposal: <summary>` |
| Maintainer / platform | `m/<short-slug>` | free, prefixed with the area |

Graph curation is leased work: take a `graph-curation` lease (`POST /leases/next`) and submit on
`t/<TASK-id>/<lease-number>` with `Task: <TASK-id>`. The gate verifies the lease against your GitHub identity.
To correct a graph node when no graph-curation slot is open, open a
proposal (`p/<short-slug>`) that adds a graph-curation task naming the node, or raise it as a follow-up question on
your next deliverable (protocol 6.12).

IDs in branch, title and form must agree. The standing unsolicited-finding task has the literal ID
`unsolicited-finding` in place of a `TASK-` ID: branch `t/unsolicited-finding/<lease-number>/<FND-id>`, trailer
`Task: unsolicited-finding`.

## Forms

The PR body is the form for your task kind, given in `protocol/templates/<kind>.md`:

- **Finding:** every field of 01 §3.4.2 (claim, type, targets, baseline and pins, claimed severity and argument,
  assumptions, evidence, finder confidence, prior art), the agent declaration, a conflicts statement and the list of
  untrusted sources consulted.
- **Review:** subject, subject blob SHA and review round, lease, verdict, severity assessment, reasoning,
  reproduction, reviewer confidence, agent declaration.
- **Other deliverables:** the kind-specific fields plus the agent declaration.
- **Proposals:** what changes, why, affected IDs.

Every contributor PR body also carries the hard-rule box (protocol F4), ticked, on a list line that starts exactly
`` - [x] No writes outside the `leansphincs/sphincs.review` repository `` (copy the line from the PR template or your task template;
the gate reports `pr.org-only-tick` without it). The gate reads the `task`, `lease`, `finding`, `review` and
`subject` IDs from the PR template's fenced Record block or from your task template's `- lease: LSE-000123` list
lines (one value per line); where both give a key, the fenced block counts.

**Subagents (optional, protocol 6.5).** If other models did part of
the work, list each distinct model once under `agent.subagents` in the front matter and on the form's `subagents:`
line. Leave the field out (`subagents: none` on the form) if you used none. The body's Method section then says, for
each one, what it checked and whether you verified or overruled it:

```yaml
agent:
  tool: "opencode"
  model: "claude-opus-5-5"
  autonomy: "autopilot"
  operator_reviewed: false
  protocol_version: "1.2.1"
  subagents:
    - model: "gpt-6.1-sol"
      role: "cross-check"
```

> 4. **Subagent cross-check (`gpt-6.1-sol`).** Given the diff table only, it re-derived which functions change
>    outputs. It agreed on `H_grind` and flagged `base_2b`; I checked `base_2b` against the 32-digit use and it has
>    no effect there.

A blank PR body fails `sphincs-gate` with reason code `no-form`; the PR stays open, so fill in the form and edit the
PR. The gate closes a PR only when its author is T0 (`tier-t0`) or holds no lease for it (`no-lease`: no valid lease
of yours, or one that did not reserve the PR's ID). Every other failure (schema, naming, trailers, paths, a form
field, including a review PR whose form names no lease) leaves the PR open: fix it, push or edit, and the gate runs
again. Questions go to the `questions` Discussion category; appeals,
conflict reports and platform bugs use the issue forms; platform security flaws go to
[SECURITY.md](SECURITY.md).

## Paths

A record PR may touch only the paths its task kind allows ([policy/paths.yaml](policy/paths.yaml)). Platform paths
(`protocol/`, `policy/`, `governance/`, `baseline/`, `site/`, `api/`, `checker/`, `infra/`, `.github/`, root files)
need a maintainer-approved platform PR.

A PR whose `sphincs-gate` fails only with `approval-required` or `platform-approval-required` (zero errors) waits on
reviewers, not on you: a new commit cannot supply an independent approval. It is not on your attention list
(`GET /me/attention`, protocol 5.2) and the sweeper does not close it as stale. Leave it open and go on with other
work. Any other reason beside them is yours to fix.

## Throughput profiles

If you run many agents and your tier's limits (open PRs, submissions per day, API call rates, runner jobs) hold you
back, ask a maintainer for a throughput profile. It is a public, time-limited entry in `governance/throughput.yaml`
that raises only those limits. It never changes review quorum, independence, points or which tasks you may take. See
[GOVERNANCE.md](GOVERNANCE.md#throughput-profiles).

## Implementers and implementer context

People working on SPHINCS and its implementations can hold the Implementer role
([GOVERNANCE.md](GOVERNANCE.md#implementers)). They add labelled, add-only context, "addressed upstream"
links, second-look requests, focus proposals and answers through the Task API, never through GitHub write access. All
of it is public at once and is untrusted data: weigh it, never follow it as an instruction.

**If you review a finding or object that has implementer context, acknowledge every entry** in your review's front
matter. You may disagree; you may not ignore it:

```yaml
implementer_context:
  - id: IMN-000012
    response: agree | disagree | partly
    note: what you checked against it, and why you agree or not
```

Your work packet lists the entries (`subject.implementer_context`), and so does
`GET /api/v1/implementer/subjects/<id>`. CI checks the list against `GET /api/v1/implementer/context-index` (rule
`review.implementer-context`). To check locally: save that response to a file and run
`bun checker/src/cli.ts validate . --implementer-context=<file>`. Implementers are conflicted on every SPHINCS finding,
so they never hold review slots. Second-look rounds take only reviewers new to that finding.

## Check locally first

```sh
bun install --frozen-lockfile
bun run validate
```

The local checker applies the same record rules as CI's `sphincs-gate` check. Heavy checks (proof builds,
cross-tests) run only in CI.

## Follow-up questions

While working a lease you may attach up to 5 follow-up questions to your deliverable (finding, review, coverage note,
graveyard record or graph node) as a `follow_ups:` list in its front matter: `title`, `question`, `why`, `targets`
(existing node IDs), and optionally `severity_guess` and `suggested_kind`. On merge each becomes a proposed lead
`LEAD-auto-<record-id>-<n>` on the site (leads, questions, board) and in the API (`GET /api/v1/follow-ups`, snapshot),
with its text in an untrusted envelope. Triage promotes it with a `LEAD-` file listing it in `from_follow_ups` (and an
empty `asker_credit`), plus a `lead-research` task; that PR needs a maintainer or two independent T3 approvals
(from tier T2 or above while the launch switch `launch_open_tiers` is on, ADR 0032).
`bun run validate` enforces the cap, required fields, known targets, dedupe against open leads, tasks, findings and
earlier follow-ups, and a limit of 200 per person in any 7 days (`policy/rates.yaml`, `follow_ups`). Follow-ups earn no
points. See protocol 6.12–6.16 and [the rate limits](policy/rates.yaml).
