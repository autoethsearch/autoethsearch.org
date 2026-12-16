#!/bin/sh
# Usage: check-fork.sh LOGIN FORK_NAME [BRANCH [OLD_HEAD]]
#        check-fork.sh LOGIN FORK_NAME BRANCH --verify-pr NUMBER
# Two arguments or --verify-pr means read-only. Otherwise recheck and push HEAD.
set -eu
export GH_HOST=github.com GH_PROMPT_DISABLED=1 GIT_TERMINAL_PROMPT=0
stop() { echo "SPHINCS setup stopped: $1" >&2; exit 1; }
[ "$#" -ge 2 ] && [ "$#" -le 5 ] || stop "expected login and fork name"
login=$1
name=$2
case "$login" in ''|-*|*[!A-Za-z0-9-]*) stop "invalid login";; esac
case "$name" in ''|.|..|-*|*[!A-Za-z0-9._-]*) stop "invalid fork name";; esac
gh auth status --active --hostname github.com >/dev/null 2>&1 ||
  stop "sign in to gh on github.com yourself"
read_api() { gh api --hostname github.com "$1" --jq "$2" 2>/dev/null; }
who=$(read_api user 'select(.type == "User" and (.id | type) == "number" and .id > 0)
  | .login + " " + (.id | tostring)') || stop "cannot verify gh user"
user_id=${who##* }
[ "$who" = "$login $user_id" ] || stop "gh and SPHINCS accounts differ"
base=autoethsearch/autoethsearch.org
safe=$(read_api "repos/$base" '
  .id == 1494257570 and .full_name == "autoethsearch/autoethsearch.org"
  and .fork == false and (.permissions.admin | type) == "boolean"') ||
  stop "cannot verify upstream"
[ "$safe" = true ] || stop "unexpected upstream or unknown permissions"
fork="$login/$name"
actual=$(read_api "repos/$fork" '
  select(.fork == true and .owner.type == "User" and
    .permissions.push == true and (.id | type) == "number" and
    .id > 0 and .id != 1494257570 and .parent.id == 1494257570 and
    .parent.full_name == "autoethsearch/autoethsearch.org")
  | [.owner.login, .owner.id, .full_name, .id] | map(tostring) | join(" ")') ||
  stop "cannot verify fork"
fork_id=${actual##* }
[ "$actual" = "$login $user_id $fork $fork_id" ] || stop "expected your writable fork"
url="https://github.com/$fork.git"
fetch=$(git remote get-url --all origin) || stop "missing origin"
push=$(git remote get-url --push --all origin) || stop "no push URL"
[ "$fetch" = "$url" ] && [ "$push" = "$url" ] ||
  stop "unexpected or multiple origin URLs"
[ "$#" -ge 3 ] || exit 0
case "$3" in t/*|r/*|a/*|p/*|w/*) ;; *) stop "not a task branch";; esac
case "$3" in *[!A-Za-z0-9_./-]*) stop "invalid branch characters";; esac
git check-ref-format "refs/heads/$3" || stop "invalid task branch"
[ "$(git branch --show-current)" = "$3" ] || stop "wrong branch"
sha=$(git rev-parse --verify 'HEAD^{commit}') || stop "missing commit"
if [ "$#" = 5 ]; then
  [ "$4" = --verify-pr ] || stop "expected --verify-pr"
  case "$5" in ''|0*|*[!0-9]*) stop "invalid PR number";; esac
  match=$(read_api "repos/$base/pulls/$5" '
    select(.state == "open" and .base.repo.id == 1494257570 and
      .base.repo.full_name == "autoethsearch/autoethsearch.org" and .base.ref == "main")
    | [.number, .user.login, .user.id, .head.repo.full_name, .head.repo.id, .head.ref, .head.sha]
    | map(tostring) | join(" ")') || stop "cannot verify PR"
  [ "$match" = "$5 $login $user_id $fork $fork_id $3 $sha" ] ||
    stop "PR does not match your submission"
  echo "https://github.com/$base/pull/$5"
  exit 0
fi
old=${4-}
if [ "$#" = 4 ]; then
  case "$old" in *[!0-9a-f]*) stop "invalid previous commit";; esac
  [ "${#old}" = 40 ] || stop "expected full previous commit"
fi
git -c http.followRedirects=false \
  -c 'http.https://github.com/.followRedirects=false' \
  -c 'credential.https://github.com.helper=' \
  -c 'credential.https://github.com.helper=!gh auth git-credential' \
  push --no-follow-tags --force-with-lease="refs/heads/$3:$old" \
  origin "$sha:refs/heads/$3"
remote=$(read_api "repos/$fork/git/ref/heads/$3" '.ref + " " + .object.sha') ||
  stop "push result uncertain, do not repeat it"
[ "$remote" = "refs/heads/$3 $sha" ] || stop "fork head mismatch, do not retry"
