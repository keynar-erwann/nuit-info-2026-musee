"""Actions du musée partagées par le site (API) et le serveur MCP : livre d'or, visites en
direct (téléportation du visiteur 3D), confirmations en deux temps, limites de débit.

Sécurité (défi Cyberg) :
- toute écriture exige une preuve : la clé `MCP_API_KEY` (en-tête `Authorization: Bearer …`)
  ou un **code de visite** affiché dans le navigateur du visiteur (capacité temporaire) ;
- les textes reçus sont validés et nettoyés (longueur, caractères de contrôle, HTML neutralisé
  à l'affichage) et restent des DONNÉES : jamais réinjectés comme consignes ;
- les actions sensibles (suppression) passent par un code de confirmation à usage unique ;
- la téléportation n'a lieu que si le visiteur l'accepte dans son navigateur.
"""

from __future__ import annotations

import asyncio
import hmac
import json
import os
import re
import secrets
import threading
import time
from pathlib import Path
from typing import Any

GUESTBOOK_PATH = Path(__file__).resolve().parent.parent / "data" / "guestbook.json"
MAX_ENTRIES = 200
VISIT_TTL = 60 * 60 * 3  # un code de visite vit 3 h sans activité
CONFIRM_TTL = 120  # secondes pour confirmer une action sensible
TELEPORT_TIMEOUT = 25  # secondes laissées au visiteur pour accepter

_lock = threading.Lock()


class ActionError(Exception):
    """Refus expliqué à l'appelant (IA ou site) : le message est sûr à afficher."""


# --- Authentification ------------------------------------------------------------------------

def api_key_valid(candidate: str | None) -> bool:
    expected = os.getenv("MCP_API_KEY", "")
    return bool(expected) and bool(candidate) and hmac.compare_digest(candidate.encode(), expected.encode())


# --- Limite de débit ------------------------------------------------------------------------

_hits: dict[str, list[float]] = {}


def rate_limit(bucket: str, limit: int, per_seconds: float) -> None:
    now = time.time()
    with _lock:
        hits = [t for t in _hits.get(bucket, []) if now - t < per_seconds]
        if len(hits) >= limit:
            raise ActionError("Trop de demandes : réessayez dans un instant.")
        hits.append(now)
        _hits[bucket] = hits


# --- Nettoyage des textes ------------------------------------------------------------------

_CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f​-‏‪-‮⁦-⁩]")


def clean_text(value: str, *, max_length: int, field: str) -> str:
    text = _CONTROL.sub("", str(value)).strip()
    text = re.sub(r"\s+", " ", text)
    if not text:
        raise ActionError(f"Le champ « {field} » est vide.")
    if len(text) > max_length:
        raise ActionError(f"Le champ « {field} » dépasse {max_length} caractères.")
    return text


# --- Livre d'or ----------------------------------------------------------------------------

def _load_guestbook() -> list[dict[str, Any]]:
    try:
        with GUESTBOOK_PATH.open(encoding="utf-8") as f:
            entries = json.load(f).get("entries", [])
        return entries if isinstance(entries, list) else []
    except (FileNotFoundError, json.JSONDecodeError):
        return []


def _save_guestbook(entries: list[dict[str, Any]]) -> None:
    tmp = GUESTBOOK_PATH.with_suffix(".tmp")
    with tmp.open("w", encoding="utf-8") as f:
        json.dump({"entries": entries}, f, ensure_ascii=False, indent=2)
    tmp.replace(GUESTBOOK_PATH)


def list_guestbook(limit: int = 50) -> list[dict[str, Any]]:
    with _lock:
        entries = _load_guestbook()
    return list(reversed(entries))[: max(1, min(limit, MAX_ENTRIES))]


def sign_guestbook(name: str, message: str, artwork_id: str | None, *, via: str) -> dict[str, Any]:
    """Ajoute un message. `artwork_id` doit déjà être validé par l'appelant ; `via` = 'site' | 'ia'."""
    entry = {
        "id": secrets.token_hex(4),
        "name": clean_text(name, max_length=40, field="nom"),
        "message": clean_text(message, max_length=280, field="message"),
        "artwork": artwork_id,
        "via": via,
        "date": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }
    with _lock:
        entries = _load_guestbook()
        entries.append(entry)
        _save_guestbook(entries[-MAX_ENTRIES:])
    return entry


def delete_guestbook_entry(entry_id: str) -> dict[str, Any]:
    with _lock:
        entries = _load_guestbook()
        found = next((e for e in entries if e.get("id") == entry_id), None)
        if found is None:
            raise ActionError("Message introuvable dans le livre d'or.")
        _save_guestbook([e for e in entries if e.get("id") != entry_id])
    return found


def find_guestbook_entry(entry_id: str) -> dict[str, Any] | None:
    with _lock:
        return next((e for e in _load_guestbook() if e.get("id") == entry_id), None)


# --- Confirmation en deux temps ----------------------------------------------------------

_confirmations: dict[str, tuple[str, float]] = {}  # code -> (action, expiration)


def request_confirmation(action: str) -> str:
    code = f"{secrets.randbelow(10**6):06d}"
    with _lock:
        now = time.time()
        for k in [k for k, (_, exp) in _confirmations.items() if exp < now]:
            del _confirmations[k]
        _confirmations[code] = (action, now + CONFIRM_TTL)
    return code


def consume_confirmation(code: str, action: str) -> bool:
    with _lock:
        entry = _confirmations.get(code)
        if not entry or entry[0] != action or entry[1] < time.time():
            return False
        del _confirmations[code]
        return True


# --- Visites en direct (navigateur 3D ↔ IA) -----------------------------------------------

_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"  # sans caractères ambigus (0/O, 1/I/L)
_visits: dict[str, dict[str, Any]] = {}


def normalize_code(code: str) -> str:
    return re.sub(r"[^A-Z0-9]", "", str(code).upper())[:12]


def create_visit() -> str:
    with _lock:
        now = time.time()
        for k in [k for k, v in _visits.items() if now - v["seen"] > VISIT_TTL]:
            del _visits[k]
        if len(_visits) > 500:
            raise ActionError("Trop de visites en cours.")
        code = "".join(secrets.choice(_ALPHABET) for _ in range(6))
        _visits[code] = {"seen": now, "events": [], "pending": {}, "artwork": None}
    return code


def visit_exists(code: str) -> bool:
    with _lock:
        visit = _visits.get(normalize_code(code))
        return bool(visit) and time.time() - visit["seen"] < VISIT_TTL


def visit_is_live(code: str, within: float = 15) -> bool:
    """Le navigateur du visiteur a-t-il interrogé le serveur récemment ?"""
    with _lock:
        visit = _visits.get(normalize_code(code))
        return bool(visit) and time.time() - visit["seen"] < within


def poll_visit(code: str, artwork_id: str | None = None) -> list[dict[str, Any]] | None:
    """Appelé par le navigateur : renvoie puis vide les événements en attente."""
    with _lock:
        visit = _visits.get(normalize_code(code))
        if visit is None:
            return None
        visit["seen"] = time.time()
        visit["artwork"] = artwork_id
        events, visit["events"] = visit["events"], []
        return events


def visit_artwork(code: str) -> str | None:
    with _lock:
        visit = _visits.get(normalize_code(code))
        return visit["artwork"] if visit else None


async def request_teleport(code: str, artwork_id: str, artwork_title: str) -> str:
    """Propose au visiteur d'être emmené devant une œuvre ; attend sa réponse.
    Renvoie 'accepte', 'refuse' ou 'sans_reponse'."""
    code = normalize_code(code)
    event_id = secrets.token_hex(4)
    future: asyncio.Future[bool] = asyncio.get_running_loop().create_future()
    with _lock:
        visit = _visits.get(code)
        if visit is None:
            raise ActionError("Code de visite inconnu ou expiré.")
        visit["events"].append({"id": event_id, "type": "teleport", "artwork": artwork_id, "title": artwork_title})
        visit["pending"][event_id] = future
    try:
        accepted = await asyncio.wait_for(future, TELEPORT_TIMEOUT)
        return "accepte" if accepted else "refuse"
    except asyncio.TimeoutError:
        return "sans_reponse"
    finally:
        with _lock:
            if code in _visits:
                _visits[code]["pending"].pop(event_id, None)


def answer_visit_event(code: str, event_id: str, accepted: bool) -> bool:
    with _lock:
        visit = _visits.get(normalize_code(code))
        future = visit["pending"].get(event_id) if visit else None
    if future is None or future.done():
        return False
    future.get_loop().call_soon_threadsafe(lambda: future.done() or future.set_result(bool(accepted)))
    return True
