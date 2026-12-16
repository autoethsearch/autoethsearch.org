#!/usr/bin/env bash
# Run from a trusted maintainer checkout with frozen dependencies. Only --publish and --auto
# signs or writes to GitHub. Never run code from the candidate or upstream.
set -euo pipefail
umask 077
case "${1-}" in --publish|--auto|--check) ;; *) echo "Use --check, --publish or --auto" >&2; exit 2 ;; esac
cd "$(dirname "$0")/../.."
trusted=$PWD
repo=autoethsearch/autoethsearch.org
url=https://github.com/$repo.git
[[ $(git remote get-url origin) == "$url" ]]
[[ $(gh api repos/$repo --jq .id) == 1494257570 ]]
upstream() { gh api repos/ethereum/lean-sphincs/git/ref/heads/main --jq .object.sha; }
sha=$(upstream)
[[ $sha =~ ^[0-9a-f]{40}$ ]]
branch=m/upstream-${sha:0:12}
fail() { echo "$*" >&2; exit 1; }
# A single matching spec pin cannot establish that the other five agree.
# Check the immutable main checkout even when there is no upstream movement.
base=$(gh api repos/$repo/commits/main --jq .sha)
[[ $base =~ ^[0-9a-f]{40}$ ]]
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
work=$tmp/candidate
git clone --quiet --single-branch --no-tags --depth=1 --branch main "$url" "$work"
candidate() { git -C "$work" "$@"; }
[[ $(candidate rev-parse HEAD) == "$base" ]]
[[ -z $(find "$work" -type l -print -quit) ]]
current=$(cat "$work/baseline/CURRENT")
[[ $current =~ ^R[0-9]+$ ]]
bun "$trusted/scripts/ops/advance-baseline.ts" "$work" "$sha"
next=$(cat "$work/baseline/CURRENT")
[[ $next =~ ^R[0-9]+$ ]]
if [[ $next == "$current" ]]; then echo "$current current at $sha"; exit 0; fi
grep -qx "commit: $sha" "$work/baseline/$next/PIN-$next-spec.md"
bun "$trusted/checker/src/cli.ts" validate "$work"
candidate add -- README.md baseline tasks graph
candidate diff --cached --check
[[ $(candidate diff --cached --name-only | wc -l) == 65 ]]
[[ $(candidate diff --cached --name-only --diff-filter=M) == $'README.md\nbaseline/CURRENT' ]]
protocol=$(jq -er .protocolVersion "$work/config/project.json")
[[ $protocol =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
title="baseline: prepare $next from leanSPHINCS ${sha:0:12}"
cat >"$tmp/body" <<BODY
## Record

\`\`\`
task: none
lease: none
finding: none
review: none
subject: none
\`\`\`

## Agent declaration (§3.3)

\`\`\`
tool: baseline scheduler
model: none
autonomy: autopilot
operator_reviewed: no
protocol_version: $protocol
subagents: none
\`\`\`

## Hard rule

- [x] No writes outside the \`autoethsearch/autoethsearch.org\` repository (protocol F4).

## Untrusted sources consulted

Git metadata from https://github.com/ethereum/lean-sphincs/tree/$sha

## Summary

Prepare $next with fresh assignments and retain $current as historical evidence. This is a mechanical proposal. The gate independently regenerates the proposed files from trusted main and public Git metadata.

## Validation

The repository checker and whitespace checks passed. No upstream code ran.
BODY
bun "$trusted/checker/src/cli.ts" lint-pr-body "$tmp/body" "$work"
echo "$title"
# Restrict discovery to this repository. A failed query must never be treated
# as a successful no-op. A previously declined or reverted proposal needs review.
pulls=$(gh api "repos/$repo/pulls?state=all&base=main&head=autoethsearch:$branch") || fail "Could not check proposals for $branch"
count=$(jq -er 'if type == "array" then length else error("Invalid PR list") end' <<<"$pulls")
[[ $count -le 1 ]] || fail "Multiple proposals for $branch. Inspect them before retrying."
pr=
ready=false
if [[ $count == 1 ]]; then
  pr=$(jq -er '.[0].number' <<<"$pulls")
  [[ $pr =~ ^[1-9][0-9]*$ ]]
  jq -e '.[0].state == "open" and .[0].head.repo.id == 1494257570' <<<"$pulls" >/dev/null ||
    fail "Proposal #$pr is closed or unavailable. Inspect it before retrying."
  if jq -e '.[0].draft == false' <<<"$pulls" >/dev/null; then
    echo "Already proposed $sha in #$pr"
    [[ $1 == --auto ]] || exit 0
    ready=true
  else
    jq -e '.[0].draft == true' <<<"$pulls" >/dev/null
  fi
fi
[[ $1 != --check ]] || exit 0
[[ $(upstream) == "$sha" && $(gh api repos/$repo/commits/main --jq .sha) == "$base" ]]
for k in user.name user.email gpg.format user.signingkey gpg.ssh.allowedSignersFile; do
  value=$(git config --get "$k")
  [[ -n $value ]]
  candidate config --local "$k" "$value"
done
# Recover an interrupted push/create/ready sequence only if the remote
# signature, parent and complete tree agree with this locally checked candidate.
remote=$(candidate ls-remote --heads origin "refs/heads/$branch")
if [[ -n $remote ]]; then
  head=${remote%%$'\t'*}
  [[ $head =~ ^[0-9a-f]{40}$ ]]
  candidate fetch --quiet --no-tags origin "refs/heads/$branch"
  [[ $(candidate rev-parse FETCH_HEAD) == "$head" ]]
  candidate verify-commit "$head"
  # A retry after midnight must recreate the signed proposal with its original
  # pin date. Rebuild only in a fresh checkout. Never execute candidate code.
  if [[ $1 == --auto && $(candidate rev-parse "$head^{tree}") != "$(candidate write-tree)" ]]; then
    day=$(candidate show "$head:baseline/$next/PIN-$next-spec.md" | sed -n "s/^date_pinned: '\([0-9-]*\)'$/\1/p")
    [[ $day =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]]
    work=$tmp/retry
    git clone --quiet --single-branch --no-tags --no-hardlinks --branch main "$tmp/candidate" "$work"
    [[ $(candidate rev-parse HEAD) == "$base" ]]
    bun "$trusted/scripts/ops/advance-baseline.ts" "$work" "$sha" "$day"
    candidate add -- README.md baseline tasks graph
    regenerated=$(candidate write-tree)
    work=$tmp/candidate
    [[ $(candidate rev-parse "$head^{tree}") == "$regenerated" ]] || fail "Rebuilt proposal differs"
  else
    regenerated=$(candidate write-tree)
  fi
  [[ $(candidate show -s --format=%P "$head") == "$base" &&
     $(candidate rev-parse "$head^{tree}") == "$regenerated" ]] ||
    fail "Existing $branch differs from the checked candidate. Inspect it manually."
else
  [[ -z $pr ]] || fail "Missing branch for #$pr"
  candidate switch -c "$branch"
  candidate commit -S -s -m "$title" -m $'Agent: baseline scheduler/none\nTask: none'
  candidate verify-commit HEAD
  head=$(candidate rev-parse HEAD)
  candidate -c credential.helper= -c 'credential.helper=!gh auth git-credential' push origin "HEAD:refs/heads/$branch"
fi
if [[ -z $pr ]]; then
  pr=$(gh pr create -R "$repo" --base main --head "$branch" --title "$title" --body-file "$tmp/body")
  [[ $pr =~ ^https://github.com/autoethsearch/autoethsearch[.]org/pull/([1-9][0-9]*)$ ]]
  pr=${BASH_REMATCH[1]}
  ready=true
fi
[[ $(upstream) == "$sha" && $(gh api repos/$repo/commits/main --jq .sha) == "$base" ]]
gh api "repos/$repo/pulls/$pr" | jq -e --argjson ready "$ready" --arg head "$head" --arg branch "$branch" '
  .state == "open" and .draft == ($ready | not) and .base.ref == "main" and
  .head.repo.id == 1494257570 and .head.ref == $branch and .head.sha == $head' >/dev/null ||
  fail "Proposal #$pr changed before verification"
# Recover a draft left by an earlier scheduler. New proposals open ready.
if [[ $ready == false ]]; then
  gh pr ready -R "$repo" "$pr"
fi
echo "https://github.com/$repo/pull/$pr"
[[ $1 == --auto ]] || exit 0

# Only enqueue this exact regenerated, signed tree. GitHub evaluates the
# protected merge group again. A later timer run can pick up pending checks.
for attempt in {1..27}; do
  checks=$(gh api "repos/$repo/commits/$head/check-runs?filter=latest&per_page=100")
  if jq -e 'any(.check_runs[]; .conclusion == "failure" or .conclusion == "cancelled" or .conclusion == "timed_out")' <<<"$checks" >/dev/null; then
    fail "Checks failed for #$pr"
  fi
  if jq -e '
      def passed($name;$app): any(.check_runs[]; .name == $name and .app.id == $app and .conclusion == "success");
      .total_count == (.check_runs|length) and
      passed("check";15368) and passed("infra";15368) and passed("sphincs-gate";6187302) and
      all(.check_runs[]; .conclusion == "success" or .conclusion == "skipped" or .conclusion == "neutral")
    ' <<<"$checks" >/dev/null; then
    break
  fi
  if [[ $attempt == 27 ]]; then echo "Checks pending for #$pr"; exit 0; fi
  sleep 25
done
[[ $(upstream) == "$sha" && $(gh api repos/$repo/commits/main --jq .sha) == "$base" ]]
node=$(gh api "repos/$repo/pulls/$pr" | jq -er --arg head "$head" --arg branch "$branch" --arg base "$base" '
  select(.state == "open" and .draft == false and .base.ref == "main" and .base.sha == $base and .commits == 1 and
    .head.repo.id == 1494257570 and .head.ref == $branch and .head.sha == $head) | .node_id')
gh api graphql -f query='mutation($id:ID!,$sha:GitObjectID!){enqueuePullRequest(input:{pullRequestId:$id,expectedHeadOid:$sha}){mergeQueueEntry{state position}}}' \
  -f id="$node" -f sha="$head"
