import { Room, RoomEvent, Track } from 'livekit-client';

/**
 * Voix des PNJ : client LiveKit de la conversation en temps réel avec un visiteur PNJ.
 *
 * L'agent (backend/agent.py) rejoint la salle LiveKit privée du visiteur et lit ses attributs :
 * `npc_id` (vide = pas de conversation, l'agent se tait), `artwork_id`, `npc_line` (réplique
 * d'ouverture, lue par l'agent dans data/dialogues.json) et `npc_talk` (compteur de conversation).
 *
 * createNpcVoice({ onLine(speaker, text, { final, npcId }), onState(state), onError(message) })
 *   speaker : 'npc' | 'visitor' ; state : 'idle' | 'connecting' | 'listening' | 'thinking' | 'speaking'
 */
export function createNpcVoice({ onLine = () => {}, onState = () => {}, onError = () => {} } = {}) {
  let room = null;
  let connecting = null;
  let npcId = '';
  let talkCounter = 0;
  let skipOpening = false; // la réplique d'ouverture est déjà affichée par le front (API)
  let micOn = false;
  let state = 'idle';

  function setState(next) {
    if (next !== state) {
      state = next;
      onState(next);
    }
  }

  const AGENT_STATES = {
    initializing: 'connecting',
    listening: 'listening',
    thinking: 'thinking',
    speaking: 'speaking',
    idle: 'listening',
  };

  function localTrackSids() {
    return new Set([...room.localParticipant.trackPublications.values()].map((p) => p.trackSid));
  }

  async function connect() {
    if (room) return room;
    if (connecting) return connecting;
    setState('connecting');
    connecting = (async () => {
      const res = await fetch('/api/token', { method: 'POST' });
      if (!res.ok) {
        let detail = res.statusText;
        try {
          detail = (await res.json()).detail ?? detail;
        } catch {}
        const error = new Error(detail);
        error.quota = res.status === 429; // plafond de coût atteint : message à montrer tel quel
        throw error;
      }
      const { url, token } = await res.json();
      const r = new Room({ adaptiveStream: true, dynacast: true });

      r.on(RoomEvent.TrackSubscribed, (track) => {
        if (track.kind === Track.Kind.Audio) {
          const el = track.attach();
          el.dataset.lk = 'npc-audio';
          document.body.appendChild(el);
        }
      });
      r.on(RoomEvent.TrackUnsubscribed, (track) => track.detach().forEach((el) => el.remove()));
      r.on(RoomEvent.ParticipantAttributesChanged, (changed, participant) => {
        const agentState = changed['lk.agent.state'];
        if (agentState && participant !== r.localParticipant && npcId) {
          setState(AGENT_STATES[agentState] ?? 'listening');
        }
      });
      r.on(RoomEvent.Disconnected, () => {
        if (room === r) room = null;
        document.querySelectorAll('audio[data-lk="npc-audio"]').forEach((el) => el.remove());
        micOn = false;
        setState('idle');
      });

      // Transcriptions : voix du PNJ et voix du visiteur, en morceaux qui grandissent.
      r.registerTextStreamHandler('lk.transcription', async (reader, participantInfo) => {
        const attrs = reader.info.attributes ?? {};
        const isVisitor =
          participantInfo?.identity === r.localParticipant.identity ||
          localTrackSids().has(attrs['lk.transcribed_track_id']);
        const speakerNpc = npcId;
        let mute = false;
        if (isVisitor) {
          skipOpening = false; // le visiteur a parlé : ce qui suit n'est plus l'ouverture
        } else if (skipOpening) {
          skipOpening = false;
          mute = true; // réplique d'ouverture : déjà affichée par le front
        }
        let text = '';
        if (isVisitor) {
          // Visiteur : un petit flux par étape, avec la phrase entière jusqu'ici ;
          // le dernier porte lk.transcription_final = 'true'.
          try {
            text = await reader.readAll();
          } catch {}
          if (speakerNpc && text.trim()) {
            onLine('visitor', text, { final: attrs['lk.transcription_final'] === 'true', npcId: speakerNpc });
          }
          return;
        }
        // PNJ : un seul flux qui grandit au rythme de la voix.
        try {
          for await (const chunk of reader) {
            text += chunk;
            if (!mute && speakerNpc && text.trim()) {
              onLine('npc', text, { final: false, npcId: speakerNpc });
            }
          }
        } catch {
          // flux interrompu : on garde ce qui a été reçu
        }
        if (!mute && speakerNpc && text.trim()) {
          onLine('npc', text, { final: true, npcId: speakerNpc });
        }
      });

      await r.connect(url, token);
      room = r;
      try {
        await r.startAudio();
      } catch {}
      return r;
    })();
    try {
      return await connecting;
    } catch (err) {
      console.error(err);
      onError(`Impossible de joindre la voix des visiteurs : ${err.message}`);
      setState('idle');
      return null;
    } finally {
      connecting = null;
    }
  }

  async function setMic(enabled) {
    if (enabled && !room) await connect();
    if (!room) return;
    try {
      await room.localParticipant.setMicrophoneEnabled(!!enabled);
      micOn = !!enabled;
    } catch (err) {
      micOn = false;
      onError('Micro indisponible : vous pouvez écrire vos messages.');
    }
  }

  /**
   * Envoie l'état de la conversation à l'agent par deux chemins : un message `npc.talk` (arrive en
   * quelques dizaines de ms) et les attributs LiveKit (fiables, mais propagés en 1 à 3 s).
   * `npc_talk` croît à chaque appel : l'agent ignore un état plus ancien que le dernier appliqué.
   */
  async function publishTalk(r, state) {
    const attrs = { ...state, npc_talk: String(++talkCounter) };
    await Promise.all([
      r.localParticipant.sendText(JSON.stringify(attrs), { topic: 'npc.talk' }),
      r.localParticipant.setAttributes(attrs),
    ]);
  }

  /** Commence une conversation avec un PNJ devant une œuvre (réplique d'ouverture par son id). */
  async function talkTo(id, artworkId = '', openingLineId = '') {
    const r = await connect();
    if (!r) return;
    npcId = id ?? '';
    skipOpening = !!openingLineId;
    setState('connecting');
    try {
      await publishTalk(r, {
        npc_id: npcId,
        artwork_id: artworkId ?? '',
        npc_line: openingLineId ?? '',
      });
    } catch (err) {
      onError(`Conversation impossible : ${err.message}`);
      return;
    }
    // L'agent est peut-être déjà là : on reprend son état (sinon on attend qu'il arrive).
    for (const p of r.remoteParticipants.values()) {
      const agentState = p.attributes?.['lk.agent.state'];
      if (agentState) setState(AGENT_STATES[agentState] ?? 'listening');
    }
  }

  /** Message écrit au PNJ courant (affiché tout de suite via onLine). */
  async function say(text) {
    const clean = String(text ?? '').trim().slice(0, 500);
    if (!clean || !npcId) return;
    const r = await connect();
    if (!r) return;
    skipOpening = false;
    onLine('visitor', clean, { final: true, npcId });
    await r.localParticipant.sendText(clean, { topic: 'lk.chat' });
  }

  /** Fin de conversation : l'agent se tait, le micro est coupé, la salle reste connectée. */
  async function end() {
    npcId = '';
    skipOpening = false;
    setState('idle');
    if (!room) return;
    await setMic(false);
    try {
      await publishTalk(room, { npc_id: '', npc_line: '', artwork_id: '' });
    } catch {}
  }

  return {
    talkTo,
    say,
    setMic,
    get micEnabled() {
      return micOn;
    },
    end,
  };
}
