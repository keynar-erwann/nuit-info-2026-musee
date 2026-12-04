"""Serveur web du musée : API JSON, tokens LiveKit, serveur MCP et front compilé.

Lancement : uvicorn app:app --reload --port 8000   (depuis backend/)
"""

from __future__ import annotations

import asyncio
import contextlib
import datetime
import os
import re
import uuid
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Query, Request
from pydantic import BaseModel, Field
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from livekit import api as lk_api

import actions
import dialogue
import museum
import tts_cache
from mcp_server import mcp

ROOT = Path(__file__).resolve().parent.parent
load_dotenv(ROOT / ".env")

mcp_app = mcp.http_app(path="/")



@contextlib.asynccontextmanager
async def lifespan(app_: FastAPI):
    # Préchauffage du cache des voix d'ambiance en tâche de fond (désactivé par défaut : TTS_PREWARM=1 pour l'activer ; sinon cache à la demande).
    prewarm = None
    if os.getenv("TTS_PREWARM", "0") == "1" and os.getenv("LIVEKIT_API_KEY"):
        prewarm = asyncio.create_task(tts_cache.prewarm())
    async with mcp_app.lifespan(app_):
        yield
    if prewarm:
        prewarm.cancel()
        with contextlib.suppress(BaseException):
            await prewarm
    await tts_cache.aclose()


app = FastAPI(title="Musée des réussites de l'Humanité", lifespan=lifespan)


@app.get("/api/museum")
def get_museum():
    """Toutes les données du musée (utilisées par le front 3D et la vue accessible)."""
    return museum.load()


@app.get("/api/artworks/{artwork_id}")
def get_artwork(artwork_id: str):
    artwork = museum.get_artwork(artwork_id)
    if artwork is None:
        raise HTTPException(404, "Œuvre introuvable")
    return artwork


def _check_artwork(artwork: str | None) -> str | None:
    if artwork and museum.get_artwork(artwork) is None:
        raise HTTPException(404, "Œuvre introuvable")
    return artwork or None


def _check_room(room: str | None) -> str | None:
    if room and room not in museum.room_ids():
        raise HTTPException(404, "Salle introuvable")
    return room or None


def _check_npc(npc_id: str) -> dict:
    npc = dialogue.get_npc(npc_id)
    if npc is None:
        raise HTTPException(404, "PNJ introuvable")
    return npc


@app.get("/api/npcs")
def get_npcs():
    """Les visiteurs PNJ du musée (nom, rôle, couleur, personnalité, salles préférées)."""
    return {"npcs": [dialogue.public_npc(n) for n in dialogue.list_npcs()]}


@app.get("/api/npcs/chat")
def get_npc_chat(
    npcs: str = Query(..., max_length=100, description="Deux identifiants de PNJ séparés par une virgule"),
    artwork: str | None = Query(None, max_length=64),
    room: str | None = Query(None, max_length=32),
    turns: int = 4,
):
    """Petite conversation entre deux PNJ devant une œuvre (répliques stockées, pas d'IA)."""
    ids = [i.strip() for i in npcs.split(",") if i.strip()]
    if len(ids) != 2 or ids[0] == ids[1]:
        raise HTTPException(422, "Il faut deux PNJ différents : npcs=<idA>,<idB>")
    npc_a, npc_b = (_check_npc(i) for i in ids)
    lines = dialogue.chat(npc_a, npc_b, _check_artwork(artwork), turns, room_id=_check_room(room))
    return {"lines": lines}


@app.get("/api/npcs/{npc_id}/line")
def get_npc_line(
    npc_id: str,
    artwork: str | None = Query(None, max_length=64),
    room: str | None = Query(None, max_length=32),
):
    """Réplique d'un PNJ devant une œuvre (sinon sur la salle, sinon générale), selon sa personnalité."""
    npc = _check_npc(npc_id)
    line = dialogue.pick_line(npc, _check_artwork(artwork), room_id=_check_room(room))
    if line is None:
        raise HTTPException(404, "Aucune réplique disponible")
    return {"id": line["id"], "text": line["text"]}


_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")


@app.get("/api/tts/{npc_id}/{line_id}")
async def get_npc_tts(npc_id: str, line_id: str):
    """Réplique d'ambiance dite à voix haute par un PNJ (MP3, voix du PNJ, texte de data/dialogues.json).
    Synthétisée au premier appel, puis servie depuis le cache disque."""
    if not _ID_RE.match(npc_id) or not _ID_RE.match(line_id):
        raise HTTPException(422, "Identifiant invalide")
    npc = _check_npc(npc_id)
    line = dialogue.get_line(line_id)
    if line is None:
        raise HTTPException(404, "Réplique introuvable")
    if not os.getenv("LIVEKIT_API_KEY"):
        raise HTTPException(503, "Synthèse vocale non configurée (.env)")
    try:
        if not tts_cache.cache_path(npc, line).exists():
            actions.take_tts_synthesis(len(line["text"]))  # seule une nouvelle synthèse coûte ; le cache est gratuit
        path = await tts_cache.get_audio(npc, line)
    except actions.ActionError as err:
        raise HTTPException(429, str(err)) from err
    except Exception as err:
        raise HTTPException(503, f"Synthèse vocale indisponible ({type(err).__name__})") from err
    return FileResponse(path, media_type="audio/mpeg", headers={"Cache-Control": "public, max-age=3600"})


@app.post("/api/token")
def create_token(request: Request):
    """Crée un accès LiveKit : une salle privée par visiteur, où l'agent qui fait parler les PNJ
    vient le rejoindre. Plafonné (par visiteur et par jour) pour borner le coût des voix."""
    try:
        actions.take_voice_session(request.client.host if request.client else "inconnu")
    except actions.ActionError as err:
        raise HTTPException(429, str(err)) from err
    url = os.getenv("LIVEKIT_URL")
    key = os.getenv("LIVEKIT_API_KEY")
    secret = os.getenv("LIVEKIT_API_SECRET")
    if not (url and key and secret):
        raise HTTPException(503, "LiveKit n'est pas configuré (.env)")

    visitor = f"visiteur-{uuid.uuid4().hex[:8]}"
    room = f"musee-{uuid.uuid4().hex[:12]}"
    token = (
        lk_api.AccessToken(key, secret)
        .with_identity(visitor)
        .with_name("Visiteur")
        .with_grants(lk_api.VideoGrants(room_join=True, room=room, can_update_own_metadata=True))
        .with_ttl(datetime.timedelta(minutes=10))  # le jeton ne sert qu'à entrer, tout de suite
        .to_jwt()
    )
    return {"url": url, "token": token, "room": room, "identity": visitor}


@app.get("/api/quotas")
def get_quotas():
    """Budget voix du jour : dépense estimée, plafond, conversations ouvertes."""
    return actions.quotas()


class UsageReport(BaseModel):
    room: str = Field(pattern=r"^musee-[a-f0-9]{12}$")
    usd: float = Field(ge=0, le=50)


@app.post("/api/usage")
def report_usage(report: UsageReport, request: Request):
    """Appelé par l'agent vocal : dépense cumulée d'une conversation (STT, LLM, TTS, session).
    Réservé au porteur de la clé MCP_API_KEY. Renvoie l'état du budget : l'agent s'arrête s'il est épuisé."""
    auth = request.headers.get("authorization", "")
    if not actions.api_key_valid(auth[7:].strip() if auth.lower().startswith("bearer ") else None):
        raise HTTPException(401, "Clé invalide")
    actions.record_spend(f"salle:{report.room}", report.usd)
    return actions.budget()


# --- Visite en direct et livre d'or (partagés avec le serveur MCP, voir actions.py) -----------

@app.post("/api/visit")
def create_visit():
    """Ouvre une visite : le code renvoyé est affiché au visiteur, qui peut le donner à une IA
    pour qu'elle agisse dans SON musée (téléportation, signature du livre d'or)."""
    try:
        actions.rate_limit("visit:create", 30, 60)
        return {"code": actions.create_visit()}
    except actions.ActionError as err:
        raise HTTPException(429, str(err)) from err


@app.get("/api/visit/{code}/events")
def poll_visit(code: str, artwork: str | None = Query(None, max_length=64)):
    """Interrogé par le navigateur du visiteur : demandes en attente venant d'une IA."""
    events = actions.poll_visit(code, artwork if artwork and museum.get_artwork(artwork) else None)
    if events is None:
        raise HTTPException(404, "Visite inconnue ou expirée")
    return {"events": events}


class VisitAnswer(BaseModel):
    accepted: bool


@app.post("/api/visit/{code}/events/{event_id}")
def answer_visit_event(code: str, event_id: str, answer: VisitAnswer):
    """Réponse du visiteur (accepter / refuser) à une demande de l'IA."""
    if not actions.answer_visit_event(code, event_id, answer.accepted):
        raise HTTPException(404, "Demande inconnue ou expirée")
    return {"ok": True}


@app.get("/api/guestbook")
def get_guestbook(limit: int = Query(50, ge=1, le=200)):
    return {"entries": actions.list_guestbook(limit)}


class GuestbookEntry(BaseModel):
    name: str = Field(min_length=1, max_length=40)
    message: str = Field(min_length=1, max_length=280)
    artwork: str | None = Field(None, max_length=64)
    code: str = Field(min_length=4, max_length=12)


@app.post("/api/guestbook")
def post_guestbook(entry: GuestbookEntry):
    """Signature depuis le site : même stockage et mêmes règles que le tool MCP signer_livre_or."""
    if not actions.visit_exists(entry.code):
        raise HTTPException(403, "Visite inconnue ou expirée : rechargez le musée.")
    try:
        actions.rate_limit(f"sign:{actions.normalize_code(entry.code)}", 3, 60)
        return actions.sign_guestbook(entry.name, entry.message, _check_artwork(entry.artwork), via="site")
    except actions.ActionError as err:
        raise HTTPException(422, str(err)) from err


# Serveur MCP (streamable HTTP) : http://<hôte>/mcp/
app.mount("/mcp", mcp_app)

# Front compilé (npm run build) servi par le même serveur en production.
DIST = ROOT / "frontend" / "dist"
if DIST.exists():
    app.mount("/", StaticFiles(directory=DIST, html=True), name="front")
