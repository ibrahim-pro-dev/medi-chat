# MediChat

MediChat is a pharmacy-counter assistant for looking up medicines, getting grounded explanations, and preparing bills. It is a **prototype for workflow support** — not a diagnostic tool and not a substitute for a pharmacist or doctor.

> **Safety note:** Answers are based on a local reference dataset. Always verify medicine name, strength, dose, allergies, interactions, and expiry before dispensing. Antibiotics, insulin, opioids, and other controlled medicines require extra care.

## What it does

- **Medicine search** — fast lookup by brand/generic name over a bundled reference dataset.
- **Grounded answers (RAG)** — retrieves verified records from SQLite and uses them as context.
- **Local-LLM optional** — uses Ollama when available; falls back to extractive, database-grounded answers when it is not (no invented facts).
- **Voice assistance** — browser speech input/output (Web Speech API).
- **Billing** — worker-confirmed bill creation with bill history.

## Tech stack

- **Backend:** Flask (gunicorn in production)
- **Database:** SQLite (schema kept close to MySQL for easy migration)
- **Retrieval:** ChromaDB persistent vector index when available; deterministic in-memory fallback otherwise
- **Frontend:** static HTML/CSS/vanilla JS served by Flask
- **Data:** `data/tablets_and_drugs.json` (bundled; imported into SQLite on startup)

## Project layout

```text
.
├── app.py                  # Flask app / API routes
├── db.py                   # SQLite schema, import, search, billing
├── rag.py                  # Retrieval (ChromaDB + in-memory fallback)
├── static/                 # Frontend (index.html, app.js, styles.css)
├── data/tablets_and_drugs.json
├── requirements.txt
├── Procfile                # PaaS process entry (gunicorn)
├── render.yaml             # Render blueprint (optional)
├── runtime.txt             # Python version hint for PaaS
├── .env.example
├── run.sh                  # Local dev run
├── serve-public.sh         # Self-host via Cloudflare quick tunnel
└── stop-public.sh
```

## Run locally

Requires Python 3.12+ (ChromaDB wheels are not published for every newer Python; the app still works without ChromaDB via the built-in fallback).

```bash
python -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt
./run.sh                          # or: python app.py
```

Open http://localhost:5000

### Optional: local AI answers (Ollama)

```bash
ollama serve
ollama pull qwen2.5-coder:14b     # or any local model
export OLLAMA_MODEL=qwen2.5-coder:14b
export OLLAMA_URL=http://127.0.0.1:11434
```

If Ollama is not running, MediChat automatically falls back to extractive answers from the verified database.

## Configuration

See [`.env.example`](.env.example). Key variables:

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `5000` | Server port |
| `MEDICHAT_USER` / `MEDICHAT_PASS` | unset | Enable HTTP basic auth (recommended for public deploys) |
| `MEDICHAT_DATA_DIR` | `./data` | Base data directory |
| `MEDICHAT_DB_PATH` | `$MEDICHAT_DATA_DIR/medichat.sqlite3` | SQLite DB path |
| `MEDICHAT_CHROMA_DIR` | `$MEDICHAT_DATA_DIR/chroma` | Chroma index path |
| `MEDICHAT_SOURCE_JSON` | `./data/tablets_and_drugs.json` | Source dataset to import |
| `OLLAMA_URL` / `OLLAMA_MODEL` | local defaults | Optional Ollama backend |

## Deploy to a PaaS (Render / Railway / Fly)

The app is a standard Python web service (`gunicorn app:app`) and listens on `$PORT`.

### Render

1. Push this repo to GitHub.
2. In Render, create a **New Web Service** from the repo (or use the included `render.yaml` Blueprint).
3. Build command: `pip install -r requirements.txt`
4. Start command: `gunicorn app:app --bind 0.0.0.0:$PORT --workers ${WEB_CONCURRENCY:-2} --threads ${WEB_THREADS:-4} --timeout ${GUNICORN_TIMEOUT:-120}`
5. Health check path: `/healthz`
6. Set env vars (at minimum, set `MEDICHAT_USER` and `MEDICHAT_PASS` for a public deployment).

### Railway

1. Create a new project from the GitHub repo.
2. Railway will detect Python; the included `Procfile` provides the start command.
3. Add `MEDICHAT_USER` / `MEDICHAT_PASS` (and any other env vars) in the service variables.

### Fly.io

1. `fly launch` (Python app) and set the internal port to `5000` / use the `PORT` env.
2. Use the `Procfile` start command, or set: `gunicorn app:app --bind 0.0.0.0:8080`.
3. Set secrets: `fly secrets set MEDICHAT_USER=... MEDICHAT_PASS=...`

### Notes on persistence

- The medicine reference DB is rebuilt automatically from the bundled `data/tablets_and_drugs.json` on startup, so the app boots cleanly on an **ephemeral filesystem**.
- **Bills** are stored in SQLite. On an ephemeral filesystem they are lost on restart/redeploy. To keep bills, mount a persistent disk and point `MEDICHAT_DATA_DIR` (or `MEDICHAT_DB_PATH`) at it.
- `render.yaml` includes a disk mount example; adjust for your plan/provider.

## Client experience

The frontend is a single-page app (`static/index.html`, `static/app.js`, `static/styles.css`) designed to be handed to counter staff with no build step.

- **English / Tanglish** — use the language chip in the chat footer or **Settings → Language**. Tanglish mode makes the assistant answer in Tamil written with Roman letters mixed with simple English, and switches read-aloud/voice input accordingly. The verified source records remain in English.
- **Voice picker** — **Settings → Voice** offers Auto, Adam and Ava (Ave), plus any other voices installed in the browser. If a named voice isn't available, the app falls back to the closest installed voice and says so.
- **How Tanglish answers work** — this is a frontend-only feature: the client asks the model to reply in Tanglish and restyles the fixed disclaimer/fallback messages. A live model (e.g. local Ollama) is needed for full Tanglish sentences; without one, the app stays safe and shows database-grounded English facts with a Tanglish disclaimer.
- **Loading and error states** — search, record loading, bills and chat show skeletons, animated thinking dots and inline errors; toasts confirm actions.
- **Mobile ready** — navigation becomes a bottom tab bar on phones; tables scroll horizontally; layouts collapse to one column.
- **Accessible** — skip link, labelled controls, combobox/listbox search with arrow-key navigation, `aria-live` status regions, visible focus rings, reduced-motion support, and keyboard shortcuts: `/` or `Ctrl/⌘+K` to search, `Alt+1…5` to switch views, `Esc` to close suggestions.
- **Printable bills** — the bill preview prints cleanly via the browser's print dialog.

## API

- `GET /healthz` — health check
- `GET /api/status` — DB/RAG/Ollama status
- `GET /api/search?q=…` — medicine suggestions
- `GET /api/medicine/<id>` — full record
- `GET /api/medicines` — browse/list
- `POST /api/chat` — grounded answer (`{"question": "..."}`)
- `POST /api/reindex` — rebuild vector index
- `POST /api/bill` — create bill (`{"worker_name":"...","confirmed":true,"items":[...]}`)
- `GET /api/bills` / `GET /api/bill/<id>` — bill history

## Self-hosting with a quick public tunnel

For a quick personal demo on your own machine (Cloudflare tunnel + basic auth):

```bash
./serve-public.sh   # prints a public URL + credentials
./stop-public.sh
```

## License

MIT — see [LICENSE](LICENSE).
