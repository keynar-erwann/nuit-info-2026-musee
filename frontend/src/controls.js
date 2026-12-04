import * as THREE from 'three';
import { PointerLockControls } from 'three/addons/controls/PointerLockControls.js';

const RADIUS = 0.35;
const WALK = 3.2;
const RUN = 6;
const EYE_HEIGHT = 1.65;

// Balancement de la tête : amplitude (m) et fréquence (rad/s) selon l'allure.
const BOB = {
  walk: { amp: 0.035, freq: 9 },
  run: { amp: 0.055, freq: 13 },
};

/* e.code désigne la touche physique : ZQSD (AZERTY) et WASD (QWERTY) fonctionnent tous les deux. */
const KEYMAP = {
  KeyW: 'forward', ArrowUp: 'forward',
  KeyS: 'back', ArrowDown: 'back',
  KeyA: 'left', ArrowLeft: 'left',
  KeyD: 'right', ArrowRight: 'right',
};

export function createControls(camera, domElement, colliders, { reducedMotion = false, onStep = null, getObstacles = null } = {}) {
  const controls = new PointerLockControls(camera, domElement);
  const keys = { forward: false, back: false, left: false, right: false, run: false };
  // Souris libérée (Ctrl) : on peut encore marcher au clavier, sans regarder à la souris.
  let freeCursor = false;

  const onKey = (down) => (e) => {
    if (e.target instanceof HTMLInputElement) return;
    if (KEYMAP[e.code]) {
      keys[KEYMAP[e.code]] = down;
      if (controls.isLocked || freeCursor) e.preventDefault();
    }
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') keys.run = down;
  };
  document.addEventListener('keydown', onKey(true));
  document.addEventListener('keyup', onKey(false));
  const releaseKeys = () => Object.keys(keys).forEach((k) => (keys[k] = false));
  controls.addEventListener('unlock', () => {
    if (!freeCursor) releaseKeys();
  });
  window.addEventListener('blur', releaseKeys);

  const collidesStatic = (x, z) =>
    colliders.some(
      (c) => x + RADIUS > c.minX && x - RADIUS < c.maxX && z + RADIUS > c.minZ && z - RADIUS < c.maxZ,
    );
  // Obstacles mobiles (PNJ, cercles) : on bloque seulement si le pas rapproche du cercle,
  // pour ne jamais rester coincé si un PNJ s'est arrêté contre nous.
  let obstacles = [];
  const collides = (x, z) => {
    if (collidesStatic(x, z)) return true;
    const p = camera.position;
    for (const o of obstacles) {
      const r = o.r + RADIUS;
      const d = (x - o.x) ** 2 + (z - o.z) ** 2;
      if (d < r * r && d < (p.x - o.x) ** 2 + (p.z - o.z) ** 2) return true;
    }
    return false;
  };

  const forward = new THREE.Vector3();
  const right = new THREE.Vector3();
  const move = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  let bobPhase = 0;
  let bobAmp = 0;
  let stepIndex = 0; // un pas par demi-cycle de balancement

  function update(dt) {
    dt = Math.min(dt, 0.1);
    const active = controls.isLocked || freeCursor;

    move.set(0, 0, 0);
    if (active) {
      camera.getWorldDirection(forward);
      forward.y = 0;
      forward.normalize();
      right.crossVectors(forward, up).normalize();
      if (keys.forward) move.add(forward);
      if (keys.back) move.sub(forward);
      if (keys.right) move.add(right);
      if (keys.left) move.sub(right);
    }

    let moved = false;
    if (move.lengthSq() > 0) {
      obstacles = getObstacles?.() ?? [];
      move.normalize().multiplyScalar((keys.run ? RUN : WALK) * dt);
      // Collision axe par axe : permet de glisser le long des murs.
      const p = camera.position;
      if (!collides(p.x + move.x, p.z)) {
        p.x += move.x;
        moved = true;
      }
      if (!collides(p.x, p.z + move.z)) {
        p.z += move.z;
        moved = true;
      }
    }

    // Balancement de la tête, lissé : l'amplitude monte et redescend en douceur.
    const gait = keys.run ? BOB.run : BOB.walk;
    const targetAmp = moved && !reducedMotion ? gait.amp : 0;
    bobAmp += (targetAmp - bobAmp) * (1 - Math.exp(-dt * 7));
    if (moved) {
      bobPhase += dt * gait.freq;
      // Pas sur les extrêmes du balancement (tête la plus haute / la plus basse) ; le premier
      // tombe ~0,17 s après le départ.
      const index = Math.floor((bobPhase + Math.PI / 2) / Math.PI);
      if (index !== stepIndex) {
        stepIndex = index;
        onStep?.(keys.run);
      }
    } else if (bobAmp < 0.002) {
      bobPhase = 0;
      stepIndex = 0;
    }
    camera.position.y = EYE_HEIGHT + Math.sin(bobPhase) * bobAmp;
  }

  return {
    controls,
    update,
    get freeCursor() {
      return freeCursor;
    },
    /** Libère la souris (Ctrl) sans mettre la visite en pause. */
    setFreeCursor(value) {
      freeCursor = value;
      if (!value) releaseKeys();
    },
  };
}
