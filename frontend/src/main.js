import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { OutlinePass } from 'three/addons/postprocessing/OutlinePass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

import { buildMuseum } from './museum/layout.js';
import { createControls } from './controls.js';
import { createFootsteps } from './footsteps.js';
import { createInteraction } from './interaction.js';
import { renderA11yView, renderDetail } from './a11y-view.js';
import { createLabel } from './label.js';
import { createModelLibrary } from './museum/models.js';
import { createNpcSystem } from './npc/npcs.js';
import { createDialogueBox } from './npc/dialogue-box.js';
import { createVisit } from './visit.js';

const $ = (id) => document.getElementById(id);
const els = {
  canvas: $('scene'),
  start: $('start-screen'),
  enter: $('btn-enter'),
  a11yBtn: $('btn-a11y'),
  loading: $('loading'),
  intro: $('start-intro'),
  tagline: $('start-tagline'),
  crosshair: $('crosshair'),
  label: $('label'),
  detail: $('detail'),
  detailBody: $('detail-body'),
  detailClose: $('detail-close'),
  detailResume: $('detail-resume'),
  a11yView: $('a11y-view'),
  skipLink: $('skip-link'),
  freeHint: $('free-hint'),
  npcPrompt: $('npc-prompt'),
  notice: $('notice'),
  bubbles: $('npc-bubbles'),
  dialogue: $('dialogue'),
};

// --- Rendu 3D --------------------------------------------------------------
// Pas d'antialias natif : la scène passe par l'EffectComposer, dont la cible (MSAA 4x
// ci-dessous) fait le vrai lissage. Ratio de pixels plafonné à 1,5 (jusqu'à -44 % de pixels).
const renderer = new THREE.WebGLRenderer({ canvas: els.canvas, antialias: false });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.setSize(window.innerWidth, window.innerHeight);
// Neutral garde les rouges des salles rouges (ACES les fait virer à l'orange).
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1.05;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0b0f1e); // nuit, vue à travers la pyramide
scene.fog = new THREE.Fog(0xe9dcc6, 30, 75); // lointain chaud des enfilades
// Reflets d'ambiance (calculés une fois) : les cadres dorés et le laiton brillent vraiment.
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.35;
pmrem.dispose();

const camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.05, 200);
// Caméra du contour : ne voit que la couche 1 (l'œuvre survolée). Sans elle, l'OutlinePass
// redessine toute la scène deux fois par image (×2 draw calls au survol).
const outlineCamera = camera.clone();
outlineCamera.layers.set(1);

const drawSize = renderer.getDrawingBufferSize(new THREE.Vector2());
const composer = new EffectComposer(
  renderer,
  new THREE.WebGLRenderTarget(drawSize.x, drawSize.y, { type: THREE.HalfFloatType, samples: 4 }),
);
composer.addPass(new RenderPass(scene, camera));
const outlinePass = new OutlinePass(new THREE.Vector2(window.innerWidth, window.innerHeight), scene, outlineCamera);
outlinePass.visibleEdgeColor.set('#ffffff');
outlinePass.hiddenEdgeColor.set('#ffffff');
outlinePass.edgeStrength = 6;
outlinePass.edgeThickness = 1.5;
outlinePass.edgeGlow = 0.4;
composer.addPass(outlinePass);
composer.addPass(new OutputPass());

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  outlineCamera.aspect = camera.aspect;
  outlineCamera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
});

// --- État de l'application -------------------------------------------------
let data = null;
let museum = null;
let controls = null;
let interaction = null;
let mode = 'start'; // 'start' | '3d' | 'a11y'
let detailArtwork = null;
let detailReturnFocus = null;
let modelLibrary = null;
let npcSystem = null;
let talk = null; // conversation en cours : { npc, artwork, voiceOk }
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const label = createLabel(els.label, { reducedMotion });
const footsteps = createFootsteps();
const dialogue = createDialogueBox(els.dialogue, { reducedMotion, onSubmit: (text) => sendTyped(text) });

const roomName = (id) => data.rooms.find((r) => r.id === id)?.name ?? id;

function showLabel(artwork) {
  els.crosshair.classList.toggle('active', !!artwork);
  if (artwork && controls?.controls.isLocked) label.show(artwork);
  else label.hide();
}

/** Ctrl : libère la souris sans mettre la visite en pause (on peut encore marcher au clavier). */
function setFreeCursor(free) {
  controls.setFreeCursor(free);
  els.freeHint.classList.toggle('hidden', !free);
  if (free) controls.controls.unlock();
  else if (!controls.controls.isLocked) controls.controls.lock();
}

function openDetail(artwork, returnFocus = null) {
  detailArtwork = artwork;
  detailReturnFocus = returnFocus;
  if (controls?.freeCursor) {
    controls.setFreeCursor(false);
    els.freeHint.classList.add('hidden');
  }
  const credit = artwork.kind === 'pedestal' ? modelLibrary?.credit(artwork.model) : null;
  els.detailBody.innerHTML = renderDetail(artwork, roomName(artwork.room), credit);
  els.detailResume.textContent = mode === 'a11y' ? 'Fermer' : 'Reprendre la visite';
  els.detail.classList.remove('hidden');
  label.hide();
  if (controls?.controls.isLocked) controls.controls.unlock();
  els.detailResume.focus();
}

function closeDetail(resume) {
  if (!detailArtwork) return;
  detailArtwork = null;
  els.detail.classList.add('hidden');
  if (mode === 'a11y') {
    detailReturnFocus?.focus();
  } else if (resume) {
    controls.controls.lock();
  } else {
    showStart();
  }
}

function showStart() {
  els.start.classList.remove('hidden');
  els.enter.textContent = mode === 'start' ? 'Entrer dans le musée 3D' : 'Reprendre la visite';
}

function enter3D() {
  if (!museum) return;
  mode = '3d';
  document.body.classList.remove('a11y-mode');
  els.a11yView.classList.add('hidden');
  els.canvas.classList.remove('hidden');
  els.crosshair.classList.remove('hidden');
  controls.controls.lock();
}

function enterA11y() {
  mode = 'a11y';
  if (controls?.controls.isLocked) controls.controls.unlock();
  document.body.classList.add('a11y-mode');
  els.start.classList.add('hidden');
  els.canvas.classList.add('hidden');
  els.crosshair.classList.add('hidden');
  label.hide();
  els.a11yView.classList.remove('hidden');
  els.a11yView.focus();
}

// --- Événements ------------------------------------------------------------
els.enter.addEventListener('click', enter3D);
els.a11yBtn.addEventListener('click', enterA11y);
els.skipLink.addEventListener('click', (e) => {
  e.preventDefault();
  if (data) enterA11y();
});
els.detailClose.addEventListener('click', () => closeDetail(false));
els.detailResume.addEventListener('click', () => closeDetail(true));
// --- Visiteurs PNJ : conversation -----------------------------------------------
let voice = null;
let voicePromise = null;

/** Module voix (LiveKit), chargé à la première conversation. */
async function getVoice() {
  if (voice) return voice;
  voicePromise ??= (async () => {
    // import.meta.glob : la compilation passe même si le module voix est absent.
    const loader = import.meta.glob('./npc/voice.js')['./npc/voice.js'];
    if (!loader) throw new Error('module voix absent');
    const { createNpcVoice } = await loader();
    voice = createNpcVoice({
      onLine: (speaker, text, { final = true, npcId } = {}) => {
        if (!talk || (npcId && npcId !== talk.npc.info.id)) return;
        dialogue.setLine(speaker, text, { final });
      },
      onState: (state) => {
        if (!talk) return;
        dialogue.setState(state);
        npcSystem.setSpeaking(talk.npc, state === 'speaking');
      },
      onError: (message) => {
        if (talk) dialogue.setNote(`Voix indisponible (${message}) : la conversation continue par écrit.`);
      },
    });
    return voice;
  })();
  try {
    return await voicePromise;
  } catch (err) {
    voicePromise = null;
    throw err;
  }
}

let noticeTimer = 0;
/** Petit message temporaire (bas de l'écran). */
function showNotice(text) {
  els.notice.textContent = text;
  els.notice.classList.remove('hidden');
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => els.notice.classList.add('hidden'), 1800);
}

function setNpcPrompt(npc) {
  const show = npc && controls?.controls.isLocked && !talk;
  els.npcPrompt.classList.toggle('hidden', !show);
  els.crosshair.classList.toggle('active', !!npc || !!interaction?.hovered);
  if (show) els.npcPrompt.textContent = `💬 E : parler à ${npc.info.name}`;
}

async function startTalk(npc) {
  if (talk || !npcSystem) return;
  const artwork = npcSystem.beginTalk(npc);
  const t = { npc, artwork, voiceOk: false };
  talk = t;
  label.hide();
  setNpcPrompt(null);
  dialogue.open(npc.info);
  npcSystem.voices.setDucked(true); // micro ouvert : les voix d'ambiance se taisent
  if (controls?.controls.isLocked) controls.controls.unlock();

  let line = null;
  try {
    const q = artwork ? `?artwork=${encodeURIComponent(artwork.id)}` : '';
    const res = await fetch(`/api/npcs/${encodeURIComponent(npc.info.id)}/line${q}`);
    if (!res.ok) throw new Error(res.statusText);
    line = await res.json();
  } catch {
    line = {
      id: null,
      text: artwork ? `Oh, bonjour ! Vous aussi, vous regardez « ${artwork.title} » ? ${artwork.summary}` : 'Bonjour ! Belle visite, n\'est-ce pas ?',
    };
  }
  if (talk !== t) return;
  dialogue.setLine('npc', line.text, { final: true });

  try {
    const v = await getVoice();
    if (talk !== t) return;
    dialogue.setState('connecting');
    await v.talkTo(npc.info.id, artwork?.id ?? null, line.id);
    if (talk !== t) {
      v.end().catch(() => {});
      return;
    }
    t.voiceOk = true;
    // Conversation en temps réel : le micro s'ouvre tout seul (M pour le couper).
    if (!v.micEnabled) await v.setMic(true).catch((err) => console.warn('Micro indisponible', err));
    dialogue.setMic(v.micEnabled);
  } catch (err) {
    console.warn('Voix indisponible', err);
    if (talk === t) {
      dialogue.setState('idle');
      dialogue.setNote(err?.quota ? err.message : 'Voix indisponible : la réplique reste affichée, mais le visiteur ne peut pas répondre pour l\'instant.');
    }
  }
}

function endTalk() {
  if (!talk) return;
  const t = talk;
  talk = null;
  dialogue.close();
  npcSystem.voices.setDucked(false);
  npcSystem.endTalk(t.npc);
  voice?.end().catch(() => {});
  if (mode !== '3d') return;
  // Échap ne permet pas de reprendre le pointeur tout de suite : souris libre en attendant
  // (on peut marcher au clavier, Ctrl ou clic pour reprendre la vue).
  controls.setFreeCursor(true);
  els.freeHint.classList.remove('hidden');
  document.body.requestPointerLock?.()?.catch?.(() => {});
}

function sendTyped(text) {
  if (!talk) return;
  dialogue.setLine('visitor', text);
  if (!talk.voiceOk || !voice) {
    dialogue.setNote('Voix indisponible : impossible de répondre pour le moment.');
    return;
  }
  voice.say(text).catch((err) => dialogue.setNote(`Message non envoyé (${err.message}).`));
}

async function toggleMic() {
  if (!talk) return;
  if (!talk.voiceOk || !voice) {
    dialogue.setNote('Micro indisponible : la voix n\'est pas connectée.');
    return;
  }
  try {
    await voice.setMic(!voice.micEnabled);
  } catch (err) {
    dialogue.setNote(`Micro indisponible (${err.message}) : vous pouvez écrire (T).`);
  }
  dialogue.setMic(voice.micEnabled);
}

document.addEventListener('keydown', (e) => {
  if (talk) {
    if (e.key === 'Escape') {
      e.preventDefault();
      endTalk();
      return;
    }
    if (e.target instanceof HTMLInputElement) return; // saisie en cours
    if (e.code === 'KeyM' && !e.repeat) toggleMic();
    else if (e.code === 'KeyT') {
      e.preventDefault();
      dialogue.focusInput();
    } else if (e.code === 'Space' || e.code === 'Enter') {
      e.preventDefault();
      dialogue.skip();
    }
    return;
  }
  if (e.target instanceof HTMLInputElement) {
    if (e.key === 'Escape') e.target.blur();
    return;
  }
  if (e.key === 'Escape' && detailArtwork) {
    closeDetail(false);
    return;
  }
  if (e.code === 'KeyP') footsteps.toggle();
  if (e.code === 'KeyV' && !e.repeat && npcSystem && mode === '3d') {
    showNotice(npcSystem.voices.toggle() ? 'Voix des visiteurs : activées' : 'Voix des visiteurs : coupées');
  }
  if (mode === '3d' && controls && !detailArtwork && (e.code === 'ControlLeft' || e.code === 'ControlRight')) {
    if (!e.repeat) setFreeCursor(!controls.freeCursor);
    return;
  }
  if (e.key === 'Escape' && controls?.freeCursor) {
    setFreeCursor(false);
    controls.controls.unlock();
    showStart();
    return;
  }
  if (mode !== '3d' || !controls?.controls.isLocked) return;
  if (e.code === 'KeyE' && !e.repeat) {
    if (interaction.hoveredNpc) startTalk(interaction.hoveredNpc);
    else if (interaction.hovered) openDetail(interaction.hovered);
  }
});

els.canvas.addEventListener('click', () => {
  if (mode !== '3d') return;
  if (controls.controls.isLocked) {
    if (interaction.hoveredNpc) startTalk(interaction.hoveredNpc);
    else if (interaction.hovered) openDetail(interaction.hovered);
  } else if (!detailArtwork && !talk) {
    controls.controls.lock();
  }
});

// --- Chargement --------------------------------------------------------------
async function init() {
  try {
    const res = await fetch('/api/museum');
    if (!res.ok) throw new Error(res.statusText);
    data = await res.json();
  } catch (err) {
    els.loading.textContent = `Impossible de charger le musée (${err.message}). Le serveur backend est-il lancé ?`;
    return;
  }

  els.intro.textContent = data.museum.intro;
  els.tagline.textContent = data.museum.tagline;

  modelLibrary = await createModelLibrary();
  museum = buildMuseum(scene, data, { modelLibrary });
  camera.position.copy(museum.spawn.position);
  camera.rotation.set(0, museum.spawn.yaw, 0, 'YXZ');

  // Visiteurs PNJ (facultatifs : le musée marche sans eux).
  try {
    const res = await fetch('/api/npcs');
    if (!res.ok) throw new Error(res.statusText);
    const { npcs } = await res.json();
    if (npcs?.length) {
      npcSystem = await createNpcSystem({ scene, museum, camera, npcs, bubbleContainer: els.bubbles, reducedMotion });
    }
  } catch (err) {
    console.warn('Visiteurs PNJ indisponibles', err);
  }

  controls = createControls(camera, document.body, museum.colliders, {
    reducedMotion,
    onStep: (run) => footsteps.step(run),
    getObstacles: () => npcSystem?.obstacles() ?? [],
  });
  interaction = createInteraction(camera, museum.interactables, outlinePass, showLabel, {
    npcTargets: npcSystem?.targets ?? [],
    onNpcHoverChange: setNpcPrompt,
  });

  // Visite pilotable par une IA (serveur MCP) : code de visite, téléportation acceptée par le
  // visiteur, livre d'or partagé avec les tools MCP.
  createVisit({
    startCard: els.start.querySelector('.start-card'),
    getArtworkId: () => (mode === '3d' ? interaction?.hovered?.artwork?.id ?? null : null),
    canPrompt: () => mode === '3d' && (controls.controls.isLocked || controls.freeCursor) && !detailArtwork,
    teleport: (artworkId) => {
      const target = museum.interactables.find((i) => i.artwork.id === artworkId);
      if (!target) return false;
      camera.position.set(target.spot.x, camera.position.y, target.spot.z);
      const dx = target.root.position.x - target.spot.x;
      const dz = target.root.position.z - target.spot.z;
      camera.rotation.set(0, Math.atan2(-dx, -dz), 0, 'YXZ');
      showNotice(`Vous voici devant « ${target.artwork.title} »`);
      return true;
    },
  });

  controls.controls.addEventListener('lock', () => {
    controls.setFreeCursor(false);
    els.freeHint.classList.add('hidden');
    els.start.classList.add('hidden');
    els.crosshair.classList.remove('hidden');
  });
  controls.controls.addEventListener('unlock', () => {
    label.hide();
    setNpcPrompt(null);
    if (mode === '3d' && !detailArtwork && !controls.freeCursor && !talk) showStart();
  });

  renderA11yView(els.a11yView, data, {
    onOpen: (id, card) => openDetail(data.artworks.find((a) => a.id === id), card),
    onBack: enter3D,
  });

  // Accès de débogage (mode dev uniquement) pour les tests automatisés.
  if (import.meta.env.DEV || new URLSearchParams(location.search).has('debug')) window.__musee = {
    camera, controls, interaction, museum, openDetail, data, outlinePass, outlineCamera,
    npcs: npcSystem, startTalk, endTalk, dialogue, get talk() { return talk; },
  };

  // Précompile les shaders pour éviter les saccades à la première image.
  await renderer.compileAsync(scene, camera);
  els.loading.textContent = `${data.rooms.length} salles · ${data.artworks.length} œuvres`;
  if (location.hash === '#accessible') enterA11y();

  const timer = new THREE.Timer();
  renderer.setAnimationLoop((time) => {
    timer.update(time);
    if (mode === 'a11y') return;
    const dt = timer.getDelta();
    const t = timer.getElapsed();
    controls.update(dt);
    if (!reducedMotion) museum.updaters.forEach((u) => u(t, dt));
    npcSystem?.update(dt, camera.position);
    interaction.update(controls.controls.isLocked && !talk);
    outlineCamera.position.copy(camera.position);
    outlineCamera.quaternion.copy(camera.quaternion);
    composer.render();
  });
}

init();
