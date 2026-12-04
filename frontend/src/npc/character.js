import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';

/**
 * Personnage des visiteurs PNJ : personnages PSX low poly texturés (Katcho, itch.io, CC0 ;
 * ~500 triangles, texture ≤ 256 px en filtrage « nearest ») animés par les clips de l'Universal
 * Animation Library de Quaternius (CC0 : idle, walk, sit, talk), rendus comme des « fantômes » de
 * visiteurs passés : corps assombri et fumeux, semi-transparent, liseré lumineux (fresnel) teinté
 * par PNJ ; la texture d'origine reste visible en transparence.
 *
 * Tout est décrit par `public/models/npc/manifest.json` :
 *  - `bodies` : les corps (GLB). Leurs os portent déjà les noms Mixamo (`Hips`, `LeftArm`…) ;
 *    sinon `boneMap` donne la correspondance nom Mixamo → nom d'os du corps ;
 *  - `assign` : corps attribué à chaque PNJ (`id` → corps) ; à défaut, tiré de l'id ;
 *  - `clips`  : pour chaque animation, une liste de fichiers essayés dans l'ordre. Les FBX Mixamo
 *    déposés dans `models/npc/anims/` passent avant les clips fournis (`anims.glb#nom_du_clip`).
 *
 * Les clips sont « retargetés » une fois au chargement sur chaque corps, par nom d'os
 * (`mixamorig:Hips` / `mixamorigHips` / `Hips` / `Hips_12` → `Hips`), en espace monde :
 * les différences de pose de repos (T-pose / A-pose) et d'unités (cm / m) sont compensées.
 *
 * Usage :
 *   const lib = await loadNpcCharacterLibrary();
 *   const c = lib.create({ id: 'npc-3', tint: '#7fd0ff' });
 *   scene.add(c.object); c.play('walk'); ... c.update(dt);
 *
 * Repère de `object` : pieds à y = 0, regard vers +Z, ≈ 1,75 m.
 * Assise : la racine de `object` reste « au sol » ; le bassin est centré au-dessus de la racine
 * et les fesses sont à `sitHeight` au-dessus d'elle (jambes vers +Z). Pour asseoir un PNJ sur un
 * banc dont l'assise est à la hauteur monde `h`, au point (x, z) du milieu de l'assise :
 *   object.position.set(x, h - sitHeight, z) ; object.rotation.y = orientation (dos au dossier) ;
 *   c.play('sit').
 */

const BASE = '/models/npc/';
const FPS = 30;

/** Os Mixamo dont on aligne aussi la direction (os → enfant), pour compenser T-pose / A-pose. */
const CHAINS = {
  LeftShoulder: 'LeftArm', LeftArm: 'LeftForeArm', LeftForeArm: 'LeftHand',
  RightShoulder: 'RightArm', RightArm: 'RightForeArm', RightForeArm: 'RightHand',
  LeftUpLeg: 'LeftLeg', LeftLeg: 'LeftFoot', LeftFoot: 'LeftToeBase',
  RightUpLeg: 'RightLeg', RightLeg: 'RightFoot', RightFoot: 'RightToeBase',
};

/** Nom d'os Mixamo canonique : retire le préfixe `mixamorig[:]` et le suffixe Sketchfab `_12`. */
function canonical(name) {
  return name.replace(/^.*?mixamorig[:_]?/i, '').replace(/_\d+$/, '');
}

function hashString(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967296; // [0, 1)
}

const bufferCache = new Map();
function fetchBuffer(url) {
  if (!bufferCache.has(url)) bufferCache.set(url, fetchBufferOnce(url));
  return bufferCache.get(url);
}
async function fetchBufferOnce(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} : HTTP ${res.status}`);
  const buf = await res.arrayBuffer();
  // Le serveur de dev Vite renvoie index.html (200) pour un fichier absent.
  const head = new Uint8Array(buf, 0, Math.min(16, buf.byteLength));
  if (head[0] === 0x3c /* '<' */) throw new Error(`${url} : absent`);
  return buf;
}

/** Charge une animation (GLB ou FBX) : { root, clip } ou null si aucun fichier n'est disponible. */
async function loadClipSource(files) {
  for (const entry of files) {
    try {
      const [file, clipName] = entry.split('#'); // « anims.glb#walk » : clip nommé d'un fichier commun
      const buf = await fetchBuffer(BASE + file);
      if (file.toLowerCase().endsWith('.fbx')) {
        const root = new FBXLoader().parse(buf, BASE);
        if (root.animations?.length) return { root, clip: root.animations[0], file: entry };
      } else {
        // une scène par clip : chaque source garde sa propre pose de repos
        const gltf = await new GLTFLoader().parseAsync(buf.slice(0), BASE);
        const clip = clipName ? gltf.animations?.find((a) => a.name === clipName) : gltf.animations?.[0];
        if (clip) return { root: gltf.scene, clip, file: entry };
      }
    } catch {
      /* fichier suivant */
    }
  }
  return null;
}

/** Os de la source (n'importe quel Object3D) indexés par nom canonique Mixamo. */
function indexSource(root) {
  const map = new Map();
  root.traverse((o) => {
    const key = canonical(o.name);
    if (key && !map.has(key)) map.set(key, o);
  });
  return map;
}

const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _m = new THREE.Matrix4();

function worldQuat(o) {
  return o.getWorldQuaternion(new THREE.Quaternion());
}
function worldPos(o) {
  return o.getWorldPosition(new THREE.Vector3());
}

function legLength(get) {
  const up = get('LeftUpLeg'), knee = get('LeftLeg'), foot = get('LeftFoot');
  if (!up || !knee || !foot) return null;
  return worldPos(up).distanceTo(worldPos(knee)) + worldPos(knee).distanceTo(worldPos(foot));
}

/**
 * Prépare un corps : os cibles (clé Mixamo → os), poses de repos en espace « racine du modèle ».
 */
function prepareBody(scene, boneMap) {
  scene.updateMatrixWorld(true);
  const byName = new Map();
  scene.traverse((o) => {
    byName.set(o.name, o);
    const stripped = o.name.replace(/_\d+$/, '');
    if (!byName.has(stripped)) byName.set(stripped, o);
  });
  const bones = new Map(); // clé Mixamo → Object3D cible
  if (boneMap) {
    for (const [key, name] of Object.entries(boneMap)) {
      const b = byName.get(name);
      if (b) bones.set(key, b);
    }
  } else {
    // pas de table : les os du corps portent déjà les noms Mixamo
    scene.traverse((o) => {
      const key = canonical(o.name);
      if (o.isBone && key && !bones.has(key)) bones.set(key, o);
    });
  }
  const rest = new Map();
  for (const [key, b] of bones) rest.set(key, { q: worldQuat(b), p: worldPos(b) });
  // Ordre de parcours (parents avant enfants) de tous les nœuds sous la racine
  const order = [];
  scene.traverse((o) => order.push(o));
  return { scene, bones, rest, order, leg: legLength((k) => bones.get(k)) };
}

/**
 * Retarget d'un clip source sur un corps, échantillonné à 30 i/s.
 * Rotation monde cible = Rsrc(t) · Rsrc_repos⁻¹ · C · Rcible_repos, où C aligne la direction de
 * repos de l'os cible sur celle de l'os source (compense T-pose / A-pose).
 */
function bakeClip(name, source, body, opts) {
  const src = indexSource(source.root);
  source.root.updateMatrixWorld(true);
  const keys = [...body.bones.keys()].filter((k) => src.has(k));
  if (!keys.includes('Hips')) return null;

  const srcRest = new Map(keys.map((k) => [k, { q: worldQuat(src.get(k)), p: worldPos(src.get(k)) }]));
  const srcLeg = legLength((k) => src.get(k));
  const scale = srcLeg && body.leg ? body.leg / srcLeg : 1;

  // Correction de pose de repos, par os
  const offsets = new Map();
  for (const k of keys) {
    const tRest = body.rest.get(k).q;
    const sRest = srcRest.get(k).q;
    let corr = new THREE.Quaternion();
    const child = CHAINS[k];
    if (child && body.rest.has(child) && srcRest.has(child)) {
      const dt = _v.copy(body.rest.get(child).p).sub(body.rest.get(k).p).normalize();
      const ds = _v2.copy(srcRest.get(child).p).sub(srcRest.get(k).p).normalize();
      corr = new THREE.Quaternion().setFromUnitVectors(dt, ds);
    }
    // offset = Rsrc_repos⁻¹ · C · Rcible_repos
    offsets.set(k, sRest.clone().invert().multiply(corr).multiply(tRest));
  }

  const keyByBone = new Map(keys.map((k) => [body.bones.get(k), k]));
  const hips = body.bones.get('Hips');
  const hipsParentInv = new THREE.Matrix4().copy(hips.parent.matrixWorld).invert();
  const tHipsRest = body.rest.get('Hips').p;
  const sHipsRest = srcRest.get('Hips').p;

  const mixer = new THREE.AnimationMixer(source.root);
  const action = mixer.clipAction(source.clip);
  action.play();
  const duration = source.clip.duration;
  const frames = Math.max(2, Math.round(duration * FPS) + 1);
  const times = new Float32Array(frames);
  const quats = new Map(keys.map((k) => [k, new Float32Array(frames * 4)]));
  const hipsPos = new Float32Array(frames * 3);
  const animWorld = new Map();

  for (let f = 0; f < frames; f++) {
    const t = Math.min(duration, f / FPS);
    times[f] = t;
    mixer.setTime(t);
    source.root.updateMatrixWorld(true);

    animWorld.clear();
    for (const o of body.order) {
      const parentQ = o.parent && animWorld.has(o.parent) ? animWorld.get(o.parent) : o.parent ? worldQuat(o.parent) : new THREE.Quaternion();
      const k = keyByBone.get(o);
      if (k) {
        const w = worldQuat(src.get(k)).multiply(offsets.get(k));
        const local = _q.copy(parentQ).invert().multiply(w);
        const arr = quats.get(k);
        // continuité des quaternions (pas de saut q / -q)
        if (f > 0) {
          _q2.fromArray(arr, (f - 1) * 4);
          if (_q2.dot(local) < 0) local.set(-local.x, -local.y, -local.z, -local.w);
        }
        local.toArray(arr, f * 4);
        animWorld.set(o, w);
      } else {
        animWorld.set(o, parentQ.clone().multiply(o.quaternion));
      }
    }

    // Position du bassin : source mise à l'échelle, recalée sur le repos de la cible
    const p = worldPos(src.get('Hips')).sub(sHipsRest).multiplyScalar(scale).add(tHipsRest);
    if (opts.inPlace || opts.centerHips) {
      p.x = tHipsRest.x;
      p.z = tHipsRest.z;
    }
    p.applyMatrix4(hipsParentInv).toArray(hipsPos, f * 3);
  }
  mixer.stopAllAction();
  mixer.uncacheRoot(source.root);

  const tracks = [new THREE.VectorKeyframeTrack(`${hips.name}.position`, times, hipsPos)];
  for (const k of keys) {
    tracks.push(new THREE.QuaternionKeyframeTrack(`${body.bones.get(k).name}.quaternion`, times, quats.get(k)));
  }
  return new THREE.AnimationClip(name, duration, tracks);
}

/* ---------- Matériau « fantôme » ---------- */

const NOISE_GLSL = /* glsl */ `
uniform vec3 uTint;
uniform float uTime;
uniform float uOpacity;
uniform float uBaseY;
uniform float uHeight;
varying vec3 vNpcPos;
float npcHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float npcNoise(vec3 x) {
  vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(npcHash(i), npcHash(i + vec3(1,0,0)), f.x), mix(npcHash(i + vec3(0,1,0)), npcHash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(npcHash(i + vec3(0,0,1)), npcHash(i + vec3(1,0,1)), f.x), mix(npcHash(i + vec3(0,1,1)), npcHash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
`;

/** Apparence des PNJ : 'solid' (texture d'origine, opaque) ou 'ghost' (silhouette translucide teintée). */
const NPC_LOOK = 'solid';

function makeSolidMaterial(tint, map) {
  // Mêmes uniforms que la version fantôme (update / setTint les écrivent), mais inutilisés ici.
  const uniforms = {
    uTint: { value: new THREE.Color(tint) },
    uTime: { value: 0 },
    uBaseY: { value: 0 },
    uHeight: { value: 1.75 },
  };
  const material = new THREE.MeshStandardMaterial({
    color: map ? 0xffffff : tint, // sans texture : la teinte du PNJ sert de couleur
    map: map ?? null,
    roughness: 0.9,
    metalness: 0,
    flatShading: true, // facettes franches : esprit PSX
  });
  return { material, uniforms };
}

function makeGhostMaterial(tint, map) {
  const uniforms = {
    uTint: { value: new THREE.Color(tint) },
    uTime: { value: 0 },
    uOpacity: { value: 0.88 },
    uBaseY: { value: 0 },
    uHeight: { value: 1.75 },
  };
  const material = new THREE.MeshStandardMaterial({
    color: map ? 0xb9bcc8 : 0x14151c, // avec texture : elle transparaît, assombrie par le shader
    map: map ?? null,
    roughness: 0.85,
    metalness: 0,
    flatShading: true, // facettes franches : esprit PSX
    transparent: true,
    opacity: 1,
    depthWrite: true, // pas de faces internes visibles
    side: THREE.FrontSide,
  });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vNpcPos;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvNpcPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${NOISE_GLSL}`)
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `
        {
          vec3 viewDir = normalize(vViewPosition);
          float fres = pow(1.0 - clamp(abs(dot(normal, viewDir)), 0.0, 1.0), 2.6);
          vec3 q = vNpcPos * 4.0 + vec3(0.0, -uTime * 0.7, uTime * 0.2);
          float n = npcNoise(q) * 0.6 + npcNoise(q * 2.3) * 0.4;
          float h = clamp((vNpcPos.y - uBaseY) / uHeight, 0.0, 1.0);
          outgoingLight = outgoingLight * 0.55 + uTint * (0.02 + 0.09 * n * n) + uTint * fres * 1.3;
          float a = uOpacity * (0.82 + 0.3 * (n - 0.5)) + fres * 0.25;
          a *= mix(0.45, 1.0, smoothstep(0.0, 0.3, h)); // les pieds se dissolvent en fumée
          diffuseColor.a = clamp(a, 0.0, 1.0);
        }
        #include <opaque_fragment>`,
      );
  };
  material.customProgramCacheKey = () => 'npc-ghost-v2';
  return { material, uniforms };
}

/* ---------- Bibliothèque ---------- */

let libraryPromise = null;

/**
 * Charge (une seule fois) corps et animations ; renvoie `{ create(npc) }`.
 * `npc` : `{ id, tint: '#rrggbb', body?: id de corps }` (sinon `assign` du manifeste, sinon tiré de l'id).
 */
export function loadNpcCharacterLibrary() {
  libraryPromise ??= loadLibrary();
  return libraryPromise;
}

async function loadLibrary() {
  const manifest = await (await fetch(BASE + 'manifest.json')).json();
  const height = manifest.height ?? 1.75;

  const clipEntries = Object.entries(manifest.clips);
  const sources = await Promise.all(clipEntries.map(([, c]) => loadClipSource(c.files)));
  const loader = new GLTFLoader();

  const bodies = [];
  for (const def of manifest.bodies) {
    let gltf;
    try {
      gltf = await loader.loadAsync(BASE + def.file);
    } catch (err) {
      console.warn(`PNJ : corps « ${def.id} » indisponible`, err);
      continue;
    }
    const body = prepareBody(gltf.scene, manifest.boneMaps?.[def.boneMap] ?? def.boneMap ?? null);
    const clips = {};
    clipEntries.forEach(([name, c], i) => {
      if (!sources[i]) return;
      const clip = bakeClip(name, sources[i], body, c);
      if (clip) clips[name] = clip;
    });

    // Normalisation : hauteur `height`, pieds à y = 0, bassin au-dessus de l'origine
    const box = new THREE.Box3().setFromObject(gltf.scene, true);
    const s = height / (box.max.y - box.min.y);
    const hipsRest = body.rest.get('Hips').p;
    const offset = new THREE.Vector3(-hipsRest.x * s, -box.min.y * s, -hipsRest.z * s);

    // Mesures en pose assise (repère normalisé)
    let sitHeight = 0.45;
    if (clips.sit) {
      const tmp = new THREE.Group();
      tmp.add(gltf.scene);
      gltf.scene.scale.setScalar(s);
      gltf.scene.position.copy(offset);
      const m = new THREE.AnimationMixer(gltf.scene);
      m.clipAction(clips.sit).play();
      m.setTime(0);
      tmp.updateMatrixWorld(true);
      const y = (k) => worldPos(body.bones.get(k)).y;
      // milieu des cuisses, moins la demi-épaisseur de cuisse
      const thigh = (y('LeftUpLeg') + y('LeftLeg') + y('RightUpLeg') + y('RightLeg')) / 4;
      sitHeight = thigh - 0.07 * (height / 1.75);
      m.stopAllAction();
      m.uncacheRoot(gltf.scene);
      tmp.remove(gltf.scene);
      gltf.scene.scale.setScalar(1);
      gltf.scene.position.set(0, 0, 0);
      gltf.scene.updateMatrixWorld(true);
    }
    const headTop = height;
    let map = null;
    gltf.scene.traverse((o) => {
      if (o.isMesh && o.material?.map && !map) map = o.material.map;
    });
    if (map) {
      // esprit PSX : gros pixels, pas de lissage
      map.magFilter = THREE.NearestFilter;
      map.minFilter = THREE.NearestFilter;
      map.generateMipmaps = false;
      map.needsUpdate = true;
    }
    bodies.push({ id: def.id, scene: gltf.scene, clips, s, offset, sitHeight, headTop, map });
    console.info(
      `PNJ : corps « ${def.id} », clips`,
      Object.fromEntries(clipEntries.map(([n], i) => [n, clips[n] ? sources[i].file : 'absent'])),
    );
  }
  if (!bodies.length) throw new Error('PNJ : aucun corps chargé');

  return {
    create(npc) {
      const seed = hashString(String(npc.id ?? Math.random()));
      const wanted = npc.body ?? manifest.assign?.[npc.id];
      const body = bodies.find((b) => b.id === wanted) ?? bodies[Math.floor(seed * bodies.length) % bodies.length];

      const inner = cloneSkinned(body.scene);
      inner.scale.setScalar(body.s);
      inner.position.copy(body.offset);
      const object = new THREE.Group();
      object.name = `npc:${npc.id}`;
      object.add(inner);

      const { material, uniforms } = (NPC_LOOK === 'ghost' ? makeGhostMaterial : makeSolidMaterial)(npc.tint ?? '#9fc7ff', body.map);
      uniforms.uTime.value = seed * 100;
      inner.traverse((o) => {
        if (o.isMesh) {
          o.material = material;
          o.castShadow = false;
          o.receiveShadow = false;
          if (o.isSkinnedMesh) o.frustumCulled = false;
        }
      });

      const mixer = new THREE.AnimationMixer(inner);
      const speed = 0.95 + 0.1 * hashString(`${npc.id}:speed`); // ±5 %
      const actions = {};
      for (const [name, clip] of Object.entries(body.clips)) {
        const a = mixer.clipAction(clip);
        a.setEffectiveTimeScale(speed);
        actions[name] = a;
      }
      let current = null;
      let currentName = null;
      const tmpPos = new THREE.Vector3();

      const api = {
        object,
        headHeight: body.headTop,
        sitHeight: body.sitHeight,
        radius: 0.25,
        /** 'idle' | 'walk' | 'sit' | 'talk' (repli sur 'idle' si le clip manque). */
        play(name, { fade = 0.3 } = {}) {
          let next = actions[name] ? name : 'idle';
          if (!actions[next]) next = Object.keys(actions)[0];
          if (!next || next === currentName) return;
          const action = actions[next];
          action.reset();
          action.time = hashString(`${npc.id}:${next}`) * action.getClip().duration; // désynchronise les PNJ
          action.setEffectiveTimeScale(speed).setEffectiveWeight(1);
          if (current && fade > 0) {
            action.play();
            current.crossFadeTo(action, fade, false);
          } else {
            if (current) current.stop();
            action.play();
          }
          current = action;
          currentName = next;
        },
        get current() {
          return currentName;
        },
        update(dt) {
          mixer.update(dt);
          uniforms.uTime.value += dt;
          object.getWorldPosition(tmpPos);
          uniforms.uBaseY.value = tmpPos.y;
          uniforms.uHeight.value = body.headTop * object.scale.y;
        },
        /** Teinte du liseré (ex. '#ffcc66'). */
        setTint(color) {
          uniforms.uTint.value.set(color);
        },
        dispose() {
          mixer.stopAllAction();
          mixer.uncacheRoot(inner);
          material.dispose();
          object.removeFromParent();
        },
      };
      api.play('idle', { fade: 0 });
      return api;
    },
  };
}
