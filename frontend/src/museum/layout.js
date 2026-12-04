import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createFrame } from './frames.js';
import { createPedestal } from './pedestals.js';

/*
 * Plan en « S », inspiré de l'organisation du Louvre :
 * des pavillons (les salles, 14 × 14 m) reliés par des galeries voûtées façon Grande Galerie
 * (voûte en berceau, verrière zénithale, colonnes jumelées), portes en enfilade, et un hall
 * d'accueil en pierre sous une pyramide de verre (hall Napoléon).
 * Les salles reprennent des décors du Louvre : Salles Rouges (aile Denon, damas rouge),
 * Salle des États (bleu nuit depuis 2019), salles crème à cadres dorés.
 * Le tracé suit le motif Est → Nord → Ouest → Nord → Est… : ajouter une salle prolonge le S.
 *
 * Performance : la géométrie statique (murs, corniches, sols, plafonds, colonnes…) est fusionnée
 * par matériau (≈ un draw call par matériau), et seules les salles ont une lumière ponctuelle.
 */

export const ROOM_SIZE = 14;
const HALF = ROOM_SIZE / 2;
const HEIGHT = 4.5;
const WALL = 0.3;
const DOOR_W = 4;
const DOOR_H = 3.4;
const GAL_LEN = 8;
const GAL_W = 6;
const STEP = ROOM_SIZE + GAL_LEN;

const PATTERN = ['E', 'N', 'W', 'N'];
const DIR = { E: [1, 0], W: [-1, 0], N: [0, -1], S: [0, 1] };
const OPPOSITE = { E: 'W', W: 'E', N: 'S', S: 'N' };
/** Rotation Y d'un objet plaqué sur le mur `side`, face tournée vers l'intérieur de l'espace. */
const FACING = { N: 0, S: Math.PI, W: Math.PI / 2, E: -Math.PI / 2 };

const PEDESTAL_SLOTS = [
  [-3.2, -3.2], [3.2, 3.2], [3.2, -3.2], [-3.2, 3.2], [0, -3.6], [0, 3.6], [-3.6, 0], [3.6, 0],
];

/** Décor de chaque salle (par position dans le parcours ; le hall est toujours en pierre). */
const ROOM_THEMES = ['rouge', 'creme', 'nuit'];

// --- Textures générées (une tuile = `tile` mètres ; les UV sont en mètres, voir uvScale) ---------

function canvasTexture(size, draw, { tile = 1, color = true } = {}) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const tex = new THREE.CanvasTexture(c);
  if (color) tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  tex.userData.tile = tile;
  return tex;
}

/** Parquet « de Versailles » miel, panneaux croisés à lames fines (tuile 1,5 m). */
function parquetTexture() {
  return canvasTexture(512, (ctx, s) => {
    ctx.fillStyle = '#5e4128';
    ctx.fillRect(0, 0, s, s);
    const cell = s / 4;
    const boards = 6;
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 4; x++) {
        const vertical = (x + y) % 2 === 0;
        for (let k = 0; k < boards; k++) {
          const shade = 0.88 + ((x * 7 + y * 3 + k * 5) % 6) * 0.025;
          ctx.fillStyle = `rgb(${176 * shade | 0},${138 * shade | 0},${90 * shade | 0})`;
          const w = cell / boards;
          if (vertical) ctx.fillRect(x * cell + k * w + 1, y * cell + 1, w - 2, cell - 2);
          else ctx.fillRect(x * cell + 1, y * cell + k * w + 1, cell - 2, w - 2);
        }
      }
    }
  }, { tile: 1.5 });
}

/** Pierre beige de Chassagne en grandes dalles à joints fins (hall Napoléon). */
function stoneTexture(tile) {
  return canvasTexture(256, (ctx, s) => {
    ctx.fillStyle = '#d9cbb0';
    ctx.fillRect(0, 0, s, s);
    for (let k = 0; k < 220; k++) {
      ctx.fillStyle = `rgba(${150 + (k % 3) * 20},${130 + (k % 4) * 10},100,0.05)`;
      ctx.fillRect((k * 97) % s, (k * 53) % s, 18 + (k % 5) * 6, 3);
    }
    ctx.strokeStyle = 'rgba(120,100,70,0.35)';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, s - 2, s - 2);
  }, { tile });
}

/** Tenture damassée : fleurons à faible contraste (5 %) sur fond uni. */
function damaskTexture(base) {
  const c = new THREE.Color(base);
  const light = c.clone().lerp(new THREE.Color(0xffffff), 0.05);
  return canvasTexture(256, (ctx, s) => {
    ctx.fillStyle = `#${c.getHexString()}`;
    ctx.fillRect(0, 0, s, s);
    ctx.fillStyle = `#${light.getHexString()}`;
    const fleuron = (x, y, r) => {
      ctx.beginPath();
      for (let a = 0; a < 4; a++) {
        const ang = (a * Math.PI) / 2;
        ctx.ellipse(x + Math.cos(ang) * r * 0.55, y + Math.sin(ang) * r * 0.55, r * 0.45, r * 0.2, ang, 0, Math.PI * 2);
      }
      ctx.fill();
    };
    fleuron(s / 2, s / 2, s * 0.22);
    for (const [x, y] of [[0, 0], [s, 0], [0, s], [s, s]]) fleuron(x, y, s * 0.12);
  }, { tile: 0.9 });
}

/** Plafond à caissons (tuile 2 m) : caissons ombrés, filets dorés. */
function cofferTexture(field, rib) {
  return canvasTexture(256, (ctx, s) => {
    ctx.fillStyle = rib;
    ctx.fillRect(0, 0, s, s);
    const m = s * 0.1;
    for (let i = 0; i < 4; i++) {
      const inset = m + i * s * 0.035;
      ctx.fillStyle = i === 0 ? '#c8a24a' : field;
      ctx.globalAlpha = i === 0 ? 1 : 0.55 + i * 0.15;
      ctx.fillRect(inset, inset, s - inset * 2, s - inset * 2);
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#c8a24a';
    ctx.beginPath();
    ctx.arc(s / 2, s / 2, s * 0.06, 0, Math.PI * 2);
    ctx.fill();
  }, { tile: 2 });
}

/** Voûte de la Grande Galerie déroulée : caissons de part et d'autre d'une verrière centrale. */
function vaultTextures() {
  const W = 1024;
  const H = 256;
  const draw = (emissive) => {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');
    ctx.fillStyle = emissive ? '#000' : '#eadfc8';
    ctx.fillRect(0, 0, W, H);
    const cols = 10;
    for (let i = 0; i < cols; i++) {
      const x = (i * W) / cols;
      if (!emissive) {
        ctx.fillStyle = '#d7c8a8';
        ctx.fillRect(x + 12, 14, W / cols - 24, H - 28);
        ctx.strokeStyle = '#c8a24a';
        ctx.lineWidth = 3;
        ctx.strokeRect(x + 12, 14, W / cols - 24, H - 28);
      }
    }
    // Verrière zénithale au milieu de l'arc
    ctx.fillStyle = emissive ? '#ffffff' : '#dfe9ff';
    ctx.fillRect(W * 0.4, 0, W * 0.2, H);
    ctx.fillStyle = emissive ? '#000' : '#8a8f99';
    for (let y = 0; y < H; y += H / 4) ctx.fillRect(W * 0.4, y, W * 0.2, 4);
    ctx.fillRect(W / 2 - 2, 0, 4, H);
    const tex = new THREE.CanvasTexture(c);
    if (!emissive) tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(1, GAL_LEN / 2);
    tex.anisotropy = 4;
    return tex;
  };
  return { map: draw(false), emissiveMap: draw(true) };
}

function radialShadowTexture() {
  return canvasTexture(128, (ctx, s) => {
    const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    g.addColorStop(0, 'rgba(0,0,0,0.45)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s, s);
  });
}

function textPanel(lines, { width = 1024, height = 256, bg = 'rgba(0,0,0,0)', color = '#222', fonts = [], border } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);
  if (border) {
    ctx.strokeStyle = border;
    ctx.lineWidth = 10;
    ctx.strokeRect(14, 14, width - 28, height - 28);
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const total = lines.reduce((s, _, i) => s + (fonts[i]?.size ?? 48) * 1.35, 0);
  let y = (height - total) / 2;
  lines.forEach((line, i) => {
    const f = fonts[i] ?? { size: 48, weight: 'bold' };
    ctx.font = `${f.weight ?? 'normal'} ${f.size}px system-ui, "Segoe UI", sans-serif`;
    ctx.fillStyle = f.color ?? color;
    y += f.size * 0.675;
    ctx.fillText(line, width / 2, y);
    y += f.size * 0.675;
  });
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function wrap(text, max) {
  const out = [];
  let line = '';
  for (const w of text.split(' ')) {
    if ((line + ' ' + w).trim().length > max) {
      out.push(line);
      line = w;
    } else line = (line + ' ' + w).trim();
  }
  if (line) out.push(line);
  return out;
}

/** UV d'une boîte en mètres / tuile (la texture se répète au lieu de s'étirer). */
function uvBox(geo, sx, sy, sz, tile) {
  const uv = geo.attributes.uv;
  const dims = [[sz, sy], [sz, sy], [sx, sz], [sx, sz], [sx, sy], [sx, sy]];
  for (let face = 0; face < 6; face++) {
    for (let v = 0; v < 4; v++) {
      const i = face * 4 + v;
      uv.setXY(i, (uv.getX(i) * dims[face][0]) / tile, (uv.getY(i) * dims[face][1]) / tile);
    }
  }
  return geo;
}

function uvPlane(geo, sx, sy, tile) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * sx) / tile, (uv.getY(i) * sy) / tile);
  return geo;
}

// --- Construction ----------------------------------------------------------------

/**
 * Construit le musée. Renvoie les colliders (AABB 2D), les œuvres interactives,
 * les fonctions d'animation et le point de départ.
 */
export function buildMuseum(scene, data, { modelLibrary } = {}) {
  const rooms = [...data.rooms].sort((a, b) => a.order - b.order);
  const n = rooms.length;
  const colliders = [];
  const interactables = []; // { artwork, root, item, spot }
  const updaters = [];
  // Pour les PNJ : sols praticables (rectangles), banquettes (places assises).
  const floors = []; // { minX, maxX, minZ, maxZ, room }
  const benches = []; // { x, z, rot, room, seats: [{ x, z, yaw }] }

  // --- Matériaux partagés ---
  const tileOf = (mat) => mat.map?.userData.tile ?? 1;
  const parquetMat = new THREE.MeshStandardMaterial({ map: parquetTexture(), roughness: 0.55 });
  const stoneFloorMat = new THREE.MeshStandardMaterial({ map: stoneTexture(1.2), roughness: 0.6 });
  const stoneWallMat = new THREE.MeshStandardMaterial({ map: stoneTexture(1.0), roughness: 0.75 });
  const galleryWallMat = new THREE.MeshStandardMaterial({ color: 0xf1e9da, roughness: 0.85 });
  const wallMats = {
    pierre: stoneWallMat,
    rouge: new THREE.MeshStandardMaterial({ map: damaskTexture('#7a1f1f'), roughness: 0.9 }),
    nuit: new THREE.MeshStandardMaterial({ map: damaskTexture('#1f2a44'), roughness: 0.9 }),
    creme: new THREE.MeshStandardMaterial({ map: damaskTexture('#e9dfc9'), roughness: 0.9 }),
  };
  const ceilingMat = (field, rib) => {
    const map = cofferTexture(field, rib);
    // Légère émission chaude : le plafond ne tombe pas dans le gris.
    return new THREE.MeshStandardMaterial({ map, emissiveMap: map, emissive: 0xffffff, emissiveIntensity: 0.18, roughness: 0.9 });
  };
  const ceilingMats = {
    pierre: ceilingMat('#d3c4a6', '#e6dbc4'),
    rouge: ceilingMat('#e3d5b6', '#f1e7d2'),
    nuit: ceilingMat('#dccdaa', '#efe5cf'),
    creme: ceilingMat('#e3d5b6', '#f1e7d2'),
  };
  const goldMat = new THREE.MeshStandardMaterial({ color: 0xc9a040, metalness: 1, roughness: 0.35 });
  const creamMat = new THREE.MeshStandardMaterial({ color: 0xefe6d4, roughness: 0.8 });
  const baseboardMat = new THREE.MeshStandardMaterial({ color: 0x3b2a20, roughness: 0.6 });
  const columnMat = new THREE.MeshStandardMaterial({ color: 0xeee6d6, roughness: 0.45 });
  const velvetMats = {
    rouge: new THREE.MeshStandardMaterial({ color: 0x23324a, roughness: 1 }),
    autre: new THREE.MeshStandardMaterial({ color: 0x6b1e24, roughness: 1 }),
  };
  const ropeMat = new THREE.MeshStandardMaterial({ color: 0x8a1622, roughness: 0.9 });
  const shadowMat = new THREE.MeshBasicMaterial({ map: radialShadowTexture(), transparent: true, depthWrite: false });

  scene.add(new THREE.HemisphereLight(0xfff6e8, 0x6a5a48, 1.3));

  // --- Géométrie statique fusionnée par matériau ---
  const batches = new Map();
  const addStatic = (geo, mat, x = 0, y = 0, z = 0, rotY = 0) => {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    if (rotY) g.rotateY(rotY);
    g.translate(x, y, z);
    if (!batches.has(mat)) batches.set(mat, []);
    batches.get(mat).push(g);
  };

  const addBox = (cx, cy, cz, sx, sy, sz, mat, collide = true) => {
    addStatic(uvBox(new THREE.BoxGeometry(sx, sy, sz), sx, sy, sz, tileOf(mat)), mat, cx, cy, cz);
    if (collide && cy - sy / 2 < 1.8) {
      // kind 'wall' : obstacle opaque (bloque aussi le regard des PNJ).
      colliders.push({ minX: cx - sx / 2, maxX: cx + sx / 2, minZ: cz - sz / 2, maxZ: cz + sz / 2, kind: 'wall' });
    }
  };

  /** Mur d'un côté d'un espace rectangulaire ; `opening` : null (plein), 'open' (rien) ou largeur de porte. */
  const addSideWall = (cx, cz, hx, hz, side, opening, mat, overlap = WALL) => {
    if (opening === 'open') return;
    const horizontal = side === 'N' || side === 'S';
    // `overlap` : les murs de salle se recouvrent aux angles ; ceux des galeries s'arrêtent dans
    // l'épaisseur du mur de salle (sinon leur tranche affleure côté salle et scintille).
    const len = (horizontal ? hx : hz) * 2 + overlap;
    const wx = horizontal ? cx : cx + (side === 'E' ? hx : -hx);
    const wz = horizontal ? cz + (side === 'S' ? hz : -hz) : cz;
    const seg = (offset, length, sy = HEIGHT, cy = HEIGHT / 2) =>
      horizontal
        ? addBox(wx + offset, cy, wz, length, sy, WALL, mat)
        : addBox(wx, cy, wz + offset, WALL, sy, length, mat);
    if (!opening) {
      seg(0, len);
      return;
    }
    const segLen = (len - opening) / 2;
    seg(-(opening / 2 + segLen / 2), segLen);
    seg(opening / 2 + segLen / 2, segLen);
    seg(0, opening, HEIGHT - DOOR_H, DOOR_H + (HEIGHT - DOOR_H) / 2);
  };

  const addPlane = (cx, y, cz, sx, sz, mat, facingDown = false) => {
    const geo = uvPlane(new THREE.PlaneGeometry(sx, sz), sx, sz, tileOf(mat));
    geo.rotateX(facingDown ? Math.PI / 2 : -Math.PI / 2);
    addStatic(geo, mat, cx, y, cz);
  };

  /** Plinthe sombre + corniche dorée le long des murs intérieurs d'une salle (coupées aux portes). */
  const addMoldings = (cx, cz, doors) => {
    for (const side of ['N', 'S', 'E', 'W']) {
      const horizontal = side === 'N' || side === 'S';
      const segLen = (ROOM_SIZE - DOOR_W) / 2;
      const pieces = doors.has(side)
        ? [[-(DOOR_W / 2 + segLen / 2), segLen], [DOOR_W / 2 + segLen / 2, segLen]]
        : [[0, ROOM_SIZE]];
      // [hauteur du centre, hauteur, saillie, matériau, coupée aux portes]
      const profile = [
        [0.11, 0.22, 0.05, baseboardMat, true],
        [HEIGHT - 0.09, 0.18, 0.14, goldMat, false],
        [HEIGHT - 0.28, 0.2, 0.08, creamMat, false],
        [HEIGHT - 0.4, 0.04, 0.1, goldMat, false],
      ];
      for (const [y, h, depth, mat, cut] of profile) {
        const inset = HALF - WALL / 2 - depth / 2;
        const px = horizontal ? cx : cx + (side === 'E' ? inset : -inset);
        const pz = horizontal ? cz + (side === 'S' ? inset : -inset) : cz;
        for (const [off, len] of cut ? pieces : [[0, ROOM_SIZE]]) {
          addBox(
            px + (horizontal ? off : 0), y, pz + (horizontal ? 0 : off),
            horizontal ? len : depth, h, horizontal ? depth : len, mat, false,
          );
        }
      }
    }
  };

  // --- Placement des salles le long du S ---
  const centers = [];
  const exits = [];
  let x = 0;
  let z = 0;
  for (let i = 0; i < n; i++) {
    centers.push([x, z]);
    if (i < n - 1) {
      const d = PATTERN[i % PATTERN.length];
      exits.push(d);
      x += DIR[d][0] * STEP;
      z += DIR[d][1] * STEP;
    }
  }

  // --- Galeries entre les salles : la Grande Galerie en miniature ---
  const vault = vaultTextures();
  const vaultMat = new THREE.MeshStandardMaterial({
    map: vault.map, emissiveMap: vault.emissiveMap, emissive: 0xe8f0ff, emissiveIntensity: 1.1,
    roughness: 0.9, side: THREE.BackSide,
  });
  const vaultGeo = new THREE.CylinderGeometry(GAL_W / 2, GAL_W / 2, GAL_LEN, 24, 1, true, 0, Math.PI).rotateZ(Math.PI / 2);
  const tympanGeo = new THREE.CircleGeometry(GAL_W / 2, 24, 0, Math.PI);
  const shaftGeo = new THREE.CylinderGeometry(0.2, 0.23, HEIGHT - 0.5, 16);
  const plinthGeo = new THREE.BoxGeometry(0.56, 0.3, 0.56);
  const capitalGeo = new THREE.BoxGeometry(0.6, 0.22, 0.6);

  exits.forEach((d, i) => {
    const [rx, rz] = centers[i];
    const [dx, dz] = DIR[d];
    const gx = rx + dx * (HALF + GAL_LEN / 2);
    const gz = rz + dz * (HALF + GAL_LEN / 2);
    const alongX = dx !== 0;
    const hx = (alongX ? GAL_LEN : GAL_W) / 2;
    const hz = (alongX ? GAL_W : GAL_LEN) / 2;
    const nextColor = new THREE.Color(rooms[i + 1].color);

    for (const side of ['N', 'S', 'E', 'W']) {
      const isEnd = alongX ? side === 'E' || side === 'W' : side === 'N' || side === 'S';
      addSideWall(gx, gz, hx, hz, side, isEnd ? 'open' : null, galleryWallMat, 0);
    }
    addPlane(gx, 0, gz, hx * 2, hz * 2, parquetMat);
    floors.push({ minX: gx - hx, maxX: gx + hx, minZ: gz - hz, maxZ: gz + hz, room: null });

    // Voûte en berceau avec verrière, et tympans qui la ferment aux deux bouts
    addStatic(vaultGeo, vaultMat, gx, HEIGHT, gz, alongX ? 0 : Math.PI / 2);
    for (const s of [-1, 1]) {
      const t = tympanGeo.clone();
      if (alongX) t.rotateY(s > 0 ? -Math.PI / 2 : Math.PI / 2);
      else if (s > 0) t.rotateY(Math.PI);
      addStatic(t, galleryWallMat, gx + (alongX ? s * hx : 0), HEIGHT, gz + (alongX ? 0 : s * hz));
    }
    // Cordon doré à la naissance de la voûte
    for (const s of [-1, 1]) {
      const off = s * (GAL_W / 2 - 0.08);
      addBox(gx + (alongX ? 0 : off), HEIGHT - 0.06, gz + (alongX ? off : 0), alongX ? GAL_LEN : 0.16, 0.12, alongX ? 0.16 : GAL_LEN, goldMat, false);
    }

    // Colonnes jumelées (serlienne) de part et d'autre
    for (const t of [-GAL_LEN / 4, GAL_LEN / 4]) {
      for (const s of [-1, 1]) {
        for (const pair of [-0.36, 0.36]) {
          const along = t + pair;
          const px = alongX ? gx + along : gx + s * (GAL_W / 2 - 0.55);
          const pz = alongX ? gz + s * (GAL_W / 2 - 0.55) : gz + along;
          addStatic(plinthGeo, columnMat, px, 0.15, pz);
          addStatic(shaftGeo, columnMat, px, 0.3 + (HEIGHT - 0.5) / 2, pz);
          addStatic(capitalGeo, goldMat, px, HEIGHT - 0.11, pz);
        }
        const px = alongX ? gx + t : gx + s * (GAL_W / 2 - 0.55);
        const pz = alongX ? gz + s * (GAL_W / 2 - 0.55) : gz + t;
        const ex = alongX ? 0.66 : 0.3;
        const ez = alongX ? 0.3 : 0.66;
        colliders.push({ minX: px - ex, maxX: px + ex, minZ: pz - ez, maxZ: pz + ez });
      }
    }

    // Tapis de la couleur de la salle suivante (repère de parcours)
    const runner = new THREE.Mesh(
      new THREE.PlaneGeometry(alongX ? GAL_LEN : 1.8, alongX ? 1.8 : GAL_LEN),
      new THREE.MeshStandardMaterial({ color: nextColor.clone().multiplyScalar(0.55), roughness: 0.95 }),
    );
    runner.rotation.x = -Math.PI / 2;
    runner.position.set(gx, 0.01, gz);
    scene.add(runner);
  });

  // --- Pavillons (salles) ---
  const benchGeo = new THREE.BoxGeometry(1.7, 0.18, 0.55);
  const benchLegGeo = new THREE.CylinderGeometry(0.035, 0.03, 0.34, 8);
  const postGeo = new THREE.CylinderGeometry(0.035, 0.035, 0.95, 10);
  const postBaseGeo = new THREE.CylinderGeometry(0.16, 0.18, 0.04, 16);
  const postTopGeo = new THREE.SphereGeometry(0.06, 12, 8);
  const shadowGeo = new THREE.PlaneGeometry(1.7, 1.7).rotateX(-Math.PI / 2);

  rooms.forEach((room, i) => {
    const [cx, cz] = centers[i];
    const roomColor = new THREE.Color(room.color);
    const theme = i === 0 ? 'pierre' : ROOM_THEMES[(i - 1) % ROOM_THEMES.length];
    const doors = new Set();
    if (i < n - 1) doors.add(exits[i]);
    if (i > 0) doors.add(OPPOSITE[exits[i - 1]]);

    for (const side of ['N', 'S', 'E', 'W']) {
      addSideWall(cx, cz, HALF, HALF, side, doors.has(side) ? DOOR_W : null, wallMats[theme]);
    }
    addPlane(cx, 0, cz, ROOM_SIZE, ROOM_SIZE, theme === 'pierre' ? stoneFloorMat : parquetMat);
    floors.push({ minX: cx - HALF, maxX: cx + HALF, minZ: cz - HALF, maxZ: cz + HALF, room: room.id });
    addMoldings(cx, cz, doors);

    // Plafond à caissons (le hall a une ouverture sous la pyramide)
    const ceil = ceilingMats[theme];
    if (i === 0) {
      const hole = 6;
      const band = (ROOM_SIZE - hole) / 2;
      addPlane(cx, HEIGHT, cz - (hole / 2 + band / 2), ROOM_SIZE, band, ceil, true);
      addPlane(cx, HEIGHT, cz + (hole / 2 + band / 2), ROOM_SIZE, band, ceil, true);
      addPlane(cx - (hole / 2 + band / 2), HEIGHT, cz, band, hole, ceil, true);
      addPlane(cx + (hole / 2 + band / 2), HEIGHT, cz, band, hole, ceil, true);
      addPyramid(scene, cx, cz, hole);
    } else {
      addPlane(cx, HEIGHT, cz, ROOM_SIZE, ROOM_SIZE, ceil, true);
    }

    // Panneau du nom de la salle : sur le mur que l'on voit en entrant (texte clair sur fond sombre)
    const signSide = i === 0 ? exits[0] ?? 'E' : exits[i - 1];
    const signBg = roomColor.clone().multiplyScalar(0.45);
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(4.2, 1.05),
      new THREE.MeshBasicMaterial({
        map: textPanel([room.name, `Salle ${i + 1} / ${n}`], {
          bg: `#${signBg.getHexString()}`, color: '#f4ead5', border: '#c9a040',
          fonts: [{ size: 64, weight: 'bold' }, { size: 36 }],
        }),
      }),
    );
    placeOnWall(sign, cx, cz, signSide, 0, DOOR_H + (HEIGHT - DOOR_H) / 2 - 0.08, 0.03);
    scene.add(sign);

    // Une seule lumière par salle (chaque lumière coûte sur tous les shaders) ; plus forte
    // dans les salles aux murs sombres.
    const dark = theme === 'rouge' || theme === 'nuit';
    const light = new THREE.PointLight(0xffe2b8, dark ? 60 : 42, 0, 2);
    light.position.set(cx, HEIGHT - 0.4, cz);
    scene.add(light);

    // --- Œuvres : tableaux sur les murs, stèles au centre ---
    const reserved = new Set(i === 0 ? [OPPOSITE[signSide]] : []); // mur du panneau d'intro
    const fullSides = ['N', 'S', 'E', 'W'].filter((s) => !doors.has(s) && !reserved.has(s));
    const doorSides = ['N', 'S', 'E', 'W'].filter((s) => doors.has(s));
    const frameSlots = [];
    for (const off of [0, -4.2, 4.2]) fullSides.forEach((s) => frameSlots.push({ side: s, off }));
    for (const off of [-4.6, 4.6]) doorSides.forEach((s) => frameSlots.push({ side: s, off }));

    // Les stèles évitent le passage porte → centre → porte.
    const doorPoints = [...doors].map((s) => [DIR[s][0] * HALF, DIR[s][1] * HALF]);
    const pedSlots = PEDESTAL_SLOTS.filter(([px, pz]) =>
      doorPoints.every(([dx, dz]) => distToSegment(px, pz, 0, 0, dx, dz) > 2.2),
    );

    let f = 0;
    let p = 0;
    for (const artwork of data.artworks.filter((a) => a.room === room.id)) {
      if (artwork.kind === 'frame' && f < frameSlots.length) {
        const { side, off } = frameSlots[f++];
        const frame = createFrame(artwork);
        placeOnWall(frame.group, cx, cz, side, off, 2.0, 0.08);
        frame.setBase();
        scene.add(frame.group);
        // Le premier tableau de la salle est le « chef-d'œuvre » : potelets et cordon devant.
        const roped = f === 1 && i > 0;
        if (roped) addStanchions(cx, cz, side, off);
        // Point d'observation (PNJ) : devant le tableau, derrière le cordon s'il y en a un.
        const ry = frame.group.rotation.y;
        const back = roped ? 2.1 : 1.8;
        const spot = { x: frame.group.position.x + Math.sin(ry) * back, z: frame.group.position.z + Math.cos(ry) * back };
        interactables.push({ artwork, root: frame.group, item: frame, spot, room: room.id });
      } else if (p < pedSlots.length) {
        const [px, pz] = pedSlots[p++];
        const ped = createPedestal(artwork, modelLibrary);
        ped.group.position.set(cx + px, 0, cz + pz);
        scene.add(ped.group);
        addStatic(shadowGeo, shadowMat, cx + px, 0.006, cz + pz);
        colliders.push({ minX: cx + px - 0.55, maxX: cx + px + 0.55, minZ: cz + pz - 0.55, maxZ: cz + pz + 0.55 });
        // Point d'observation : entre la stèle et le centre de la salle.
        const len = Math.hypot(px, pz) || 1;
        const spot = { x: cx + px - (px / len) * 1.5, z: cz + pz - (pz / len) * 1.5 };
        interactables.push({ artwork, root: ped.group, item: ped, spot, room: room.id });
      }
    }

    // Banquette de velours sur un emplacement de stèle resté libre
    if (i > 0 && p < pedSlots.length) {
      const [bx, bz] = pedSlots[p];
      const velvet = theme === 'rouge' ? velvetMats.rouge : velvetMats.autre;
      const rot = Math.abs(bx) > Math.abs(bz) ? Math.PI / 2 : 0;
      addStatic(benchGeo, velvet, cx + bx, 0.43, cz + bz, rot);
      for (const [lx, lz] of [[-0.75, -0.2], [0.75, -0.2], [-0.75, 0.2], [0.75, 0.2]]) {
        const [wx, wz] = rot ? [lz, lx] : [lx, lz];
        addStatic(benchLegGeo, goldMat, cx + bx + wx, 0.17, cz + bz + wz);
      }
      addStatic(shadowGeo, shadowMat, cx + bx, 0.006, cz + bz);
      const [ex, ez] = rot ? [0.35, 0.95] : [0.95, 0.35];
      colliders.push({ minX: cx + bx - ex, maxX: cx + bx + ex, minZ: cz + bz - ez, maxZ: cz + bz + ez });
      // Deux places de chaque côté de la banquette : (x, z) = assise, yaw = regard vers l'extérieur.
      const seats = [];
      for (const along of [-0.42, 0.42]) {
        for (const side of [-1, 1]) {
          const [ax, az] = rot ? [0, along] : [along, 0];
          const [nx, nz] = rot ? [side, 0] : [0, side];
          seats.push({ x: cx + bx + ax + nx * 0.12, z: cz + bz + az + nz * 0.12, yaw: Math.atan2(nx, nz), nx, nz });
        }
      }
      benches.push({ x: cx + bx, z: cz + bz, rot, room: room.id, seatHeight: 0.52, seats });
    }

    // Panneau d'introduction dans le hall
    if (i === 0) {
      const intro = data.museum;
      const introLines = [intro.name, intro.tagline, '', ...wrap(intro.intro, 62)];
      const panel = new THREE.Mesh(
        new THREE.PlaneGeometry(6, 3),
        new THREE.MeshBasicMaterial({
          map: textPanel(introLines, {
            width: 1600, height: 800, bg: '#1d1a3a', color: '#f4f1ea', border: '#c9a040',
            fonts: [
              { size: 84, weight: 'bold', color: '#e3c15a' },
              { size: 52, weight: 'bold' },
              { size: 24 },
              ...introLines.slice(3).map(() => ({ size: 40 })),
            ],
          }),
        }),
      );
      placeOnWall(panel, cx, cz, OPPOSITE[signSide], 0, 2.1, 0.03);
      scene.add(panel);
    }
  });

  /** Potelets en laiton et cordon de velours devant un tableau (avec collider). */
  function addStanchions(cx, cz, side, off) {
    const dist = 1.1; // distance au mur
    const halfSpan = 1.3;
    const d = HALF - WALL / 2 - dist;
    // Repère du mur : u = le long du mur, n = vers l'intérieur (voir placeOnWall)
    const toWorld = (u) => ({
      N: [cx + off + u, cz - d],
      S: [cx - off - u, cz + d],
      W: [cx - d, cz - off - u],
      E: [cx + d, cz + off + u],
    }[side]);
    const ends = [toWorld(-halfSpan), toWorld(halfSpan)];
    for (const [px, pz] of ends) {
      addStatic(postBaseGeo, goldMat, px, 0.02, pz);
      addStatic(postGeo, goldMat, px, 0.5, pz);
      addStatic(postTopGeo, goldMat, px, 0.98, pz);
    }
    const [a, b] = ends;
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(a[0], 0.9, a[1]),
      new THREE.Vector3((a[0] + b[0]) / 2, 0.68, (a[1] + b[1]) / 2),
      new THREE.Vector3(b[0], 0.9, b[1]),
    ]);
    addStatic(new THREE.TubeGeometry(curve, 16, 0.025, 6), ropeMat);
    colliders.push({
      minX: Math.min(a[0], b[0]) - 0.15, maxX: Math.max(a[0], b[0]) + 0.15,
      minZ: Math.min(a[1], b[1]) - 0.15, maxZ: Math.max(a[1], b[1]) + 0.15,
    });
  }

  // Fusion : un maillage (un draw call) par matériau statique.
  for (const [mat, geos] of batches) {
    const mesh = new THREE.Mesh(mergeGeometries(geos), mat);
    if (mat === shadowMat) mesh.renderOrder = 1;
    scene.add(mesh);
    geos.forEach((g) => g.dispose());
  }

  interactables.forEach((it) => updaters.push((t, dt) => it.item.update(t, dt)));

  const [sx, sz] = centers[0];
  const firstDir = DIR[exits[0] ?? 'E'];
  return {
    colliders,
    interactables,
    updaters,
    floors,
    benches,
    spawn: {
      position: new THREE.Vector3(sx - firstDir[0] * 3.5, 1.65, sz - firstDir[1] * 3.5),
      yaw: Math.atan2(-firstDir[0], -firstDir[1]),
    },
  };
}

/** Plaque un objet sur la face intérieure d'un mur de la salle centrée en (cx, cz). */
function placeOnWall(obj, cx, cz, side, offset, y, gap) {
  const d = HALF - WALL / 2 - gap;
  const pos = {
    N: [cx + offset, cz - d],
    S: [cx - offset, cz + d],
    W: [cx - d, cz - offset],
    E: [cx + d, cz + offset],
  }[side];
  obj.position.set(pos[0], y, pos[1]);
  obj.rotation.y = FACING[side];
}

function distToSegment(px, pz, ax, az, bx, bz) {
  const vx = bx - ax;
  const vz = bz - az;
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (pz - az) * vz) / (vx * vx + vz * vz)));
  return Math.hypot(px - (ax + t * vx), pz - (az + t * vz));
}

/** Pyramide de verre (treillis en losanges façon Pei) au-dessus du hall + ciel étoilé. */
function addPyramid(scene, cx, cz, base) {
  const h = 3.4;
  const geo = new THREE.ConeGeometry(base / Math.SQRT2, h, 4, 1, true);
  geo.rotateY(Math.PI / 4);
  const glass = new THREE.Mesh(
    geo,
    new THREE.MeshStandardMaterial({
      color: 0xc8dcff, transparent: true, opacity: 0.1, roughness: 0.02, metalness: 0.5,
      side: THREE.DoubleSide, depthWrite: false,
    }),
  );
  glass.position.set(cx, HEIGHT + h / 2, cz);
  scene.add(glass);

  // Armature : arêtes + parallèles aux deux arêtes de chaque face → losanges
  const lines = [];
  const apex = new THREE.Vector3(cx, HEIGHT + h, cz);
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(
    ([a, b]) => new THREE.Vector3(cx + (a * base) / 2, HEIGHT, cz + (b * base) / 2),
  );
  const N = 8;
  const point = (c0, c1, u, v) =>
    // u le long de la base, v vers le sommet (u + v ≤ 1)
    new THREE.Vector3()
      .addScaledVector(c0, 1 - u - v)
      .addScaledVector(c1, u)
      .addScaledVector(apex, v);
  for (let k = 0; k < 4; k++) {
    const c0 = corners[k];
    const c1 = corners[(k + 1) % 4];
    lines.push(c0, apex, c0, c1);
    for (let s = 1; s < N; s++) {
      const t = s / N;
      // parallèle à l'arête c1 → sommet, et parallèle à l'arête c0 → sommet
      lines.push(point(c0, c1, t, 0), point(c0, c1, 0, t));
      lines.push(point(c0, c1, t, 0), point(c0, c1, t, 1 - t));
    }
  }
  const frame = new THREE.LineSegments(
    new THREE.BufferGeometry().setFromPoints(lines),
    new THREE.LineBasicMaterial({ color: 0x9aa3b5 }),
  );
  scene.add(frame);

  // Étoiles
  const stars = [];
  for (let k = 0; k < 500; k++) {
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.random() * Math.PI * 0.42;
    const r = 80;
    stars.push(cx + r * Math.sin(phi) * Math.cos(theta), HEIGHT + r * Math.cos(phi), cz + r * Math.sin(phi) * Math.sin(theta));
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.Float32BufferAttribute(stars, 3));
  scene.add(new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xffffff, size: 0.35, fog: false })));
}
