#!/usr/bin/env bash
set -euo pipefail
log=$(mktemp)
metadata=$(mktemp)
trap 'rm -f "$log" "$metadata"' EXIT
for attempt in {1..12}; do
  if npm run "deploy:$DATASET" 2>&1 | tee "$log"; then
    break
  fi
  if [ "$attempt" -eq 12 ] || ! grep -Eq 'Upload took too long\.|/workers/assets/upload([/?]|[)])' "$log"; then
    exit 1
  fi
  echo "Static asset upload failed before publication. Resuming with a new session."
  sleep 15
done

host="https://neglegere-opendata-${DATASET}.ikuosaito1989.workers.dev"
for attempt in {1..12}; do
  query="?release=$GITHUB_SHA-$attempt"
  if curl -fsS "$host/apis/$DATASET/openapi$query" |
    cmp - "dist-$DATASET/apis/$DATASET/openapi" &&
    curl --compressed -fsS "$host/v1/metadata$query" -o "$metadata" &&
    python3 -c 'import json,sys; assert json.load(open(sys.argv[1])) == json.load(open(sys.argv[2]))' \
      "$metadata" "dist-$DATASET/v1/metadata" &&
    python3 tests/check_static_delivery.py "$host" "$DATASET"; then
    exit 0
  fi
  if [ "$attempt" -eq 12 ]; then exit 1; fi
  sleep 5
done
