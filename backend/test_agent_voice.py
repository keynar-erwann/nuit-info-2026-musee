"""Test de bout en bout d'un PNJ à la voix (sans navigateur ni micro).

1. Hors conversation : une question parlée ne doit RIEN déclencher (l'agent se tait).
2. Le visiteur aborde un PNJ (attributs npc_id / artwork_id / npc_line) : réplique d'ouverture.
3. 8 s de bruit de fond (souffle + brouhaha) : le PNJ ne doit rien transcrire ni répondre.
4. Question parlée (voix de synthèse OpenAI) : on vérifie la transcription et la réponse.

Prérequis : `uvicorn app:app` et `python agent.py start` lancés, OPENAI_API_KEY dans .env.

    python test_agent_voice.py [id_oeuvre] [id_pnj] ["question parlée"]
"""

import asyncio
import json
import os
import sys
import urllib.request
from pathlib import Path

import numpy as np
from dotenv import load_dotenv
from livekit import rtc

load_dotenv(Path(__file__).resolve().parent.parent / ".env")

ARTWORK = sys.argv[1] if len(sys.argv) > 1 else "jwst"
NPC = sys.argv[2] if len(sys.argv) > 2 else "lea"
QUESTION = sys.argv[3] if len(sys.argv) > 3 else "Bonjour, à quoi sert ce télescope ?"
API = "http://127.0.0.1:8000"
RATE = 24000
FRAME = RATE // 100  # 10 ms


def synthesize(text: str) -> np.ndarray:
    """Question parlée : PCM 16 bits mono 24 kHz via l'API TTS d'OpenAI."""
    body = json.dumps({"model": "gpt-4o-mini-tts", "voice": "alloy", "input": text, "response_format": "pcm"})
    req = urllib.request.Request(
        "https://api.openai.com/v1/audio/speech",
        data=body.encode(),
        headers={"Authorization": f"Bearer {os.environ['OPENAI_API_KEY']}", "Content-Type": "application/json"},
    )
    return np.frombuffer(urllib.request.urlopen(req, timeout=60).read(), dtype=np.int16)


def background_noise(seconds: float) -> np.ndarray:
    """Souffle + brouhaha grave modulé, sans mots."""
    rng = np.random.default_rng(0)
    n = int(seconds * RATE)
    t = np.arange(n) / RATE
    hiss = rng.normal(0, 600, n)
    rumble = np.convolve(rng.normal(0, 4000, n), np.ones(40) / 40, mode="same") * (0.6 + 0.4 * np.sin(t * 3))
    return np.clip(hiss + rumble, -32768, 32767).astype(np.int16)


async def play(source: rtc.AudioSource, pcm: np.ndarray) -> None:
    for i in range(0, len(pcm) - FRAME + 1, FRAME):
        frame = rtc.AudioFrame.create(RATE, 1, FRAME)
        np.frombuffer(frame.data, dtype=np.int16)[:] = pcm[i : i + FRAME]
        await source.capture_frame(frame)


async def main() -> None:
    speech = synthesize(QUESTION)
    creds = json.load(urllib.request.urlopen(urllib.request.Request(API + "/api/token", method="POST")))
    opening = json.load(urllib.request.urlopen(f"{API}/api/npcs/{NPC}/line?artwork={ARTWORK}"))

    room = rtc.Room()
    log: list[tuple[str, str, str]] = []
    phase = "connexion"

    async def read_stream(reader: rtc.TextStreamReader, identity: str) -> None:
        started = phase  # phase au DÉBUT du message (un long message peut finir plus tard)
        try:
            text = (await reader.read_all()).strip()
        except Exception:
            return
        if not text:
            return
        # La transcription du visiteur est publiée par l'agent AU NOM du visiteur (même identité).
        visitor = identity == room.local_participant.identity or (
            reader.info.attributes.get("lk.transcribed_track_id") in local_sids
        )
        who = "Visiteur (transcrit)" if visitor else NPC
        log.append((started, who, text))
        print(f"[{started}] {who} : {text}", flush=True)

    room.register_text_stream_handler(
        "lk.transcription", lambda reader, identity: asyncio.ensure_future(read_stream(reader, identity))
    )
    agent_joined = asyncio.Event()
    room.on("participant_connected", lambda p: agent_joined.set())

    await room.connect(creds["url"], creds["token"])
    source = rtc.AudioSource(RATE, 1)
    pub = await room.local_participant.publish_track(
        rtc.LocalAudioTrack.create_audio_track("micro", source),
        rtc.TrackPublishOptions(source=rtc.TrackSource.SOURCE_MICROPHONE),
    )
    local_sids = {pub.sid}
    if room.remote_participants:
        agent_joined.set()
    await asyncio.wait_for(agent_joined.wait(), 60)
    await asyncio.sleep(2)

    phase = "hors-conversation"
    print("--- question parlée sans PNJ (aucune réaction attendue) ---", flush=True)
    await play(source, speech)
    await play(source, np.zeros(RATE * 5, dtype=np.int16))

    phase = "ouverture"
    print(f"--- le visiteur aborde {NPC} devant {ARTWORK} : « {opening['text']} » ---", flush=True)
    state = {"npc_id": NPC, "artwork_id": ARTWORK, "npc_line": opening["id"], "npc_talk": "1"}
    await room.local_participant.send_text(json.dumps(state), topic="npc.talk")  # comme voice.js
    await room.local_participant.set_attributes(state)
    await play(source, np.zeros(RATE * 10, dtype=np.int16))

    phase = "bruit"
    print("--- 8 s de bruit de fond (aucune réponse attendue) ---", flush=True)
    await play(source, background_noise(8))
    await play(source, np.zeros(RATE * 4, dtype=np.int16))

    phase = "question"
    print(f"--- question parlée : « {QUESTION} » ---", flush=True)
    await play(source, speech)
    await play(source, np.zeros(RATE * 25, dtype=np.int16))  # silence pendant la réponse

    silent = [w for p, w, _ in log if p in ("hors-conversation", "bruit")]
    openings = [t for p, w, t in log if w == NPC and t == opening["text"]]
    answered = any(p == "question" and w == NPC for p, w, _ in log)
    heard = any(p == "question" and w != NPC for p, w, _ in log)
    print("\nRÉSULTAT :")
    print("  silence hors conversation et dans le bruit :", "OK" if not silent else f"ÉCHEC {silent}")
    print("  ouverture dite", len(openings), "fois", "(OK)" if len(openings) == 1 else "(ÉCHEC)")
    print("  question transcrite :", "OK" if heard else "ÉCHEC", "; réponse du PNJ :", "OK" if answered else "ÉCHEC")
    await room.disconnect()


asyncio.run(main())
