#!/bin/bash
set -e
node /app/src/serve.ts /usr/share/nginx/html 8080 &
api=$!
nginx -g 'daemon off;' &
nginx=$!
trap 'kill "$api" "$nginx" 2>/dev/null || true' EXIT
trap 'exit 0' TERM INT
wait -n "$api" "$nginx"
