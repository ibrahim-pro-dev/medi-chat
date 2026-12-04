#!/usr/bin/env bash
cd "$(dirname "$0")"
for f in medichat-tunnel.pid medichat.pid; do
  if [ -f "$f" ]; then
    kill "$(cat "$f")" 2>/dev/null || true
    rm -f "$f"
  fi
done
fuser -k 5000/tcp 2>/dev/null || true
echo "MediChat tunnel and server stopped."
