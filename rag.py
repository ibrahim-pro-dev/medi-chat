"""Lightweight, offline RAG retrieval for MediChat.

Uses ChromaDB for persistent vector storage when available. A pure-Python
cosine-similarity fallback keeps the prototype working if ChromaDB cannot be
installed. Embeddings are deterministic hashed word/character features, so no
model download or network access is needed.
"""

from __future__ import annotations

import hashlib
import math
import os
import re
from pathlib import Path

from db import documents

ROOT = Path(__file__).resolve().parent
_DATA_DIR = Path(os.getenv("MEDICHAT_DATA_DIR", ROOT / "data"))
CHROMA_DIR = Path(os.getenv("MEDICHAT_CHROMA_DIR", _DATA_DIR / "chroma"))
DIM = 512
TOKEN_RE = re.compile(r"[a-z0-9]+")
STOPWORDS = {
    "a", "an", "and", "are", "can", "do", "does", "for", "how", "i", "in",
    "is", "it", "me", "of", "on", "or", "that", "the", "this", "to", "what",
    "when", "which", "who", "why", "with", "you", "my", "about", "tell",
}


def embed(text: str) -> list[float]:
    """Deterministic hashed embedding (word unigrams + character trigrams)."""
    vector = [0.0] * DIM
    text = (text or "").lower()
    words = TOKEN_RE.findall(text)
    features = list(words)
    for word in words:
        padded = f"^{word}$"
        features.extend(padded[i : i + 3] for i in range(len(padded) - 2))
    for feature in features:
        digest = hashlib.blake2b(feature.encode("utf-8"), digest_size=8).digest()
        index = int.from_bytes(digest[:4], "big") % DIM
        sign = 1.0 if digest[4] & 1 else -1.0
        vector[index] += sign
    norm = math.sqrt(sum(v * v for v in vector)) or 1.0
    return [v / norm for v in vector]


def _cosine(a: list[float], b: list[float]) -> float:
    return sum(x * y for x, y in zip(a, b))


def _lexical(query: str, text: str) -> float:
    """Boost exact medicine names and meaningful words over general text."""
    q_words = {w for w in TOKEN_RE.findall(query.lower()) if w not in STOPWORDS}
    if not q_words:
        return 0.0
    t_words = set(TOKEN_RE.findall(text.lower()))
    overlap = len(q_words & t_words) / len(q_words)
    phrase = 1.0 if re.search(r"\b" + re.escape(query.strip().lower()) + r"\b", text.lower()) else 0.0
    return min(1.0, 0.7 * overlap + 0.3 * phrase)


class RAGStore:
    def __init__(self) -> None:
        self.docs = documents()
        self.embeddings = [embed(doc["text"]) for doc in self.docs]
        self.backend = "memory"
        self.collection = None
        try:
            import chromadb
            from chromadb.config import Settings

            CHROMA_DIR.mkdir(parents=True, exist_ok=True)
            client = chromadb.PersistentClient(
                path=str(CHROMA_DIR), settings=Settings(anonymized_telemetry=False)
            )
            self.collection = client.get_or_create_collection(
                name="medichat_verified",
                metadata={"hnsw:space": "cosine"},
                embedding_function=None,
            )
            if self.collection.count() != len(self.docs):
                self._clear()
                self.collection.add(
                    ids=[d["id"] for d in self.docs],
                    embeddings=self.embeddings,
                    documents=[d["text"] for d in self.docs],
                    metadatas=[d["metadata"] for d in self.docs],
                )
            self.backend = "chromadb"
        except Exception:
            self.collection = None
            self.backend = "memory"

    def _clear(self) -> None:
        if hasattr(self.collection, "delete_all"):
            self.collection.delete_all()
        else:
            ids = self.collection.get(include=[])["ids"]
            if ids:
                self.collection.delete(ids=ids)

    def rebuild(self) -> int:
        """Refresh documents from SQLite and rebuild the vector index."""
        self.docs = documents()
        self.embeddings = [embed(doc["text"]) for doc in self.docs]
        if self.collection is not None:
            self._clear()
            if self.docs:
                self.collection.add(
                    ids=[d["id"] for d in self.docs],
                    embeddings=self.embeddings,
                    documents=[d["text"] for d in self.docs],
                    metadatas=[d["metadata"] for d in self.docs],
                )
        return len(self.docs)

    def retrieve(self, query: str, k: int = 5) -> list[dict]:
        if not self.docs:
            return []
        k = max(1, min(k, len(self.docs)))
        candidates = min(len(self.docs), max(k * 6, 25))
        qv = embed(query)
        hits = []
        if self.collection is not None:
            try:
                result = self.collection.query(
                    query_embeddings=[qv],
                    n_results=candidates,
                    include=["documents", "metadatas", "distances"],
                )
                ids = result["ids"][0]
                by_id = {d["id"]: d for d in self.docs}
                for idx, doc_id in enumerate(ids):
                    distance = result["distances"][0][idx]
                    hit = dict(by_id.get(doc_id, {"id": doc_id, "text": "", "metadata": {}}))
                    hit["score"] = 1.0 - float(distance)
                    hits.append(hit)
            except Exception:
                hits = []
        if not hits:
            hits = [
                {**doc, "score": _cosine(qv, self.embeddings[i])}
                for i, doc in enumerate(self.docs)
            ]
        for hit in hits:
            hit["score"] = round(
                0.5 * float(hit["score"]) + 0.5 * _lexical(query, hit["text"]), 4
            )
        hits.sort(key=lambda d: d["score"], reverse=True)
        return hits[:k]

    def status(self) -> dict:
        return {"backend": self.backend, "documents": len(self.docs)}
