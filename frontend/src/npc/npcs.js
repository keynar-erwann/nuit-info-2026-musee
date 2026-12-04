import * as THREE from 'three';
import { createNavGrid } from './navigation.js';
import { createBubbles } from './bubbles.js';
import { createAmbientVoices } from './ambient.js';

/*
 * Visiteurs PNJ : déplacement de salle en salle (A* sur une grille), arrêt devant les œuvres,
 * pauses sur les banquettes, détection de l'œuvre regardée par boîte de vue, discussions entre
 * PNJ et commentaires à voix haute (bulles), dialogue avec le joueur (géré par main.js).
 */

const WALK_SPEED = 1.3;
const TURN_SPEED = 4; // rad/s
const PLAYER_RADIUS = 0.35;
const LOOK_HZ = 5;
// Boîte de vue dans le repère du PNJ (x = côté, y = hauteur, z = devant).
const VIEW_BOX = { minX: -0.7, maxX: 0.7, minY: 0.3, maxY: 3.2, minZ: 0.15, maxZ: 5.5 };
const SIT_CHANCE = 0.22;
const CHAT_DIST = 3;
const CHAT_CHANCE = 0.5; // par occasion (même œuvre regardée à moins de 3 m)
const CHAT_COOLDOWN = 45; // s, par PNJ
const SOLO_CHANCE = 0.55; // par œuvre observée
const SOLO_COOLDOWN = 30;

const rand = (a, b) => a + Math.random() * (b - a);
const angleDiff = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));

/** Remplaçant si le module de personnage (character.js) est absent ou en échec : une capsule. */
function fallbackLibrary() {
  const geo = new THREE.CapsuleGeometry(0.25, 1.2, 4, 12);
  return {
    create(npc) {
      const object = new THREE.Group();
      const mesh = new THREE.Mesh(
        geo,
        new THREE.MeshStandardMaterial({ color: npc.tint ?? '#888888', transparent: true, opacity: 0.8 }),
      );
      mesh.position.y = 0.85;
      object.add(mesh);
      return { object, play() {}, update() {}, headHeight: 1.6, sitHeight: 0.52, radius: 0.3, dispose() {} };
    },
  };
}

async function loadCharacterLibrary() {
  // import.meta.glob : pas d'erreur de compilation si le module n'existe pas (encore).
  const loader = import.meta.glob('./character.js')['./character.js'];
  if (!loader) return fallbackLibrary();
  try {
    const mod = await loader();
    return await mod.loadNpcCharacterLibrary();
  } catch (err) {
    console.warn('PNJ : personnages indisponibles, capsules de remplacement', err);
    return fallbackLibrary();
  }
}

/** Segment 2D (a → b) contre AABB 2D (méthode des dalles). */
function segmentHitsBox(ax, az, bx, bz, c) {
  let t0 = 0;
  let t1 = 1;
  const d = [bx - ax, bz - az];
  const o = [ax, az];
  const lo = [c.minX, c.minZ];
  const hi = [c.maxX, c.maxZ];
  for (let k = 0; k < 2; k++) {
    if (Math.abs(d[k]) < 1e-9) {
      if (o[k] < lo[k] || o[k] > hi[k]) return false;
      continue;
    }
    let ta = (lo[k] - o[k]) / d[k];
    let tb = (hi[k] - o[k]) / d[k];
    if (ta > tb) [ta, tb] = [tb, ta];
    t0 = Math.max(t0, ta);
    t1 = Math.min(t1, tb);
    if (t0 > t1) return false;
  }
  return true;
}

export async function createNpcSystem({ scene, museum, camera, npcs: npcInfos, bubbleContainer, reducedMotion = false }) {
  const library = await loadCharacterLibrary();
  const walls = museum.colliders.filter((c) => c.kind === 'wall');
  const sightBlocked = (ax, az, bx, bz) => walls.some((w) => segmentHitsBox(ax, az, bx, bz, w));

  const probe = library.create(npcInfos[0] ?? { id: 'probe', tint: '#888888' });
  const npcRadius = probe.radius ?? 0.3;
  probe.dispose?.();
  const nav = createNavGrid({ floors: museum.floors, colliders: museum.colliders, radius: npcRadius + 0.05, cell: 0.4 });

  // Œuvres : point d'observation praticable + boîte englobante (monde), calculés une fois.
  const artworks = museum.interactables
    .map((it) => {
      const spot = nav.snap(it.spot.x, it.spot.z);
      const box = new THREE.Box3().setFromObject(it.root);
      const center = box.getCenter(new THREE.Vector3());
      return spot ? { ...it, spot, box, center, corners: boxCorners(box) } : null;
    })
    .filter(Boolean);

  const seats = museum.benches.flatMap((bench) =>
    bench.seats.map((s) => {
      const approach = nav.snap(s.x + s.nx * 0.62, s.z + s.nz * 0.62);
      return approach ? { ...s, bench, approach, taken: null } : null;
    }).filter(Boolean),
  );

  const bubbles = createBubbles(bubbleContainer, camera, { reducedMotion });
  const voices = createAmbientVoices(camera);
  const lineTime = (text) => 1.6 + text.length * 0.055; // durée d'une bulle sans voix

  /** Bulle + voix du PNJ. `holder.timer` (durée de la bulle) suit la durée de l'audio s'il est joué. */
  function sayLine(npc, line, holder) {
    bubbles.show(npc, line.text);
    play(npc, 'talk');
    holder.timer = lineTime(line.text);
    const started = performance.now();
    voices.play(npc, line.id).then((duration) => {
      if (!duration || holder.dead || holder.line !== line) return;
      holder.timer = (performance.now() - started) / 1000 + duration + 0.5;
      bubbles.pace(npc, duration);
    });
  }

  // --- Création des PNJ ---
  const proxyGeo = new THREE.CylinderGeometry(0.34, 0.34, 1.8, 8);
  const proxyMat = new THREE.MeshBasicMaterial({ visible: false });
  const startSpots = [...artworks].sort(() => Math.random() - 0.5);
  const list = npcInfos.map((info, index) => {
    const char = library.create(info);
    const root = new THREE.Group();
    root.name = `npc-${info.id}`;
    root.add(char.object);
    const proxy = new THREE.Mesh(proxyGeo, proxyMat); // cible du viseur (le raycast ignore « visible »)
    proxy.position.y = 0.9;
    root.add(proxy);
    const start = startSpots[(index * 3 + 2) % startSpots.length]?.spot ?? nav.snap(0, 0);
    const npc = {
      info, index, char, root, proxy,
      x: start.x + rand(-0.3, 0.3), z: start.z + rand(-0.3, 0.3), yaw: rand(-Math.PI, Math.PI), targetYaw: 0,
      state: 'idle', timer: rand(0.5, 3), path: null, pathIdx: 0, goal: null, waitTime: 0, repathed: false,
      anim: null, lookingAt: null, lastLooked: null, lookTimer: index / (LOOK_HZ * npcInfos.length),
      recent: [], chat: null, chatCooldown: rand(5, 20), soloCooldown: rand(5, 15), soloDone: false,
      occluded: false, saved: null, seat: null, slide: null, animAcc: 0, speaking: false,
    };
    npc.targetYaw = npc.yaw;
    root.position.set(npc.x, 0, npc.z);
    root.rotation.y = npc.yaw;
    scene.add(root);
    play(npc, 'idle');
    return npc;
  });

  function play(npc, name) {
    if (npc.anim === name) return;
    npc.anim = name;
    npc.char.play(name, { fade: 0.3 });
  }

  // --- Choix des destinations ---
  const claimed = new Map(); // id d'œuvre -> nombre de PNJ en route (2 max : de quoi discuter)

  function chooseArtwork(npc) {
    const weights = artworks.map((a) => {
      const n = claimed.get(a.artwork.id) ?? 0;
      if (n >= 2) return 0;
      let w = npc.info.interests?.[a.room] ?? 0.3;
      if (n === 1) w *= 4; // on rejoint volontiers quelqu'un (occasion de discuter)
      if (npc.recent.includes(a.artwork.id)) w *= 0.1;
      return Math.max(0.02, w);
    });
    const total = weights.reduce((s, w) => s + w, 0);
    let r = Math.random() * total;
    for (let k = 0; k < artworks.length; k++) {
      r -= weights[k];
      if (r <= 0 && weights[k] > 0) return artworks[k];
    }
    return null;
  }

  function chooseGoal(npc) {
    const free = seats.filter((s) => !s.taken);
    if (free.length && Math.random() < SIT_CHANCE && npc.lastGoal !== 'seat') {
      const seat = free[Math.floor(Math.random() * free.length)];
      seat.taken = npc;
      return { type: 'seat', seat, target: seat.approach };
    }
    const art = chooseArtwork(npc);
    if (!art) return null;
    const n = claimed.get(art.artwork.id) ?? 0;
    claimed.set(art.artwork.id, n + 1);
    // Le second visiteur se place à côté du premier.
    let target = art.spot;
    if (n === 1) {
      const dx = art.center.x - art.spot.x;
      const dz = art.center.z - art.spot.z;
      const len = Math.hypot(dx, dz) || 1;
      const side = Math.random() < 0.5 ? -1 : 1;
      target = nav.snap(art.spot.x + (-dz / len) * 0.95 * side, art.spot.z + (dx / len) * 0.95 * side) ?? art.spot;
    }
    return { type: 'artwork', art, target };
  }

  function releaseGoal(npc) {
    if (!npc.goal) return;
    if (npc.goal.type === 'artwork') {
      const id = npc.goal.art.artwork.id;
      const n = (claimed.get(id) ?? 1) - 1;
      if (n > 0) claimed.set(id, n);
      else claimed.delete(id);
    }
    else if (npc.goal.seat.taken === npc && npc.state !== 'sit' && npc.state !== 'sitdown') npc.goal.seat.taken = null;
    npc.goal = null;
  }

  // --- A* à la demande, une recherche par image au maximum ---
  const pathQueue = [];
  function requestPath(npc, blockers = null) {
    npc.state = 'plan';
    npc.pathBlockers = blockers;
    if (!pathQueue.includes(npc)) pathQueue.push(npc);
  }
  function processPathQueue() {
    const npc = pathQueue.shift();
    if (!npc || npc.state !== 'plan' || !npc.goal) return;
    const path = nav.findPath({ x: npc.x, z: npc.z }, npc.goal.target, { blockers: npc.pathBlockers });
    npc.pathBlockers = null;
    if (!path || !path.length) {
      releaseGoal(npc);
      setIdle(npc, rand(0.5, 1.5));
      return;
    }
    npc.path = path;
    npc.pathIdx = 0;
    npc.waitTime = 0;
    npc.repathed = false;
    npc.state = 'walk';
  }

  function setIdle(npc, t) {
    npc.state = 'idle';
    npc.timer = t;
    play(npc, 'idle');
  }

  // --- Regard : boîte de vue contre boîtes des œuvres ---
  function computeLookAt(npc) {
    const sin = Math.sin(npc.yaw);
    const cos = Math.cos(npc.yaw);
    let best = null;
    let bestZ = Infinity;
    for (const a of artworks) {
      // Boîte de l'œuvre exprimée dans le repère du PNJ (rotation Y seulement).
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const c of a.corners) {
        const dx = c.x - npc.x;
        const dz = c.z - npc.z;
        const lx = dx * cos - dz * sin;
        const lz = dx * sin + dz * cos;
        minX = Math.min(minX, lx); maxX = Math.max(maxX, lx);
        minZ = Math.min(minZ, lz); maxZ = Math.max(maxZ, lz);
        minY = Math.min(minY, c.y); maxY = Math.max(maxY, c.y);
      }
      if (maxX < VIEW_BOX.minX || minX > VIEW_BOX.maxX) continue;
      if (maxZ < VIEW_BOX.minZ || minZ > VIEW_BOX.maxZ) continue;
      if (maxY < VIEW_BOX.minY || minY > VIEW_BOX.maxY) continue;
      const near = Math.max(0, minZ);
      if (near >= bestZ) continue;
      if (sightBlocked(npc.x, npc.z, a.center.x, a.center.z)) continue;
      best = a;
      bestZ = near;
    }
    return best;
  }

  // --- Discussions entre PNJ et commentaires solo ---
  let chatToken = 0;

  async function startChat(a, b, art) {
    const chat = { a, b, art, token: ++chatToken, lines: null, idx: -1, timer: 0 };
    for (const n of [a, b]) {
      n.chat = chat;
      n.saved = { state: n.state, timer: n.timer };
      n.state = 'chat';
      play(n, 'idle');
    }
    // Ils se tournent un peu l'un vers l'autre (à mi-chemin entre l'œuvre et l'autre).
    for (const [n, o] of [[a, b], [b, a]]) {
      const toArt = Math.atan2(art.center.x - n.x, art.center.z - n.z);
      const toOther = Math.atan2(o.x - n.x, o.z - n.z);
      n.targetYaw = toArt + angleDiff(toArt, toOther) * 0.55;
    }
    try {
      const res = await fetch(`/api/npcs/chat?npcs=${encodeURIComponent(a.info.id)},${encodeURIComponent(b.info.id)}&artwork=${encodeURIComponent(art.artwork.id)}&turns=4`);
      if (!res.ok) throw new Error(res.statusText);
      const { lines } = await res.json();
      if (a.chat !== chat) return; // interrompue entre-temps
      const kept = (lines ?? []).filter((l) => l.npc === a.info.id || l.npc === b.info.id);
      // La première réplique attend sa voix (2,5 s au plus), la suivante est préchargée.
      if (kept[0]) await voices.preload(kept[0].npc === a.info.id ? a : b, kept[0].id, 2500);
      if (a.chat !== chat) return;
      chat.lines = kept;
      if (!chat.lines.length) endChat(chat);
    } catch (err) {
      console.warn('PNJ : discussion indisponible', err);
      if (a.chat === chat) endChat(chat);
    }
  }

  function endChat(chat, { resume = true } = {}) {
    for (const n of [chat.a, chat.b]) {
      if (n.chat !== chat) continue;
      n.chat = null;
      chat.dead = true;
      voices.stop(n);
      n.chatCooldown = CHAT_COOLDOWN + rand(0, 20);
      bubbles.hide(n);
      if (resume && n.state === 'chat') {
        n.state = 'view';
        n.timer = rand(1, 3);
        play(n, 'idle');
      }
    }
  }

  function updateChat(chat, dt) {
    if (!chat.lines || chat.a.chat !== chat) return;
    chat.timer -= dt;
    if (chat.timer > 0) return;
    chat.idx++;
    const prev = chat.lines[chat.idx - 1];
    if (prev) bubbles.hide(prev.npc === chat.a.info.id ? chat.a : chat.b);
    const line = chat.lines[chat.idx];
    if (!line) {
      endChat(chat);
      return;
    }
    const speaker = line.npc === chat.a.info.id ? chat.a : chat.b;
    const listener = speaker === chat.a ? chat.b : chat.a;
    chat.line = line;
    sayLine(speaker, line, chat);
    play(listener, 'idle');
    const next = chat.lines[chat.idx + 1];
    if (next) voices.preload(next.npc === chat.a.info.id ? chat.a : chat.b, next.id);
  }

  async function soloComment(npc, art) {
    npc.soloDone = true;
    npc.soloCooldown = SOLO_COOLDOWN + rand(0, 20);
    try {
      const res = await fetch(`/api/npcs/${encodeURIComponent(npc.info.id)}/line?artwork=${encodeURIComponent(art.artwork.id)}`);
      if (!res.ok) throw new Error(res.statusText);
      const line = await res.json();
      if (npc.state !== 'view' || npc.chat || !line.text) return;
      await voices.preload(npc, line.id, 2500);
      if (npc.state !== 'view' || npc.chat || npc.solo) return;
      npc.solo = { line };
      sayLine(npc, line, npc.solo);
      npc.timer = Math.max(npc.timer, lineTime(line.text) + 0.5);
    } catch (err) {
      console.warn('PNJ : commentaire indisponible', err);
    }
  }

  function stopSolo(npc) {
    if (!npc.solo) return;
    npc.solo.dead = true;
    npc.solo = null;
    voices.stop(npc);
    bubbles.hide(npc);
    if (npc.anim === 'talk') play(npc, 'idle');
  }

  // --- Mise à jour ---
  const player = { x: 0, z: 0 };

  function rotate(npc, dt) {
    const d = angleDiff(npc.yaw, npc.targetYaw);
    const stepMax = TURN_SPEED * dt;
    npc.yaw += Math.abs(d) < stepMax ? d : Math.sign(d) * stepMax;
    return Math.abs(d);
  }

  function blockedAhead(npc, dirX, dirZ) {
    const ax = npc.x + dirX * 0.5;
    const az = npc.z + dirZ * 0.5;
    if (Math.hypot(ax - player.x, az - player.z) < npcRadius + PLAYER_RADIUS + 0.05) return { x: player.x, z: player.z };
    for (const o of list) {
      if (o === npc || o.state === 'sit' || o.state === 'sitdown') continue;
      const moving = o.state === 'walk' && o.waitTime === 0;
      if (moving && o.index > npc.index) continue; // priorité au PNJ d'indice le plus bas
      if (Math.hypot(ax - o.x, az - o.z) < npcRadius * 2 + 0.05) return { x: o.x, z: o.z };
    }
    return null;
  }

  function arrive(npc) {
    const g = npc.goal;
    npc.path = null;
    if (g.type === 'artwork') {
      npc.targetYaw = Math.atan2(g.art.center.x - npc.x, g.art.center.z - npc.z);
      npc.state = 'turn';
      npc.next = 'view';
    } else {
      npc.targetYaw = g.seat.yaw;
      npc.state = 'turn';
      npc.next = 'sitdown';
    }
    play(npc, 'idle');
  }

  function updateNpc(npc, dt) {
    switch (npc.state) {
      case 'idle':
        npc.timer -= dt;
        if (npc.timer <= 0) {
          releaseGoal(npc);
          npc.goal = chooseGoal(npc);
          if (npc.goal) {
            npc.lastGoal = npc.goal.type;
            requestPath(npc);
          } else setIdle(npc, 2);
        }
        break;
      case 'walk': {
        const target = npc.path[npc.pathIdx];
        let dx = target.x - npc.x;
        let dz = target.z - npc.z;
        const d = Math.hypot(dx, dz);
        if (d < 0.12) {
          npc.pathIdx++;
          if (npc.pathIdx >= npc.path.length) arrive(npc);
          break;
        }
        dx /= d;
        dz /= d;
        npc.targetYaw = Math.atan2(dx, dz);
        const off = rotate(npc, dt);
        const blocker = blockedAhead(npc, dx, dz);
        if (blocker) {
          npc.waitTime += dt;
          play(npc, 'idle');
          if (npc.waitTime > 1.2 && !npc.repathed) {
            npc.repathed = true;
            requestPath(npc, [{ x: blocker.x, z: blocker.z, r: 0.85 }]);
          } else if (npc.waitTime > 5) {
            releaseGoal(npc);
            setIdle(npc, rand(0.5, 1.5));
          }
          break;
        }
        npc.waitTime = 0;
        if (off > 1.2) {
          play(npc, 'idle'); // tourne sur place avant de repartir
          break;
        }
        play(npc, 'walk');
        const step = Math.min(d, WALK_SPEED * dt);
        npc.x += dx * step;
        npc.z += dz * step;
        break;
      }
      case 'turn':
        if (rotate(npc, dt) < 0.05) {
          if (npc.next === 'view') {
            npc.state = 'view';
            npc.timer = rand(5, 10);
            npc.soloDone = false;
            npc.recent = [npc.goal.art.artwork.id, ...npc.recent].slice(0, 3);
            // Quelqu'un regarde déjà cette œuvre : il s'attarde un peu (de quoi engager la conversation).
            for (const o of list) {
              if (o !== npc && o.state === 'view' && o.goal?.art === npc.goal.art) o.timer = Math.max(o.timer, 5);
            }
          } else {
            const seat = npc.goal.seat;
            npc.seat = seat;
            npc.slide = { from: { x: npc.x, z: npc.z }, to: { x: seat.x, z: seat.z }, t: 0 };
            npc.state = 'sitdown';
            play(npc, 'sit');
          }
        }
        break;
      case 'view':
        rotate(npc, dt);
        if (npc.solo) {
          npc.solo.timer -= dt;
          if (npc.solo.timer <= 0) stopSolo(npc);
          else npc.timer = Math.max(npc.timer, npc.solo.timer + 0.5); // il finit sa phrase avant de repartir
        }
        npc.timer -= dt;
        if (npc.timer <= 0) {
          stopSolo(npc);
          releaseGoal(npc);
          setIdle(npc, rand(0.3, 1.5));
        }
        break;
      case 'sitdown':
      case 'standup': {
        const s = npc.slide;
        s.t = Math.min(1, s.t + dt / 0.8);
        npc.x = s.from.x + (s.to.x - s.from.x) * s.t;
        npc.z = s.from.z + (s.to.z - s.from.z) * s.t;
        const seatY = (npc.seat?.bench.seatHeight ?? 0.52) - (npc.char.sitHeight ?? 0.52) + 0.05; // +5 cm : ne s'enfonce pas dans le coussin
        const k = npc.state === 'sitdown' ? s.t : 1 - s.t;
        npc.char.object.position.y = THREE.MathUtils.clamp(seatY, -0.3, 0.3) * k;
        if (s.t >= 1) {
          if (npc.state === 'sitdown') {
            npc.state = 'sit';
            npc.timer = rand(8, 16);
          } else {
            npc.seat.taken = null;
            npc.seat = null;
            npc.goal = null;
            setIdle(npc, rand(0.2, 1));
          }
        }
        break;
      }
      case 'sit':
        npc.timer -= dt;
        if (npc.timer <= 0) {
          npc.slide = { from: { x: npc.x, z: npc.z }, to: { ...npc.seat.approach }, t: 0 };
          npc.state = 'standup';
          play(npc, 'idle');
        }
        break;
      case 'chat':
        rotate(npc, dt);
        break;
      case 'talk':
        if (!npc.saved?.seated) {
          npc.targetYaw = Math.atan2(player.x - npc.x, player.z - npc.z);
          rotate(npc, dt);
        }
        if (!npc.saved?.seated) play(npc, npc.speaking ? 'talk' : 'idle');
        break;
      default:
        break;
    }
  }

  /** Occasions sociales, évaluées avec le regard (5 Hz). */
  function socialCheck(npc) {
    if (npc.state !== 'view' || npc.chat || npc.solo || !npc.lookingAt) return;
    for (const o of list) {
      if (o === npc || o.state !== 'view' || o.chat || o.solo) continue;
      if (o.lookingAt !== npc.lookingAt) continue;
      if (Math.hypot(o.x - npc.x, o.z - npc.z) > CHAT_DIST) continue;
      if (npc.chatCooldown > 0 || o.chatCooldown > 0) continue;
      npc.chatCooldown = o.chatCooldown = 8; // une occasion ratée attend un peu
      if (Math.random() < CHAT_CHANCE) {
        npc.timer = Math.max(npc.timer, 4);
        o.timer = Math.max(o.timer, 4);
        startChat(npc, o, npc.lookingAt);
        return;
      }
    }
    if (!npc.soloDone && npc.soloCooldown <= 0 && npc.timer > 3) {
      npc.soloDone = true;
      if (Math.random() < SOLO_CHANCE) soloComment(npc, npc.lookingAt);
    }
  }

  let frame = 0;
  function update(dt, playerPos, bubblesEnabled = true) {
    dt = Math.min(dt, 0.1);
    player.x = playerPos.x;
    player.z = playerPos.z;
    processPathQueue();
    const chats = new Set();
    frame++;
    for (const npc of list) {
      npc.chatCooldown -= dt;
      npc.soloCooldown -= dt;
      updateNpc(npc, dt);
      if (npc.chat) chats.add(npc.chat);
      npc.root.position.set(npc.x, 0, npc.z);
      npc.root.rotation.y = npc.yaw;

      npc.lookTimer -= dt;
      if (npc.lookTimer <= 0) {
        npc.lookTimer += 1 / LOOK_HZ;
        if (npc.state !== 'talk') {
          npc.lookingAt = computeLookAt(npc);
          if (npc.lookingAt) npc.lastLooked = { art: npc.lookingAt, time: performance.now() };
          socialCheck(npc);
        }
        npc.occluded = sightBlocked(camera.position.x, camera.position.z, npc.x, npc.z);
      }

      // Animation : les PNJ lointains sont animés à cadence réduite.
      const far = Math.hypot(npc.x - player.x, npc.z - player.z) > 25;
      npc.animAcc += dt;
      if (!far || (frame + npc.index) % 4 === 0) {
        npc.char.update(npc.animAcc);
        npc.animAcc = 0;
      }
    }
    chats.forEach((c) => updateChat(c, dt));
    bubbles.update(bubblesEnabled);
  }

  // --- Dialogue avec le joueur ---
  /** Le PNJ s'arrête, interrompt sa discussion, se tourne vers le joueur. Renvoie l'œuvre dont il parlera. */
  function beginTalk(npc) {
    if (npc.chat) endChat(npc.chat);
    stopSolo(npc);
    const recent = npc.lastLooked && performance.now() - npc.lastLooked.time < 30000 ? npc.lastLooked.art : null;
    const art = npc.lookingAt ?? recent ?? null;
    const seated = npc.state === 'sit' || npc.state === 'sitdown' || npc.state === 'standup';
    npc.saved = { state: npc.state, timer: npc.timer, seated };
    if (npc.state === 'plan') pathQueue.splice(pathQueue.indexOf(npc), 1);
    if (seated && npc.state !== 'sit') {
      // On le fige assis (ou debout s'il se relevait).
      npc.slide.t = 1;
      updateNpc(npc, 0);
    }
    npc.saved.seated = npc.state === 'sit';
    npc.state = 'talk';
    play(npc, npc.saved.seated ? 'sit' : 'idle');
    return art?.artwork ?? null;
  }

  function endTalk(npc) {
    if (npc.state !== 'talk') return;
    npc.speaking = false;
    const saved = npc.saved ?? {};
    npc.saved = null;
    if (saved.seated) {
      npc.state = 'sit';
      npc.timer = Math.max(3, saved.timer);
      play(npc, 'sit');
      return;
    }
    releaseGoal(npc);
    setIdle(npc, rand(1, 2.5));
  }

  function setSpeaking(npc, speaking) {
    npc.speaking = speaking;
  }

  /** Obstacles pour le joueur (cercles). */
  const obstacles = () => list.map((n) => ({ x: n.x, z: n.z, r: npcRadius }));

  return {
    list,
    nav,
    artworks,
    seats,
    update,
    beginTalk,
    endTalk,
    setSpeaking,
    obstacles,
    /** Voix d'ambiance (répliques dites à voix haute) : toggle(), setDucked(). */
    voices,
    /** Accès de test (?debug) : déclencher une discussion ou un commentaire. */
    debug: { startChat: (a, b, art) => startChat(a, b, art), soloComment, artworks },
    /** Cibles du viseur : { root (proxy), npc, outline (objet à détourer) }. */
    targets: list.map((npc) => ({ root: npc.proxy, npc, outline: npc.char.object })),
  };
}

function boxCorners(box) {
  const pts = [];
  for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) pts.push(new THREE.Vector3(x, y, z));
  return pts;
}
