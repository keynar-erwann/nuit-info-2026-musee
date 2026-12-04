import * as THREE from 'three';

/*
 * Voix d'ambiance des PNJ : leurs répliques (bulles) dites à voix haute, en son 3D positionnel.
 * L'audio vient de /api/tts/<pnj>/<réplique> (voix du PNJ, mis en cache par le serveur).
 * - Un AudioListener sur la caméra, un PositionalAudio par PNJ (plein volume à 2 m, muet à 14 m).
 * - Le contexte audio n'est créé qu'après un premier geste du visiteur (règles d'autoplay).
 * - Muettes pendant une conversation avec un PNJ (le micro est ouvert) et quand l'onglet est caché.
 * - Touche V : couper / remettre (mémorisé).
 */

const STORAGE_KEY = 'musee-voix';
const REF_DISTANCE = 2;
const MAX_DISTANCE = 14;
const FETCH_DISTANCE = 18; // au-delà, on ne demande même pas l'audio
const VOLUME = 0.9;
const CACHE_SIZE = 24;

export function createAmbientVoices(camera) {
  let enabled = localStorage.getItem(STORAGE_KEY) !== 'off';
  let ducked = false;
  let listener = null;
  const buffers = new Map(); // "pnj/réplique" -> Promise<AudioBuffer | null>
  const sounds = new Map(); // npc -> PositionalAudio
  const stats = { requests: 0, played: 0, lastDuration: 0 };

  function unlock() {
    if (!listener) {
      listener = new THREE.AudioListener();
      camera.add(listener);
      applyVolume();
    }
    if (listener.context.state === 'suspended') listener.context.resume().catch(() => {});
  }
  for (const type of ['pointerdown', 'keydown']) window.addEventListener(type, unlock, { capture: true });

  function applyVolume() {
    listener?.setMasterVolume(enabled && !ducked && !document.hidden ? VOLUME : 0);
  }
  document.addEventListener('visibilitychange', applyVolume);

  const near = (npc) => Math.hypot(npc.x - camera.position.x, npc.z - camera.position.z) < FETCH_DISTANCE;
  const usable = (npc) => enabled && listener && !document.hidden && near(npc);

  function load(npc, lineId) {
    const key = `${npc.info.id}/${lineId}`;
    let promise = buffers.get(key);
    if (!promise) {
      stats.requests++;
      promise = fetch(`/api/tts/${encodeURIComponent(npc.info.id)}/${encodeURIComponent(lineId)}`)
        .then((res) => {
          if (!res.ok) throw new Error(res.statusText);
          return res.arrayBuffer();
        })
        .then((data) => listener.context.decodeAudioData(data))
        .catch((err) => {
          console.warn('PNJ : voix indisponible', key, err);
          buffers.delete(key);
          return null;
        });
      buffers.set(key, promise);
      if (buffers.size > CACHE_SIZE) buffers.delete(buffers.keys().next().value);
    }
    return promise;
  }

  /** Précharge une réplique ; attend au plus `maxWait` ms (true si elle est prête). */
  function preload(npc, lineId, maxWait = 0) {
    if (!lineId || !usable(npc)) return Promise.resolve(false);
    const ready = load(npc, lineId).then((b) => !!b);
    return Promise.race([ready, new Promise((r) => setTimeout(() => r(false), maxWait))]);
  }

  /** Dit la réplique depuis le PNJ. Renvoie la durée (s), ou null si la voix n'est pas disponible
      à temps (l'appelant garde alors sa durée de bulle habituelle). */
  async function play(npc, lineId, maxWait = 400) {
    if (!lineId || !usable(npc)) return null;
    const token = (npc.voiceToken = (npc.voiceToken ?? 0) + 1);
    const buffer = await Promise.race([load(npc, lineId), new Promise((r) => setTimeout(() => r(null), maxWait))]);
    if (!buffer || npc.voiceToken !== token || !enabled) return null;
    let sound = sounds.get(npc);
    if (!sound) {
      sound = new THREE.PositionalAudio(listener);
      sound.setDistanceModel('linear');
      sound.setRefDistance(REF_DISTANCE);
      sound.setMaxDistance(MAX_DISTANCE);
      sound.setRolloffFactor(1);
      sound.position.y = npc.char.headHeight ?? 1.6;
      npc.root.add(sound);
      sounds.set(npc, sound);
    }
    if (sound.isPlaying) sound.stop();
    sound.setBuffer(buffer);
    sound.play();
    stats.played++;
    stats.lastDuration = buffer.duration;
    return buffer.duration;
  }

  function stop(npc) {
    npc.voiceToken = (npc.voiceToken ?? 0) + 1;
    const sound = sounds.get(npc);
    if (sound?.isPlaying) sound.stop();
  }

  function setDucked(value) {
    ducked = value;
    applyVolume();
  }

  function toggle() {
    enabled = !enabled;
    localStorage.setItem(STORAGE_KEY, enabled ? 'on' : 'off');
    if (!enabled) sounds.forEach((s) => s.isPlaying && s.stop());
    applyVolume();
    return enabled;
  }

  return {
    preload, play, stop, setDucked, toggle, stats,
    get enabled() { return enabled; },
    get state() { return listener?.context.state ?? 'none'; },
  };
}
