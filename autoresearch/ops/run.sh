#!/usr/bin/env bash
set -euo pipefail
case "${1:-}" in
  backup) exec bin/node bundle/autoresearch/ops/backup.mjs snapshot ;;
  reproduce|mirror)
    unset CATALOG_PATH
    if [[ -f catalog/current ]]; then
      hash=$(cat catalog/current)
      [[ "$hash" =~ ^[0-9a-f]{40}$ ]]
      export CATALOG_PATH="$PWD/catalog/$hash"
    fi
    exec bin/node "bundle/autoresearch/ops/$1.mjs" ;;
  publish|monitor) exec bin/node "bundle/autoresearch/ops/$1.mjs" ;;
  *) exit 2 ;;
esac
