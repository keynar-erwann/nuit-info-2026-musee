"""Test de bout en bout des PNJ en mode texte (sans navigateur ni micro).

Simule un visiteur qui parle à deux PNJ successivement devant une œuvre : pour chacun, la
réplique d'ouverture (choisie par l'API) doit être dite UNE fois, puis le PNJ répond à une
question écrite, avec sa personnalité. Vérifie aussi que l'agent se tait hors conversation.
Prérequis : `uvicorn app:app` et `python agent.py start` lancés.

    python test_agent_text.py [id_oeuvre] ["question"] [pnj1,pnj2]
"""

import asyncio
import json
import sys
import time
import urllib.request

from livekit import rtc

ARTWORK = sys.argv[1] if len(sys.argv) > 1 else "jwst"
QUESTION = sys.argv[2] if len(sys.argv) > 2 else "Qu'est-ce que vous en pensez, franchement ?"
NPCS = (sys.argv[3] if len(sys.argv) > 3 else "gerard,kevin").split(",")
API = "http://127.0.0.1:8000"


def get(path: str, method: str = "GET") -> dict:
    return json.load(urllib.request.urlopen(urllib.request.Request(API + path, method=method)))


async def publish_talk(room: rtc.Room, state: dict[str, str]) -> None:
    """Comme frontend/src/npc/voice.js : message `npc.talk` (rapide) + attributs (fiables)."""
    await room.local_participant.send_text(json.dumps(state), topic="npc.talk")
    await room.local_participant.set_attributes(state)


async def main() -> None:
    creds = get("/api/token", "POST")
    room = rtc.Room()
    said: list[tuple[float, str]] = []
    t0 = time.perf_counter()

    async def read_stream(reader: rtc.TextStreamReader, identity: str) -> None:
        first = None  # instant du premier morceau de texte (≈ début de la voix, transcription synchronisée)
        text = ""
        async for chunk in reader:
            if first is None:
                first = time.perf_counter() - t0
            text += chunk
        text = text.strip()
        if text:  # pas de micro dans ce test : toutes les transcriptions sont la voix du PNJ
            said.append((first, text))
            print(f"  [{first:5.1f}s] PNJ : {text}", flush=True)

    room.register_text_stream_handler(
        "lk.transcription", lambda reader, identity: asyncio.ensure_future(read_stream(reader, identity))
    )
    agent_joined = asyncio.Event()
    room.on("participant_connected", lambda p: agent_joined.set())

    await room.connect(creds["url"], creds["token"])
    print(f"Connecté à {creds['room']}")
    if room.remote_participants:
        agent_joined.set()
    await asyncio.wait_for(agent_joined.wait(), 60)
    await asyncio.sleep(2)

    print("--- hors conversation : un message écrit doit être ignoré ---")
    await room.local_participant.send_text("Il y a quelqu'un ?", topic="lk.chat")
    await asyncio.sleep(6)
    ok_silent = not said
    print("  silence :", "OK" if ok_silent else "ÉCHEC")

    results = []
    for talk, npc_id in enumerate(NPCS, 1):
        opening = get(f"/api/npcs/{npc_id}/line?artwork={ARTWORK}")
        print(f"--- {npc_id} devant {ARTWORK}, ouverture {opening['id']} : « {opening['text']} » ---")
        start = len(said)
        sent = time.perf_counter()
        await publish_talk(
            room, {"npc_id": npc_id, "artwork_id": ARTWORK, "npc_line": opening["id"], "npc_talk": str(talk)}
        )
        await asyncio.sleep(9)
        openings = [t for _, t in said[start:] if t == opening["text"]]
        first = said[start][0] - (sent - t0) if len(said) > start else None
        print(f"  [Visiteur] {QUESTION}")
        before = len(said)
        asked = time.perf_counter()
        await room.local_participant.send_text(QUESTION, topic="lk.chat")
        await asyncio.sleep(16)
        answers = said[before:]
        delay = answers[0][0] - (asked - t0) if answers else None
        results.append((npc_id, len(openings), first, delay, bool(answers)))

    print("--- fin de conversation : l'agent doit se taire ---")
    await publish_talk(room, {"npc_id": "", "npc_line": "", "artwork_id": "", "npc_talk": str(len(NPCS) + 1)})
    await asyncio.sleep(1)
    before = len(said)
    await room.local_participant.send_text("Et vous en pensez quoi ?", topic="lk.chat")
    await asyncio.sleep(6)
    ok_end = len(said) == before

    print("\nRÉSULTAT")
    print("  silence avant conversation :", "OK" if ok_silent else "ÉCHEC")
    for npc_id, n_open, first, delay, answered in results:
        print(
            f"  {npc_id} : ouverture dite {n_open} fois (début {first and round(first, 1)} s après l'abord), "
            f"réponse {'OK' if answered else 'ABSENTE'} (début {delay and round(delay, 1)} s après la question)"
        )
    print("  silence après conversation :", "OK" if ok_end else "ÉCHEC")
    await room.disconnect()


asyncio.run(main())
