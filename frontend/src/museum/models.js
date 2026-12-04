import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';

/**
 * Bibliothèque de modèles 3D importés (Sketchfab, low poly).
 * `public/models/manifest.json` est généré par `tools/fetch_sketchfab.py` :
 *   { "rocket": { "file": "rocket.glb", "title": "...", "author": "...", "license": "...",
 *                 "url": "...", "rotation": [0, 0, 45] } }
 * `rotation` (degrés, optionnelle) redresse un modèle exporté de travers.
 * Sans manifeste (ou modèle absent), les objets procéduraux restent utilisés.
 */
export async function createModelLibrary() {
  let manifest = {};
  try {
    const res = await fetch('/models/manifest.json');
    if (res.ok) manifest = await res.json();
  } catch {
    /* pas de modèles importés */
  }

  const loader = new GLTFLoader();
  const cache = new Map();

  return {
    manifest,
    /** Infos de crédit (licence CC) d'un modèle, ou null. */
    credit(key) {
      return manifest[key] ?? null;
    },
    /**
     * Charge un modèle ; renvoie { object, animations, rotation } (copie indépendante,
     * squelettes compris), ou null.
     */
    async load(key) {
      const entry = manifest[key];
      if (!entry) return null;
      if (!cache.has(key)) {
        cache.set(
          key,
          loader.loadAsync(`/models/${entry.file}`).catch((err) => {
            console.warn(`Modèle « ${key} » indisponible :`, err);
            return null;
          }),
        );
      }
      const gltf = await cache.get(key);
      if (!gltf) return null;
      return {
        object: cloneSkinned(gltf.scene),
        animations: gltf.animations,
        rotation: entry.rotation ?? null,
      };
    },
  };
}
