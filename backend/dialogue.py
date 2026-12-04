"""PNJ du musée et choix de leurs répliques (fonctions pures, testables).

- data/npcs.json : les visiteurs PNJ (nom, rôle, voix, vecteur de personnalité).
- data/dialogues.json : les répliques, indépendantes des PNJ, rangées par ce qui est présenté
  (une œuvre, sinon une salle, sinon global) avec un vecteur de traits.

Score d'une réplique pour un PNJ = cosinus(personnalité, traits) + un peu de hasard,
plus un bonus de niveau : réplique sur l'œuvre > sur la salle > globale.
"""

from __future__ import annotations

import json
import math
import random
from pathlib import Path
from typing import Any

import museum

DATA_DIR = Path(__file__).resolve().parent.parent / "data"
NPCS_PATH = DATA_DIR / "npcs.json"
DIALOGUES_PATH = DATA_DIR / "dialogues.json"

TRAITS = ("enthousiasme", "scepticisme", "humour", "technicite", "poesie")
# Bonus de niveau (> amplitude du cosinus + hasard) : un niveau plus précis gagne toujours.
TIER_BONUS = {"artwork": 2.0, "room": 1.0, "global": 0.0}
NOISE = 0.2

_cache: dict[Path, tuple[float, Any]] = {}


def _load(path: Path) -> Any:
    """JSON rechargé automatiquement si le fichier change."""
    mtime = path.stat().st_mtime
    cached = _cache.get(path)
    if cached is None or cached[0] != mtime:
        with path.open(encoding="utf-8") as f:
            cached = (mtime, json.load(f))
        _cache[path] = cached
    return cached[1]


def list_npcs() -> list[dict[str, Any]]:
    return _load(NPCS_PATH)["npcs"]


def get_npc(npc_id: str) -> dict[str, Any] | None:
    return next((n for n in list_npcs() if n["id"] == npc_id), None)


def all_lines() -> list[dict[str, Any]]:
    return _load(DIALOGUES_PATH)["lines"]


def get_line(line_id: str) -> dict[str, Any] | None:
    return next((l for l in all_lines() if l["id"] == line_id), None)


def _vector(d: dict[str, float]) -> list[float]:
    return [float(d.get(k, 0.0)) for k in TRAITS]


def affinity(personality: dict[str, float], traits: dict[str, float]) -> float:
    """Cosinus entre la personnalité et les traits d'une réplique (0..1 pour des valeurs positives)."""
    a, b = _vector(personality), _vector(traits)
    na, nb = math.sqrt(sum(x * x for x in a)), math.sqrt(sum(x * x for x in b))
    if not na or not nb:
        return 0.0
    return sum(x * y for x, y in zip(a, b)) / (na * nb)


def _tier(line: dict[str, Any], artwork_id: str | None, room_id: str | None) -> str | None:
    """Niveau de la réplique pour ce contexte, ou None si elle ne s'y applique pas."""
    if line.get("artwork"):
        return "artwork" if line["artwork"] == artwork_id else None
    if line.get("room"):
        return "room" if line["room"] == room_id else None
    return "global"


def _context_room(artwork_id: str | None, room_id: str | None) -> str | None:
    if room_id:
        return room_id
    artwork = museum.get_artwork(artwork_id) if artwork_id else None
    return artwork["room"] if artwork else None


def scored_lines(
    npc: dict[str, Any],
    artwork_id: str | None = None,
    *,
    room_id: str | None = None,
    kind: str = "comment",
    exclude: set[str] | frozenset[str] = frozenset(),
    rng: random.Random | None = None,
    noise: float = NOISE,
) -> list[tuple[float, dict[str, Any]]]:
    """Répliques applicables, triées par score décroissant."""
    rng = rng or random
    room_id = _context_room(artwork_id, room_id)
    scored = []
    for line in all_lines():
        if line.get("kind", "comment") != kind or line["id"] in exclude:
            continue
        tier = _tier(line, artwork_id, room_id)
        if tier is None:
            continue
        score = TIER_BONUS[tier] + affinity(npc["personality"], line["traits"]) + rng.uniform(0, noise)
        scored.append((score, line))
    scored.sort(key=lambda s: s[0], reverse=True)
    return scored


def top_lines(npc: dict[str, Any], artwork_id: str | None, k: int = 3, **kwargs) -> list[dict[str, Any]]:
    """Les k répliques qui ressemblent le plus au PNJ pour ce qu'il regarde."""
    return [line for _, line in scored_lines(npc, artwork_id, **kwargs)[:k]]


def pick_line(npc: dict[str, Any], artwork_id: str | None, **kwargs) -> dict[str, Any] | None:
    """La réplique que ce PNJ dit en regardant cette œuvre (ou la salle, ou rien de précis)."""
    best = top_lines(npc, artwork_id, 1, **kwargs)
    return best[0] if best else None


# Alternance des locuteurs A, B, A, B… et nature de chaque tour : A commente, B réagit,
# A ajoute une remarque, B donne son avis, A réagit, B conclut.
CHAT_KINDS = ("comment", "reply", "comment", "comment", "reply", "comment")


def chat(
    npc_a: dict[str, Any],
    npc_b: dict[str, Any],
    artwork_id: str | None,
    turns: int = 4,
    *,
    room_id: str | None = None,
    rng: random.Random | None = None,
) -> list[dict[str, Any]]:
    """Échange entre deux PNJ devant une œuvre : [{npc, id, text}], sans réplique répétée."""
    turns = max(2, min(6, turns))
    used: set[str] = set()
    out = []
    for i in range(turns):
        speaker = npc_a if i % 2 == 0 else npc_b
        line = pick_line(speaker, artwork_id, room_id=room_id, kind=CHAT_KINDS[i], exclude=used, rng=rng)
        if line is None:
            continue
        used.add(line["id"])
        out.append({"npc": speaker["id"], "id": line["id"], "text": line["text"]})
    return out


def public_npc(npc: dict[str, Any]) -> dict[str, Any]:
    """PNJ tel qu'exposé par l'API (sans l'identifiant de voix)."""
    return {k: v for k, v in npc.items() if k != "voice"}
