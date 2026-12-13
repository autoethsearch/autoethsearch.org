#!/bin/sh
# Usage: check-fork.sh LOGIN FORK_NAME [BRANCH [OLD_HEAD]]
# No branch means check only. A branch means check again and push HEAD.
set -eu
export GH_HOST=github.com
stop() { echo "SPHINCS setup stopped: $1" >&2; exit 1; }
[ "$#" -ge 2 ] && [ "$#" -le 4 ] || stop "expected login and fork name"
login=$1
name=$2
case "$login" in ''|-*|*[!A-Za-z0-9-]*) stop "invalid login";; esac
case "$name" in ''|.|..|-*|*[!A-Za-z0-9._-]*) stop "invalid fork name";; esac
gh auth status --active --hostname github.com >/dev/null 2>&1 ||
  stop "sign in to gh on github.com yourself"
read_api() { gh api --hostname github.com "$1" --jq "$2" 2>/dev/null; }
who=$(read_api user '.login') || stop "cannot verify gh user"
[ "$who" = "$login" ] || stop "gh and SPHINCS accounts differ"
base=leansphincs/sphincs.review
safe=$(read_api "repos/$base" '
  .id == 1494257570 and .full_name == "leansphincs/sphincs.review"
  and .permissions.admin == false') || stop "cannot verify upstream"
[ "$safe" = true ] || stop "unexpected upstream or admin access"
fork="$login/$name"
actual=$(read_api "repos/$fork" '
  select(.fork == true and .owner.type == "User" and
    .permissions.push == true and (.id | type) == "number" and
    .id != 1494257570 and .parent.id == 1494257570 and
    .parent.full_name == "leansphincs/sphincs.review")
  | .owner.login + "/" + .full_name') || stop "cannot verify fork"
[ "$actual" = "$login/$fork" ] || stop "expected your writable fork"
url="https://github.com/$fork.git"
fetch=$(git remote get-url --all origin) || stop "missing origin"
push=$(git remote get-url --push --all origin) || stop "no push URL"
[ "$fetch" = "$url" ] && [ "$push" = "$url" ] ||
  stop "unexpected or multiple origin URLs"
[ "$#" -ge 3 ] || exit 0
case "$3" in t/*|r/*|a/*|p/*|w/*) ;; *) stop "not a task branch";; esac
git check-ref-format "refs/heads/$3" || stop "invalid task branch"
[ "$(git branch --show-current)" = "$3" ] || stop "wrong branch"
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
  origin "HEAD:refs/heads/$3"
