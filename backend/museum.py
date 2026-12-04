"""Accès aux données du musée (source unique : data/museum.json).

Utilisé par l'API web (app.py), le serveur MCP (mcp_server.py) et l'agent vocal (agent.py).
"""

from __future__ import annotations

import json
import unicodedata
from pathlib import Path
from typing import Any

DATA_PATH = Path(__file__).resolve().parent.parent / "data" / "museum.json"

_cache: dict[str, Any] = {"mtime": None, "data": None}


def load() -> dict[str, Any]:
    """Charge le JSON (rechargé automatiquement si le fichier change)."""
    mtime = DATA_PATH.stat().st_mtime
    if _cache["mtime"] != mtime:
        with DATA_PATH.open(encoding="utf-8") as f:
            _cache["data"] = json.load(f)
        _cache["mtime"] = mtime
    return _cache["data"]


def _normalize(text: str) -> str:
    """Minuscules sans accents, pour une recherche tolérante."""
    text = unicodedata.normalize("NFD", text.lower())
    return "".join(c for c in text if unicodedata.category(c) != "Mn")


def museum_info() -> dict[str, Any]:
    return load()["museum"]


def list_rooms() -> list[dict[str, Any]]:
    data = load()
    rooms = sorted(data["rooms"], key=lambda r: r["order"])
    return [
        {
            **room,
            "artwork_count": sum(1 for a in data["artworks"] if a["room"] == room["id"]),
        }
        for room in rooms
    ]


def get_room(room_id: str) -> dict[str, Any] | None:
    data = load()
    room = next((r for r in data["rooms"] if r["id"] == room_id), None)
    if room is None:
        return None
    artworks = [summarize(a) for a in data["artworks"] if a["room"] == room_id]
    return {**room, "artworks": artworks}


def get_artwork(artwork_id: str) -> dict[str, Any] | None:
    return next((a for a in load()["artworks"] if a["id"] == artwork_id), None)


def summarize(artwork: dict[str, Any]) -> dict[str, Any]:
    """Version courte d'une œuvre (pour les listes)."""
    keys = ("id", "room", "title", "year", "authors", "summary", "fictional")
    return {k: artwork[k] for k in keys}


def search_artworks(
    query: str = "",
    room: str | None = None,
    year_min: int | None = None,
    year_max: int | None = None,
    fictional: bool | None = None,
    limit: int = 10,
) -> list[dict[str, Any]]:
    terms = _normalize(query).split()
    results = []
    for a in load()["artworks"]:
        if room and a["room"] != room:
            continue
        if year_min is not None and a["year"] < year_min:
            continue
        if year_max is not None and a["year"] > year_max:
            continue
        if fictional is not None and a["fictional"] != fictional:
            continue
        haystack = _normalize(
            " ".join([a["title"], a["authors"], a["summary"], a["details"], a["impact"], str(a["year"])])
        )
        if all(t in haystack for t in terms):
            results.append(summarize(a))
    results.sort(key=lambda a: a["year"])
    return results[:limit]


def room_ids() -> set[str]:
    return {r["id"] for r in load()["rooms"]}
