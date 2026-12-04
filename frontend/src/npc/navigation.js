/**
 * Grille de navigation des PNJ (construite une fois) + A* à la demande + lissage du chemin.
 *
 * Une case est praticable si son centre est sur un sol (salle ou galerie) et hors de tous les
 * obstacles (colliders AABB du musée) gonflés du rayon du PNJ.
 */

const SQRT2 = Math.SQRT2;
const NEIGHBORS = [
  [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
  [1, 1, SQRT2], [1, -1, SQRT2], [-1, 1, SQRT2], [-1, -1, SQRT2],
];

/** Tas binaire minimal (indices de cases, triés par score f). */
class MinHeap {
  constructor() {
    this.items = [];
    this.keys = [];
  }
  get size() {
    return this.items.length;
  }
  push(item, key) {
    const { items, keys } = this;
    let i = items.length;
    items.push(item);
    keys.push(key);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (keys[p] <= key) break;
      items[i] = items[p];
      keys[i] = keys[p];
      i = p;
    }
    items[i] = item;
    keys[i] = key;
  }
  pop() {
    const { items, keys } = this;
    const top = items[0];
    const lastItem = items.pop();
    const lastKey = keys.pop();
    const n = items.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        if (l >= n) break;
        const r = l + 1;
        const c = r < n && keys[r] < keys[l] ? r : l;
        if (keys[c] >= lastKey) break;
        items[i] = items[c];
        keys[i] = keys[c];
        i = c;
      }
      items[i] = lastItem;
      keys[i] = lastKey;
    }
    return top;
  }
}

export function createNavGrid({ floors, colliders, radius = 0.3, cell = 0.4 }) {
  const minX = Math.min(...floors.map((f) => f.minX)) - cell;
  const maxX = Math.max(...floors.map((f) => f.maxX)) + cell;
  const minZ = Math.min(...floors.map((f) => f.minZ)) - cell;
  const maxZ = Math.max(...floors.map((f) => f.maxZ)) + cell;
  const w = Math.ceil((maxX - minX) / cell);
  const h = Math.ceil((maxZ - minZ) / cell);
  const walkable = new Uint8Array(w * h);

  const cx = (i) => minX + (i + 0.5) * cell;
  const cz = (j) => minZ + (j + 0.5) * cell;

  // Sols praticables
  for (const f of floors) {
    const i0 = Math.max(0, Math.ceil((f.minX - minX) / cell - 0.5));
    const i1 = Math.min(w - 1, Math.floor((f.maxX - minX) / cell - 0.5));
    const j0 = Math.max(0, Math.ceil((f.minZ - minZ) / cell - 0.5));
    const j1 = Math.min(h - 1, Math.floor((f.maxZ - minZ) / cell - 0.5));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) walkable[j * w + i] = 1;
  }
  // Obstacles gonflés du rayon du PNJ
  for (const c of colliders) {
    const i0 = Math.max(0, Math.floor((c.minX - radius - minX) / cell - 0.5));
    const i1 = Math.min(w - 1, Math.ceil((c.maxX + radius - minX) / cell - 0.5));
    const j0 = Math.max(0, Math.floor((c.minZ - radius - minZ) / cell - 0.5));
    const j1 = Math.min(h - 1, Math.ceil((c.maxZ + radius - minZ) / cell - 0.5));
    for (let j = j0; j <= j1; j++) {
      const z = cz(j);
      if (z <= c.minZ - radius || z >= c.maxZ + radius) continue;
      for (let i = i0; i <= i1; i++) {
        const x = cx(i);
        if (x > c.minX - radius && x < c.maxX + radius) walkable[j * w + i] = 0;
      }
    }
  }

  const toCell = (x, z) => [Math.floor((x - minX) / cell), Math.floor((z - minZ) / cell)];
  const inside = (i, j) => i >= 0 && j >= 0 && i < w && j < h;
  const isWalkableCell = (i, j) => inside(i, j) && walkable[j * w + i] === 1;

  function isWalkable(x, z) {
    const [i, j] = toCell(x, z);
    return isWalkableCell(i, j);
  }

  /** Case praticable la plus proche (recherche en anneaux), ou null. */
  function nearestWalkable(x, z, maxRings = 8) {
    const [i0, j0] = toCell(x, z);
    if (isWalkableCell(i0, j0)) return [i0, j0];
    let best = null;
    let bestD = Infinity;
    for (let r = 1; r <= maxRings; r++) {
      for (let dj = -r; dj <= r; dj++) {
        for (let di = -r; di <= r; di++) {
          if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
          const i = i0 + di;
          const j = j0 + dj;
          if (!isWalkableCell(i, j)) continue;
          const d = (cx(i) - x) ** 2 + (cz(j) - z) ** 2;
          if (d < bestD) {
            bestD = d;
            best = [i, j];
          }
        }
      }
      if (best) return best;
    }
    return null;
  }

  function snap(x, z) {
    const c = nearestWalkable(x, z);
    return c ? { x: cx(c[0]), z: cz(c[1]) } : null;
  }

  /** Bloqueurs temporaires (joueur, autre PNJ) : cercles { x, z, r }. */
  const blockedBy = (blockers, i, j) => {
    if (!blockers) return false;
    const x = cx(i);
    const z = cz(j);
    for (const b of blockers) if ((x - b.x) ** 2 + (z - b.z) ** 2 < b.r * b.r) return true;
    return false;
  };

  /** Ligne de vue sur la grille (pas d'un demi-pas de case) : sert au lissage. */
  function lineWalkable(ax, az, bx, bz, blockers) {
    const dist = Math.hypot(bx - ax, bz - az);
    const steps = Math.ceil(dist / (cell * 0.5));
    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      const [i, j] = toCell(ax + (bx - ax) * t, az + (bz - az) * t);
      if (!isWalkableCell(i, j) || blockedBy(blockers, i, j)) return false;
    }
    return true;
  }

  // Tableaux de travail réutilisés d'une recherche à l'autre (pas d'allocation par A*).
  const gScore = new Float32Array(w * h);
  const parent = new Int32Array(w * h);
  const stamp = new Uint32Array(w * h); // case « touchée » par la recherche n° stamp
  const closed = new Uint32Array(w * h);
  let search = 0;

  /**
   * A* 8-connexe (pas de coupe de coin), heuristique octile, puis lissage « string pulling ».
   * Renvoie une liste de points [{ x, z }] (sans le point de départ), ou null si inaccessible.
   */
  function findPath(from, to, { blockers = null, maxNodes = 40000 } = {}) {
    const s = nearestWalkable(from.x, from.z, 3);
    const g = nearestWalkable(to.x, to.z);
    if (!s || !g) return null;
    const start = s[1] * w + s[0];
    const goal = g[1] * w + g[0];
    search++;
    const open = new MinHeap();
    const hOf = (i, j) => {
      const dx = Math.abs(i - g[0]);
      const dz = Math.abs(j - g[1]);
      return (dx + dz + (SQRT2 - 2) * Math.min(dx, dz)) * 1.001;
    };
    stamp[start] = search;
    gScore[start] = 0;
    parent[start] = -1;
    open.push(start, hOf(s[0], s[1]));
    let expanded = 0;
    let found = false;
    while (open.size > 0) {
      const cur = open.pop();
      if (closed[cur] === search) continue;
      closed[cur] = search;
      if (cur === goal) {
        found = true;
        break;
      }
      if (++expanded > maxNodes) break;
      const ci = cur % w;
      const cj = (cur - ci) / w;
      for (const [di, dj, cost] of NEIGHBORS) {
        const ni = ci + di;
        const nj = cj + dj;
        if (!isWalkableCell(ni, nj)) continue;
        // Diagonale : les deux cases adjacentes doivent être libres (pas de coupe de coin).
        if (di && dj && (!isWalkableCell(ci + di, cj) || !isWalkableCell(ci, cj + dj))) continue;
        const n = nj * w + ni;
        if (closed[n] === search) continue;
        if (n !== goal && blockedBy(blockers, ni, nj)) continue;
        const ng = gScore[cur] + cost;
        if (stamp[n] === search && ng >= gScore[n]) continue;
        stamp[n] = search;
        gScore[n] = ng;
        parent[n] = cur;
        open.push(n, ng + hOf(ni, nj));
      }
    }
    if (!found) return null;

    const cells = [];
    for (let c = goal; c !== -1; c = parent[c]) cells.push(c);
    cells.reverse();
    const pts = cells.map((c) => ({ x: cx(c % w), z: cz(Math.floor(c / w)) }));
    // Point d'arrivée exact s'il est praticable.
    if (isWalkable(to.x, to.z)) pts[pts.length - 1] = { x: to.x, z: to.z };

    // Lissage : depuis chaque point retenu, on saute au point le plus lointain visible.
    const smooth = [];
    let anchor = { x: from.x, z: from.z };
    let k = 0;
    while (k < pts.length) {
      let far = k;
      for (let m = pts.length - 1; m > k; m--) {
        if (lineWalkable(anchor.x, anchor.z, pts[m].x, pts[m].z, blockers)) {
          far = m;
          break;
        }
      }
      smooth.push(pts[far]);
      anchor = pts[far];
      k = far + 1;
    }
    return smooth;
  }

  return { cell, width: w, height: h, minX, minZ, walkable, isWalkable, snap, findPath, lineWalkable };
}
