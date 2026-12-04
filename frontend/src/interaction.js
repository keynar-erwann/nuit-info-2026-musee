import * as THREE from 'three';

const MAX_DISTANCE = 4.5;
const NPC_DISTANCE = 3.5;
const OUTLINE_LAYER = 1;

/**
 * Détecte la cible visée (rayon depuis le centre de l'écran) : un PNJ en priorité, sinon une
 * œuvre. La cible reçoit un contour blanc (OutlinePass, couche 1) ; l'œuvre lévite (item.hovered).
 * `npcTargets` : [{ root (volume de visée), npc, outline (objet à détourer) }].
 */
export function createInteraction(camera, interactables, outlinePass, onHoverChange, { npcTargets = [], onNpcHoverChange } = {}) {
  const raycaster = new THREE.Raycaster();
  const center = new THREE.Vector2(0, 0);

  // Liste restreinte aux racines interactives ; recherche récursive car les modèles
  // importés peuvent être remplacés après coup.
  const roots = interactables.map((it) => it.root);
  const byRoot = new Map(interactables.map((it) => [it.root, it]));
  const npcRoots = npcTargets.map((t) => t.root);
  const npcByRoot = new Map(npcTargets.map((t) => [t.root, t]));

  const findItem = (object) => {
    for (let o = object; o; o = o.parent) {
      const it = byRoot.get(o);
      if (it) return it;
    }
    return null;
  };

  const setOutline = (obj, on) => obj.traverse((o) => (on ? o.layers.enable(OUTLINE_LAYER) : o.layers.disable(OUTLINE_LAYER)));

  let hovered = null;
  let hoveredNpc = null;
  let frame = 0;

  function update(enabled) {
    // Un raycast toutes les 2 images suffit largement.
    if (++frame % 2) return hovered;
    let next = null;
    let nextNpc = null;
    if (enabled) {
      raycaster.setFromCamera(center, camera);
      if (npcRoots.length) {
        raycaster.far = NPC_DISTANCE;
        const hits = raycaster.intersectObjects(npcRoots, false);
        if (hits.length > 0) nextNpc = npcByRoot.get(hits[0].object) ?? null;
      }
      if (!nextNpc) {
        raycaster.far = MAX_DISTANCE;
        const hits = raycaster.intersectObjects(roots, true);
        if (hits.length > 0) next = findItem(hits[0].object);
      }
    }
    if (next === hovered && nextNpc === hoveredNpc) return hovered;
    if (hovered && next !== hovered) {
      hovered.item.hovered = false;
      setOutline(hovered.root, false);
    }
    if (hoveredNpc && nextNpc !== hoveredNpc) setOutline(hoveredNpc.outline, false);
    const artworkChanged = next !== hovered;
    const npcChanged = nextNpc !== hoveredNpc;
    hovered = next;
    hoveredNpc = nextNpc;
    if (hovered) {
      hovered.item.hovered = true;
      // Couche vue par la caméra du contour (voir main.js)
      setOutline(hovered.root, true);
    }
    if (hoveredNpc) setOutline(hoveredNpc.outline, true);
    outlinePass.selectedObjects = hoveredNpc ? [hoveredNpc.outline] : hovered ? [hovered.root] : [];
    if (artworkChanged) onHoverChange(hovered?.artwork ?? null);
    if (npcChanged) onNpcHoverChange?.(hoveredNpc?.npc ?? null);
    return hovered;
  }

  return {
    update,
    get hovered() {
      return hovered?.artwork ?? null;
    },
    get hoveredNpc() {
      return hoveredNpc?.npc ?? null;
    },
  };
}
