#!/usr/bin/env bash
set -euo pipefail
log=$(mktemp)
metadata=$(mktemp)
trap 'rm -f "$log" "$metadata"' EXIT
for attempt in 1 2 3; do
  if npm run "deploy:$DATASET" 2>&1 | tee "$log"; then
    break
  fi
  if [ "$attempt" -eq 3 ] || ! grep -Fq 'Upload took too long.' "$log"; then
    exit 1
  fi
  echo "Asset upload session expired. Resuming with a new session."
done

host="https://neglegere-opendata-${DATASET}.ikuosaito1989.workers.dev"
for attempt in {1..12}; do
  query="?release=$GITHUB_SHA-$attempt"
  if curl -fsS "$host/apis/$DATASET/openapi.json$query" |
    cmp - "dist-$DATASET/apis/$DATASET/openapi.json" &&
    curl --compressed -fsS "$host/v1/metadata.json$query" -o "$metadata" &&
    python3 -c 'import json,sys; assert json.load(open(sys.argv[1])) == json.load(open(sys.argv[2]))' \
      "$metadata" "dist-$DATASET/v1/metadata.json" &&
    python3 tests/check_worker_pagination.py "$host" "$DATASET" "dist-$DATASET"; then
    exit 0
  fi
  if [ "$attempt" -eq 12 ]; then exit 1; fi
  sleep 5
done
