import * as THREE from 'three';

const CHAR_MS = 32; // frappe des bulles (plus lente que le cartel : on lit en marchant)
const MAX_DIST = 12;

/**
 * Bulles de parole au-dessus de la tête des PNJ : HTML projeté à l'écran.
 * Cachées si le PNJ est loin, derrière la caméra ou derrière un mur (occlusion fournie).
 */
export function createBubbles(container, camera, { reducedMotion = false } = {}) {
  const bubbles = new Map(); // npc -> { el, text, shown, start, visible }
  const v = new THREE.Vector3();
  const live = document.createElement('div');
  live.className = 'sr-only';
  live.setAttribute('aria-live', 'polite');
  container.append(live);

  function show(npc, text) {
    let b = bubbles.get(npc);
    if (!b) {
      const el = document.createElement('div');
      el.className = 'npc-bubble hidden';
      el.setAttribute('aria-hidden', 'true');
      el.innerHTML = '<span class="npc-bubble-name"></span><span class="npc-bubble-text"></span>';
      el.firstChild.textContent = npc.info.name;
      el.style.setProperty('--tint', npc.info.tint ?? '#7b6cf6');
      container.append(el);
      b = { el, textEl: el.lastChild, text: '', shown: 0, start: 0, visible: false };
      bubbles.set(npc, b);
    }
    b.text = text;
    b.start = performance.now();
    b.shown = reducedMotion ? text.length : 0;
    b.textEl.textContent = reducedMotion ? text : '';
    b.active = true;
    b.charMs = CHAR_MS;
  }

  /** Cale la frappe du texte sur la durée (s) de la voix qui le dit. */
  function pace(npc, duration) {
    const b = bubbles.get(npc);
    if (b?.text.length) b.charMs = Math.min(80, Math.max(18, (duration * 900) / b.text.length));
  }

  function hide(npc) {
    const b = bubbles.get(npc);
    if (!b) return;
    b.active = false;
    b.el.classList.add('hidden');
  }

  /** occluded(npc) : true si un mur cache le PNJ (calculé à basse fréquence par l'appelant). */
  function update(enabled) {
    for (const [npc, b] of bubbles) {
      if (!b.active || !enabled) {
        if (!b.el.classList.contains('hidden')) b.el.classList.add('hidden');
        continue;
      }
      const head = npc.root.position;
      v.set(head.x, head.y + (npc.char.headHeight ?? 1.6) + 0.45, head.z);
      const dist = camera.position.distanceTo(v);
      v.project(camera);
      const visible = dist < MAX_DIST && v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1 && !npc.occluded;
      b.el.classList.toggle('hidden', !visible);
      if (!visible) continue;
      if (b.shown < b.text.length) {
        const target = Math.min(b.text.length, Math.floor((performance.now() - b.start) / (b.charMs ?? CHAR_MS)) + 1);
        if (target !== b.shown) {
          b.shown = target;
          b.textEl.textContent = b.text.slice(0, target);
        }
      }
      if (b.lastLive !== b.text) {
        b.lastLive = b.text;
        live.textContent = `${npc.info.name} : ${b.text}`;
      }
      const x = (v.x * 0.5 + 0.5) * window.innerWidth;
      const y = (-v.y * 0.5 + 0.5) * window.innerHeight;
      const scale = Math.max(0.7, Math.min(1, 4 / dist + 0.5));
      b.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%) scale(${scale.toFixed(2)})`;
    }
  }

  return { show, hide, pace, update };
}
