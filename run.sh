#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"
if [ -x ".venv312/bin/python" ]; then
  exec .venv312/bin/python app.py
fi
exec python3 app.py
