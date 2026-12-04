"""Voix des répliques d'ambiance des PNJ : synthèse vocale (LiveKit Inference, voix Gradium de chaque
PNJ, comme l'agent) mise en cache sur disque en MP3.

- Le texte vient toujours de data/dialogues.json (jamais du client) ; la voix de data/npcs.json.
- Fichier : cache/tts/<pnj>/<réplique>-<empreinte>.mp3 ; l'empreinte (voix + texte) invalide le
  cache si la réplique ou la voix change.
- Au plus 2 synthèses simultanées (LiveKit renvoie 429 au-delà de quelques connexions TTS) ;
  le préchauffage en tâche de fond n'en prend qu'une, la seconde reste libre pour les demandes.
"""

from __future__ import annotations

import asyncio
import hashlib
import io
import logging
import os
from pathlib import Path
from typing import Any

import aiohttp
import av
import numpy as np
from livekit.agents import inference

import dialogue

log = logging.getLogger("tts_cache")

CACHE_DIR = Path(__file__).resolve().parent / "cache" / "tts"
TTS_MODEL = "gradium/default"
BITRATE = 48_000  # mono, voix : largement suffisant
MAX_CONCURRENT = 2

_session: aiohttp.ClientSession | None = None
_tts: dict[str, inference.TTS] = {}
_sem: asyncio.Semaphore | None = None
_locks: dict[Path, asyncio.Lock] = {}


def cache_path(npc: dict[str, Any], line: dict[str, Any]) -> Path:
    digest = hashlib.sha1(f"{TTS_MODEL}|{npc['voice']}|{line['text']}".encode()).hexdigest()[:10]
    return CACHE_DIR / npc["id"] / f"{line['id']}-{digest}.mp3"


def _get_tts(voice: str) -> inference.TTS:
    global _session
    if _session is None or _session.closed:
        _session = aiohttp.ClientSession()
    tts = _tts.get(voice)
    if tts is None:
        tts = _tts[voice] = inference.TTS(TTS_MODEL, voice=voice, language="fr", http_session=_session)
    return tts


def _encode_mp3(pcm: bytes, sample_rate: int, channels: int) -> bytes:
    samples = np.frombuffer(pcm, dtype=np.int16).reshape(1, -1)
    layout = "mono" if channels == 1 else "stereo"
    buf = io.BytesIO()
    with av.open(buf, mode="w", format="mp3") as out:
        stream = out.add_stream("libmp3lame", rate=sample_rate, layout=layout)
        stream.bit_rate = BITRATE
        frame = av.AudioFrame.from_ndarray(samples, format="s16", layout=layout)
        frame.sample_rate = sample_rate
        for packet in stream.encode(frame):
            out.mux(packet)
        for packet in stream.encode(None):
            out.mux(packet)
    return buf.getvalue()


async def _synthesize(npc: dict[str, Any], line: dict[str, Any], path: Path) -> None:
    global _sem
    _sem = _sem or asyncio.Semaphore(MAX_CONCURRENT)
    delay = 1.0
    async with _sem:
        for attempt in range(4):
            try:
                frame = await _get_tts(npc["voice"]).synthesize(line["text"]).collect()
                break
            except Exception as err:  # 429, réseau instable…
                if attempt == 3:
                    raise
                log.warning("TTS %s/%s : nouvel essai (%s)", npc["id"], line["id"], err)
                await asyncio.sleep(delay)
                delay *= 2
    data = await asyncio.to_thread(_encode_mp3, bytes(frame.data), frame.sample_rate, frame.num_channels)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_bytes(data)
    os.replace(tmp, path)


async def get_audio(npc: dict[str, Any], line: dict[str, Any]) -> Path:
    """Chemin du MP3 de cette réplique dite par ce PNJ (synthétisé au premier appel)."""
    path = cache_path(npc, line)
    if path.exists():
        return path
    lock = _locks.setdefault(path, asyncio.Lock())
    async with lock:
        if not path.exists():
            await _synthesize(npc, line, path)
    _locks.pop(path, None)
    return path


async def prewarm() -> None:
    """Préchauffe le cache en tâche de fond, une synthèse à la fois : pour chaque PNJ, d'abord les
    répliques qui lui ressemblent le plus (celles qu'il dira le plus souvent)."""
    try:
        npcs = dialogue.list_npcs()
        queues = [
            [line for _, line in sorted(
                ((dialogue.affinity(n["personality"], l["traits"]), l) for l in dialogue.all_lines()),
                key=lambda s: s[0], reverse=True)]
            for n in npcs
        ]
        done = 0
        for rank in range(max((len(q) for q in queues), default=0)):
            for npc, queue in zip(npcs, queues):
                if rank >= len(queue) or cache_path(npc, queue[rank]).exists():
                    continue
                try:
                    await get_audio(npc, queue[rank])
                    done += 1
                except Exception as err:
                    log.warning("Préchauffage TTS %s/%s : %s", npc["id"], queue[rank]["id"], err)
                    await asyncio.sleep(5)
        log.info("Préchauffage TTS terminé (%d nouvelles répliques)", done)
    except asyncio.CancelledError:
        pass


async def aclose() -> None:
    global _session
    for tts in _tts.values():
        await tts.aclose()
    _tts.clear()
    if _session is not None:
        await _session.close()
        _session = None
