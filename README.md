# MediChat — AI-Based Medicine Information & Billing System (Prototype)

Workflow: **Medicine Search → Database → RAG + AI → Information Display → Voice Assistance → Billing**

MediChat is a pharmacy-counter prototype. It is **not** a camera-based medicine identification app; there is no camera, OpenCV, or image OCR in this project.

## What is included

| Layer | Prototype implementation | Production path |
| --- | --- | --- |
| Frontend | HTML, CSS, vanilla JavaScript | Same UI, hardened |
| Backend | Flask REST API | Flask / gunicorn |
| Database | SQLite (`data/medichat.sqlite3`) | MySQL (schema is intentionally close) |
| Vector search | ChromaDB with deterministic offline embeddings; pure-Python fallback | ChromaDB server + domain embeddings |
| AI | Local Ollama (`qwen2.5-coder:14b` by default) via HTTP | Any local/remote LLM |
| Voice | Browser Web Speech API (TTS + optional voice input), multilingual | Dedicated TTS service |

The medicine data is bundled at `data/tablets_and_drugs.json` and imported into
SQLite on first run; the vector index is rebuilt automatically.

## Run it

```bash
cd medichat
python3.12 -m venv .venv312          # ChromaDB needs Python ≤ 3.13
.venv312/bin/pip install -r requirements.txt
./run.sh
```

Open <http://localhost:5000>.

Ollama must be running for AI answers (`ollama serve`). If it is unavailable,
MediChat automatically falls back to extractive answers from the verified
database — no invented details, no internet required.

Environment overrides:

```bash
export OLLAMA_MODEL=qwen2.5-coder:14b   # or any model you have locally
export OLLAMA_URL=http://127.0.0.1:11434
export OLLAMA_TIMEOUT=90
export PORT=5000
export MEDICHAT_SOURCE_JSON=/path/to/tablets_and_drugs.json  # optional dataset override
```

## API endpoints

- `GET /api/status` — database, vector store and Ollama status
- `GET /api/search?q=…` — exact/prefix/fuzzy medicine suggestions
- `GET /api/medicine/<id>` — full verified record
- `GET /api/medicines` — browse the database
- `POST /api/chat` — RAG-grounded answer (`{"question": "…"}`)
- `POST /api/reindex` — rebuild the vector index after data updates
- `POST /api/bill` — worker-confirmed bill (`{"worker_name": "…", "confirmed": true, "items": […]}`)
- `GET /api/bills`, `GET /api/bill/<id>` — bill history and preview

## Public internet access

```bash
./serve-public.sh   # starts Flask + Cloudflare quick tunnel, prints URL and password
./stop-public.sh    # stops both
```

Credentials are saved in `public-access.txt` (username `medichat`, random password).
Basic auth is enabled whenever `MEDICHAT_USER` and `MEDICHAT_PASS` are set.
Cloudflare quick tunnels are temporary; the URL changes on each restart.

## MySQL migration notes

- Replace `INTEGER PRIMARY KEY AUTOINCREMENT` with `INT AUTO_INCREMENT PRIMARY KEY`.
- Swap `sqlite3.connect(...)` in `db.py` for a MySQL driver connection and keep the same table/column names.
- Use `COLLATE NOCASE` equivalent (MySQL default collations are usually case-insensitive).
- Keep the `UNIQUE(name, kind, source)` index for fast, reliable lookups.

## Safety

Educational and workflow-support prototype only. It does not diagnose,
prescribe, give doses, or replace professional judgement. Always verify the
prescription, patient identity, dose, allergies and expiry. Antibiotic,
insulin, opioid and controlled medicines require particular care.
