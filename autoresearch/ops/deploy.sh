#!/usr/bin/env bash
# Install only a reviewed, tested release. Run this script from a trusted copy.
set -euo pipefail
umask 077
action=${1:-}
repo=${2:-}
target=${3:-}
digest=${4:-}
[[ "$action" == verify || "$action" == install ]] && [[ "$target" =~ ^[0-9a-f]{40}$ ]] || {
  echo "Usage: deploy.sh verify REPO COMMIT or deploy.sh install REPO COMMIT ARCHIVE_SHA256" >&2
  exit 2
}
repo=$(realpath "$repo")
stage=$(mktemp -d)
next=""
cleanup() {
  rm -rf -- "$stage"
  if [[ -n "$next" && -d "$next" ]]; then rm -rf -- "$next"; fi
}
trap cleanup EXIT
git -C "$repo" archive "$target" autoresearch site/src/assets > "$stage/bundle.tar"
actual=$(sha256sum "$stage/bundle.tar"|cut -d' ' -f1)
if [[ "$action" == install ]]; then
  [[ "$actual" == "$digest" ]] || { echo "Archive digest mismatch" >&2; exit 1; }
  [[ "$(git -C "$repo" remote get-url origin)" == https://github.com/autoethsearch/autoethsearch.org.git ]]
  tip=$(git -C "$repo" ls-remote origin refs/heads/m/ethereum-autoresearch|cut -f1)
  [[ "$target" == "$tip" ]] || { echo "Recheck the current release commit" >&2; exit 1; }
fi
mkdir "$stage/check"
tar -C "$stage/check" -xf "$stage/bundle.tar"
[[ -z "$(find "$stage/check" -type l -print -quit)" ]]
if [[ "$action" == verify ]]; then
  cd "$stage/check"
  mkdir "$stage/home"
  env -i PATH="$PATH" HOME="$stage/home" node autoresearch/validate.mjs
  env -i PATH="$PATH" HOME="$stage/home" node --test autoresearch/*.test.mjs
  echo "Commit $target"
  echo "Archive SHA256 $actual"
  exit
fi

app=${AUTOETHSEARCH_ROOT:?Set AUTOETHSEARCH_ROOT to the independent Autoethsearch service directory}
[[ "$app" == /* && -x "$app/bin/node" && -f "$app/release" && -d "$app/bundle" ]]
exec 9>"$app/.deploy.lock"
flock -n 9
old=$(cat "$app/release")
[[ "$old" =~ ^[0-9a-f]{40}$ && "$old" != "$target" ]]
git -C "$repo" merge-base --is-ancestor "$old" "$target"
# This check runs from the trusted installer before any candidate code.
# Approval material is provisioned out of band and never read from the archive.
previous=$(sha256sum "$app/bundle/autoresearch/protocol.mjs"|cut -d' ' -f1)
proposed=$(sha256sum "$stage/check/autoresearch/protocol.mjs"|cut -d' ' -f1)
if [[ "$previous" != "$proposed" ]]; then
  approval="$app/approved-protocol.sha256"
  [[ -f "$approval" && ! -L "$approval" && "$(<"$approval")" == "$proposed" ]] || {
    echo "Protocol change requires owner approval for $proposed" >&2
    exit 1
  }
fi
next=$(mktemp -d "$app/next-$target-XXXXXX")
tar -C "$next" -xf "$stage/bundle.tar"
"$app/bin/node" "$next/autoresearch/validate.mjs"
cd "$app"
test -f data/preview.db
saved=$(mktemp -d "$app/rollback-XXXXXX")
echo "Rollback directory $saved"
systemctl --user is-active --quiet autoethsearch.service
systemctl --user is-active --quiet autoethsearch-tunnel.service
systemctl --user is-active --quiet autoethsearch-sync.timer

# Keep all external access closed across migrations until smoke checks pass.
# An old binary may not understand the new schema, so preserve the DB as well.
gate=0; switched=0; stopped=0; success=0
finish() {
  set +e
  if [[ "$success" == 0 && "$switched" == 1 ]]; then
    systemctl --user stop autoethsearch.service || exit 1
    mkdir "$saved/failed" || exit 1
    if [[ -d bundle ]]; then mv bundle "$saved/failed/" || exit 1; fi
    for f in data/preview.db{,-wal,-shm,-journal}; do
      if [[ -e "$f" ]]; then mv "$f" "$saved/failed/" || exit 1; fi
    done
    cp "$saved/preview.db" data/preview.db || exit 1
    mv "$saved/bundle" bundle || exit 1
    cp "$saved/release" release && cp "$saved/catalog-base" catalog-base || exit 1
    if [[ -f "$saved/current" ]]; then cp "$saved/current" catalog/current || exit 1; fi
    echo "Restored previous application and database" >&2
  fi
  if [[ "$stopped" == 1 && "$success" == 0 ]]; then systemctl --user start autoethsearch.service || exit 1; fi
  if [[ "$gate" == 1 ]]; then systemctl --user start autoethsearch-tunnel.service || exit 1; fi
  systemctl --user start autoethsearch-sync.timer || exit 1
  cleanup
}
trap finish EXIT
systemctl --user stop autoethsearch-sync.timer
# No catalog or backup process should race the cutover.
for unit in autoethsearch-sync.service autoethsearch-backup.service; do
  [[ "$(systemctl --user show -p ActiveState --value "$unit")" =~ ^(inactive|failed)$ ]] || exit 1
done
[[ "$(<release)" == "$old" && "$(<catalog-base)" == "$old" ]]
cp release catalog-base "$saved/"
if [[ -f catalog/current ]]; then
  current=$(cat catalog/current)
  [[ "$current" =~ ^[0-9a-f]{40}$ ]]
  git -C "$repo" merge-base --is-ancestor "$current" "$target"
  cp catalog/current "$saved/"
fi
systemctl --user start autoethsearch-backup.service
gate=1; systemctl --user stop autoethsearch-tunnel.service
stopped=1; systemctl --user stop autoethsearch.service
bin/node --input-type=module - "$saved/preview.db" <<'JS'
import {DatabaseSync,backup} from 'node:sqlite';
const db=new DatabaseSync('data/preview.db',{readOnly:true});
await backup(db,process.argv[2]);
db.close();
const checked=new DatabaseSync(process.argv[2]);
checked.exec('PRAGMA journal_mode=DELETE');
if(checked.prepare('PRAGMA integrity_check').get().integrity_check!=='ok')throw Error('Backup failed');
checked.close();
JS
mv bundle "$saved/bundle"
switched=1
mv "$next" bundle
rm -f catalog/current
systemctl --user start autoethsearch.service
for delay in 1 2 3 5; do
  sleep "$delay"
  if curl --unix-socket "$app/app.sock" -fsS --max-time 10 http://autoethsearch.org/api/v1/status > "$stage/status.json" &&
    bin/node --input-type=module - "$stage/status.json" <<'JS'
import {readFileSync} from 'node:fs';
import {loadCatalog} from './bundle/autoresearch/validate.mjs';
const status=JSON.parse(readFileSync(process.argv[2]));
const expected=loadCatalog();
if(!status.ok||!status.githubEnabled||!status.operations||status.projects.length!==expected.length||
   !expected.every(p=>status.projects.some(s=>s.id===p.id&&s.revision===p.revision)))process.exit(1);
JS
  then
    for file in release catalog-base; do printf '%s\n' "$target" > "$file.next"; mv "$file.next" "$file"; done
    printf '%s %s\n' "$target" "$actual" > "$saved/installed"
    if [[ "$previous" != "$proposed" ]]; then mv "$approval" "$saved/approval-used"; fi
    success=1
    echo "Installed $target"
    exit 0
  fi
done
echo "Status smoke check failed" >&2
exit 1
