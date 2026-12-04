#!/usr/bin/env bash
# Start MediChat behind a Cloudflare quick tunnel with basic-auth protection.
set -euo pipefail
cd "$(dirname "$0")"

CREDS="public-access.txt"
if [ ! -f "$CREDS" ]; then
  .venv312/bin/python - <<'PY'
import secrets, string
pw = ''.join(secrets.choice(string.ascii_letters + string.digits) for _ in range(18))
open('public-access.txt', 'w').write(f"username: medichat\npassword: {pw}\n")
PY
fi

export MEDICHAT_USER="$(awk '/^username:/{print $2}' "$CREDS")"
export MEDICHAT_PASS="$(awk '/^password:/{print $2}' "$CREDS")"

PYTHON=".venv312/bin/python"
[ -x "$PYTHON" ] || PYTHON="python3"
CLOUDFLARED="$HOME/.local/bin/cloudflared"

# Always restart the local server so auth env vars are current.
fuser -k 5000/tcp 2>/dev/null || true
sleep 1
nohup "$PYTHON" app.py > /tmp/medichat-server.log 2>&1 &
echo $! > medichat.pid

nohup "$CLOUDFLARED" tunnel --no-autoupdate --url http://127.0.0.1:5000 \
  > /tmp/medichat-tunnel.log 2>&1 &
echo $! > medichat-tunnel.pid

echo "Waiting for public URL..."
URL=""
for _ in $(seq 1 40); do
  URL="$(grep -oE 'https://[a-zA-Z0-9-]+\.trycloudflare\.com' /tmp/medichat-tunnel.log | head -1 || true)"
  [ -n "$URL" ] && break
  sleep 1
done

if [ -z "$URL" ]; then
  echo "Tunnel did not start. See /tmp/medichat-tunnel.log"
  tail -20 /tmp/medichat-tunnel.log
  exit 1
fi

echo
echo "MediChat public URL: $URL"
echo "Credentials: $(cat "$CREDS" | tr '\n' ' ')"
echo
echo "Stop with: ./stop-public.sh"
