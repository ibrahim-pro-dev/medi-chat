"""SQLite data layer for MediChat (prototype).

The schema is intentionally close to MySQL so the same queries can be ported
to MySQL later (change AUTOINCREMENT to AUTO_INCREMENT and use a MySQL driver).
"""

from __future__ import annotations

import json
import os
import sqlite3
from datetime import datetime, timezone
from difflib import SequenceMatcher
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DATA_DIR = Path(os.getenv("MEDICHAT_DATA_DIR", ROOT / "data"))
DB_PATH = Path(os.getenv("MEDICHAT_DB_PATH", DATA_DIR / "medichat.sqlite3"))
# Source dataset is bundled with the project so a fresh clone works offline.
# Override with MEDICHAT_SOURCE_JSON=/path/to/tablets_and_drugs.json if needed.
_SOURCE_DEFAULT = ROOT / "data" / "tablets_and_drugs.json"
SOURCE_JSON = Path(os.getenv("MEDICHAT_SOURCE_JSON", _SOURCE_DEFAULT))


def connect() -> sqlite3.Connection:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def init_db() -> None:
    with connect() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS medicines (
                id          INTEGER PRIMARY KEY AUTOINCREMENT,
                name        TEXT NOT NULL,
                generic     TEXT,
                category    TEXT,
                main_use    TEXT,
                age_range   TEXT,
                brands      TEXT,
                source      TEXT,
                kind        TEXT,
                UNIQUE(name, kind, source)
            );
            CREATE INDEX IF NOT EXISTS idx_medicines_name
                ON medicines(name COLLATE NOCASE);
            CREATE INDEX IF NOT EXISTS idx_medicines_generic
                ON medicines(generic COLLATE NOCASE);

            CREATE TABLE IF NOT EXISTS bills (
                id          INTEGER PRIMARY KEY AUTOINCREMENT,
                worker_name TEXT,
                created_at  TEXT NOT NULL,
                total       REAL NOT NULL,
                item_count  INTEGER NOT NULL,
                confirmed   INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS bill_items (
                id          INTEGER PRIMARY KEY AUTOINCREMENT,
                bill_id     INTEGER NOT NULL,
                medicine_id INTEGER,
                name        TEXT NOT NULL,
                quantity    INTEGER NOT NULL,
                unit_price  REAL NOT NULL,
                line_total  REAL NOT NULL,
                FOREIGN KEY (bill_id) REFERENCES bills(id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS idx_bill_items_bill ON bill_items(bill_id);
            """
        )


def _iter_records(payload: dict):
    """Flatten the source JSON into searchable medicine records."""
    seen = set()

    def add(**rec):
        key = (rec.get("name", ""), rec.get("kind", ""), rec.get("source", ""))
        if key in seen or not key[0]:
            return
        seen.add(key)
        yield rec

    for item in payload.get("basic_drugs", []):
        generic = item.get("generic", "").strip()
        yield from add(
            name=generic,
            generic=generic,
            category=item.get("category", ""),
            main_use=item.get("main_use", ""),
            age_range="",
            brands="",
            source="50 basic drugs and uses",
            kind="generic",
        )

    for item in payload.get("tablets", []):
        yield from add(
            name=item.get("tablet", "").strip(),
            generic=item.get("generic", "").strip(),
            category="Branded tablet",
            main_use=item.get("main_use", "").strip(),
            age_range=item.get("age_range", "").strip(),
            brands="",
            source="Tablets.pdf",
            kind="brand",
        )

    images = payload.get("image_tablets", {})
    for group, label in (
        ("head_problem_tablets", "Head-related medicines"),
        ("stomach_problem_tablets", "Stomach-related medicines"),
    ):
        for item in images.get(group, []):
            yield from add(
                name=item.get("tablet", "").strip(),
                generic=item.get("tablet", "").strip(),
                category=label,
                main_use=item.get("use", "").strip(),
                age_range=item.get("age_limit", "").strip(),
                brands=item.get("brands", "").strip(),
                source="reference images (OCR - verify)",
                kind="reference",
            )


def import_medicines(force: bool = False) -> int:
    if not SOURCE_JSON.exists():
        raise FileNotFoundError(f"Source JSON not found: {SOURCE_JSON}")
    payload = json.loads(SOURCE_JSON.read_text(encoding="utf-8"))
    records = list(_iter_records(payload))
    with connect() as conn:
        if not force and conn.execute("SELECT COUNT(*) FROM medicines").fetchone()[0]:
            return conn.execute("SELECT COUNT(*) FROM medicines").fetchone()[0]
        if force:
            conn.execute("DELETE FROM medicines")
        conn.executemany(
            """
            INSERT OR IGNORE INTO medicines
                (name, generic, category, main_use, age_range, brands, source, kind)
            VALUES (:name, :generic, :category, :main_use, :age_range,
                    :brands, :source, :kind)
            """,
            records,
        )
        return conn.execute("SELECT COUNT(*) FROM medicines").fetchone()[0]


def _row_to_dict(row: sqlite3.Row) -> dict:
    return {key: row[key] for key in row.keys()}


def search_medicines(query: str, limit: int = 8) -> list[dict]:
    query = (query or "").strip().lower()
    if not query:
        return []
    with connect() as conn:
        rows = [ _row_to_dict(r) for r in conn.execute(
            "SELECT * FROM medicines WHERE lower(name) LIKE ? OR lower(generic) LIKE ? "
            "OR lower(brands) LIKE ? LIMIT 100",
            (f"{query}%", f"{query}%", f"%{query}%"),
        )]
        if len(rows) < limit:
            extra = conn.execute(
                "SELECT * FROM medicines WHERE lower(main_use) LIKE ? LIMIT 100",
                (f"%{query}%",),
            ).fetchall()
            ids = {r["id"] for r in rows}
            rows.extend(_row_to_dict(r) for r in extra if r["id"] not in ids)

    def score(rec: dict) -> float:
        name = (rec["name"] or "").lower()
        generic = (rec["generic"] or "").lower()
        brands = (rec["brands"] or "").lower()
        use = (rec["main_use"] or "").lower()
        s = 0.0
        if name == query:
            s += 100
        elif name.startswith(query):
            s += 60
        elif query in name:
            s += 35
        if generic.startswith(query):
            s += 25
        elif query in generic:
            s += 15
        if query in brands:
            s += 12
        if query in use:
            s += 5
        s += SequenceMatcher(None, query, name).ratio() * 20
        if rec["kind"] == "brand":
            s += 2
        return s

    rows.sort(key=score, reverse=True)
    return rows[:limit]


def get_medicine(medicine_id: int) -> dict | None:
    with connect() as conn:
        row = conn.execute(
            "SELECT * FROM medicines WHERE id = ?", (medicine_id,)
        ).fetchone()
    return _row_to_dict(row) if row else None


def all_medicines(limit: int = 500) -> list[dict]:
    with connect() as conn:
        rows = conn.execute(
            "SELECT * FROM medicines ORDER BY name COLLATE NOCASE LIMIT ?", (limit,)
        ).fetchall()
    return [_row_to_dict(r) for r in rows]


def documents() -> list[dict]:
    """Verified source documents used for RAG retrieval."""
    with connect() as conn:
        rows = conn.execute("SELECT * FROM medicines").fetchall()
    docs = []
    for row in rows:
        r = _row_to_dict(row)
        text = (
            f"Medicine: {r['name']}. Generic: {r['generic']}. "
            f"Category: {r['category']}. Purpose: {r['main_use']}. "
            f"Age information: {r['age_range'] or 'not specified in source'}. "
            f"Brand names: {r['brands'] or 'not listed'}. Source: {r['source']}."
        )
        docs.append(
            {
                "id": f"med-{r['id']}",
                "text": text,
                "metadata": {
                    "medicine_id": r["id"],
                    "name": r["name"],
                    "generic": r["generic"] or "",
                    "kind": r["kind"] or "",
                    "source": r["source"] or "",
                },
            }
        )
    try:
        payload = json.loads(SOURCE_JSON.read_text(encoding="utf-8"))
        for idx, note in enumerate(payload.get("safety_notes", [])):
            docs.append(
                {
                    "id": f"safety-{idx}",
                    "text": f"Safety note: {note}",
                    "metadata": {
                        "medicine_id": 0,
                        "name": "General safety",
                        "generic": "",
                        "kind": "safety",
                        "source": "verified safety notes",
                    },
                }
            )
    except (OSError, ValueError):
        pass
    return docs


def create_bill(payload: dict) -> dict:
    worker = (payload.get("worker_name") or "").strip()[:100]
    confirmed = bool(payload.get("confirmed"))
    if not confirmed:
        raise ValueError("Worker confirmation is required before billing.")
    if not worker:
        raise ValueError("Worker name is required.")
    items = payload.get("items") or []
    if not items:
        raise ValueError("Bill must contain at least one medicine.")

    cleaned = []
    for item in items:
        name = str(item.get("name") or "").strip()[:200]
        try:
            qty = int(item.get("quantity"))
            price = float(item.get("unit_price"))
        except (TypeError, ValueError):
            raise ValueError("Each item needs a numeric quantity and unit price.")
        if not name or qty <= 0 or qty > 9999 or price < 0:
            raise ValueError("Invalid item quantity or price.")
        try:
            med_id = int(item.get("medicine_id") or 0) or None
        except (TypeError, ValueError):
            med_id = None
        cleaned.append(
            {
                "name": name,
                "quantity": qty,
                "unit_price": round(price, 2),
                "line_total": round(qty * price, 2),
                "medicine_id": med_id,
            }
        )

    total = round(sum(i["line_total"] for i in cleaned), 2)
    created_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
    with connect() as conn:
        cur = conn.execute(
            "INSERT INTO bills (worker_name, created_at, total, item_count, confirmed) "
            "VALUES (?, ?, ?, ?, 1)",
            (worker, created_at, total, len(cleaned)),
        )
        bill_id = cur.lastrowid
        conn.executemany(
            """
            INSERT INTO bill_items
                (bill_id, medicine_id, name, quantity, unit_price, line_total)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            [
                (
                    bill_id,
                    i["medicine_id"],
                    i["name"],
                    i["quantity"],
                    i["unit_price"],
                    i["line_total"],
                )
                for i in cleaned
            ],
        )
    return get_bill(bill_id)


def get_bill(bill_id: int) -> dict | None:
    with connect() as conn:
        bill = conn.execute("SELECT * FROM bills WHERE id = ?", (bill_id,)).fetchone()
        if not bill:
            return None
        items = conn.execute(
            "SELECT * FROM bill_items WHERE bill_id = ? ORDER BY id", (bill_id,)
        ).fetchall()
    result = _row_to_dict(bill)
    result["items"] = [_row_to_dict(i) for i in items]
    return result


def list_bills(limit: int = 20) -> list[dict]:
    with connect() as conn:
        rows = conn.execute(
            "SELECT id, worker_name, created_at, total, item_count "
            "FROM bills ORDER BY id DESC LIMIT ?",
            (limit,),
        ).fetchall()
    return [_row_to_dict(r) for r in rows]
