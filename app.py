"""MediChat prototype backend: Flask + SQLite + ChromaDB RAG + local Ollama."""

from __future__ import annotations

import hmac
import json
import os
import re
import sys
import urllib.request
from pathlib import Path

from flask import Flask, jsonify, request, send_from_directory

import db
from rag import RAGStore

ROOT = Path(__file__).resolve().parent
OLLAMA_URL = os.getenv("OLLAMA_URL", "http://127.0.0.1:11434")
OLLAMA_MODEL = os.getenv("OLLAMA_MODEL", "qwen2.5-coder:14b")
OLLAMA_TIMEOUT = float(os.getenv("OLLAMA_TIMEOUT", "90"))
DISCLAIMER = (
    "This is educational information from a limited reference database, not "
    "medical advice. Confirm details with a pharmacist or doctor."
)

app = Flask(__name__, static_folder="static", static_url_path="/static")
AUTH_USER = os.getenv("MEDICHAT_USER", "")
AUTH_PASS = os.getenv("MEDICHAT_PASS", "")


@app.before_request
def basic_auth():
    if not AUTH_USER or not AUTH_PASS:
        return None
    auth = request.authorization
    if (
        auth
        and hmac.compare_digest(auth.username or "", AUTH_USER)
        and hmac.compare_digest(auth.password or "", AUTH_PASS)
    ):
        return None
    response = jsonify({"error": "Authentication required"})
    response.status_code = 401
    response.headers["WWW-Authenticate"] = 'Basic realm="MediChat"'
    return response


db.init_db()
try:
    db.import_medicines()
except FileNotFoundError as exc:
    # Keep serving whatever is already in SQLite instead of failing to boot.
    print(f"warning: {exc}", file=sys.stderr)
rag = RAGStore()


@app.get("/")
def index():
    return send_from_directory(app.static_folder, "index.html")


@app.get("/favicon.ico")
def favicon():
    return "", 204


@app.get("/healthz")
def healthz():
    return jsonify({"ok": True})


@app.get("/api/status")
def status():
    models = []
    online = False
    try:
        with urllib.request.urlopen(f"{OLLAMA_URL}/api/tags", timeout=3) as resp:
            models = [m.get("name") for m in json.load(resp).get("models", [])]
        online = OLLAMA_MODEL in models
    except Exception:
        pass
    return jsonify(
        {
            "app": "MediChat",
            "database": "SQLite (MySQL-compatible schema)",
            "medicines": db_conn_count(),
            "rag": rag.status(),
            "ollama": {
                "online": online,
                "model": OLLAMA_MODEL,
                "models": models[:10],
            },
        }
    )


def db_conn_count() -> int:
    import sqlite3

    with sqlite3.connect(db.DB_PATH) as conn:
        return conn.execute("SELECT COUNT(*) FROM medicines").fetchone()[0]


@app.get("/api/search")
def search():
    query = request.args.get("q", "")
    return jsonify({"query": query, "results": db.search_medicines(query)})


@app.get("/api/medicines")
def medicines():
    query = request.args.get("q", "")
    if query:
        results = db.search_medicines(query, limit=500)
    else:
        results = db.all_medicines(limit=500)
    return jsonify({"count": len(results), "results": results})


@app.get("/api/medicine/<int:medicine_id>")
def medicine(medicine_id: int):
    record = db.get_medicine(medicine_id)
    if not record:
        return jsonify({"error": "Medicine not found"}), 404
    return jsonify(record)


@app.post("/api/reindex")
def reindex():
    count = rag.rebuild()
    return jsonify({"reindexed": count, "rag": rag.status()})


SYSTEM_PROMPT = """You are MediChat, a helpful assistant for a pharmacy counter.
Answer using ONLY the verified reference context provided below. Never invent
facts, doses, prices, interactions, or medical advice. If the context does not
contain the answer, say clearly that the verified database does not have it and
suggest asking a pharmacist or doctor. Write in simple, friendly language,
under 150 words. Do not make up sources. Always finish with this exact sentence:
"This is educational information, not medical advice; confirm with a pharmacist or doctor."
"""


def _fallback_answer(question: str, hits: list[dict]) -> str:
    if not hits:
        return (
            "I could not find verified information about that in the local "
            "database. Please ask a pharmacist or doctor. " + DISCLAIMER
        )
    parts = ["Here is what the verified database says:"]
    for hit in hits[:2]:
        parts.append(hit["text"])
    return "\n\n".join(parts) + "\n\n" + DISCLAIMER


def _ollama_answer(question: str, hits: list[dict]) -> tuple[str, bool]:
    context = "\n\n".join(
        f"[{i}] {hit['text']}\nSource: {hit['metadata'].get('source', 'database')}"
        for i, hit in enumerate(hits, start=1)
    )
    payload = {
        "model": OLLAMA_MODEL,
        "stream": False,
        "options": {"temperature": 0.15, "num_predict": 300},
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {
                "role": "user",
                "content": f"Verified context:\n{context}\n\nQuestion: {question}",
            },
        ],
    }
    req = urllib.request.Request(
        f"{OLLAMA_URL}/api/chat",
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=OLLAMA_TIMEOUT) as resp:
            data = json.load(resp)
        answer = (data.get("message") or {}).get("content", "").strip()
        if answer:
            return answer, True
    except Exception:
        pass
    return _fallback_answer(question, hits), False


@app.post("/api/chat")
def chat():
    body = request.get_json(silent=True) or {}
    question = str(body.get("question") or body.get("message") or "").strip()
    if not question:
        return jsonify({"error": "Please enter a question."}), 400
    if len(question) > 1000:
        return jsonify({"error": "Question is too long."}), 400

    greeting = re.fullmatch(r"(hi|hello|hey|namaste|good (morning|evening)|yo)[!. ]*", question, re.I)
    if greeting:
        return jsonify(
            {
                "answer": (
                    "Hello! I'm MediChat. Ask me about a medicine in your database "
                    "and I'll explain it using verified information. " + DISCLAIMER
                ),
                "sources": [],
                "model": None,
                "grounded": False,
            }
        )

    hits = rag.retrieve(question, k=5)
    if hits:
        threshold = max(0.15, hits[0]["score"] * 0.8)
        relevant = [hit for hit in hits if hit["score"] >= threshold]
        hits = (relevant or hits[:1])[:4]
    answer, grounded = _ollama_answer(question, hits)
    sources = []
    for hit in hits:
        name = hit["metadata"].get("name")
        source = hit["metadata"].get("source")
        label = " · ".join(str(x) for x in (name, source) if x)
        if label and label not in sources:
            sources.append(label)
    return jsonify(
        {"answer": answer, "sources": sources[:4], "model": OLLAMA_MODEL if grounded else None, "grounded": grounded}
    )


@app.post("/api/bill")
def create_bill():
    try:
        bill = db.create_bill(request.get_json(silent=True) or {})
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
    return jsonify(bill), 201


@app.get("/api/bills")
def bills():
    return jsonify({"bills": db.list_bills()})


@app.get("/api/bill/<int:bill_id>")
def bill(bill_id: int):
    record = db.get_bill(bill_id)
    if not record:
        return jsonify({"error": "Bill not found"}), 404
    return jsonify(record)


@app.errorhandler(404)
def not_found(_error):
    return jsonify({"error": "Not found"}), 404


@app.errorhandler(500)
def server_error(_error):
    return jsonify({"error": "Internal server error"}), 500


if __name__ == "__main__":
    port = int(os.getenv("PORT", "5000"))
    debug = os.getenv("FLASK_DEBUG", "").lower() in {"1", "true", "yes"}
    app.run(host="0.0.0.0", port=port, debug=debug)
