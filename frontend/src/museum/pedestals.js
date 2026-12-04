import * as THREE from 'three';

const std = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.2, ...extra });
const glow = (color, intensity = 1.2) =>
  new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: intensity, roughness: 0.3 });

/* Chaque fabrique renvoie un objet d'environ 0,8 à 1 m de haut, posé sur y = 0.
   `spin` (optionnel) : sous-objet animé en plus de la rotation lente. */
const MODELS = {
  rocket(color) {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.7, 24), std(0xf2f2f2, { metalness: 0.4 }));
    body.position.y = 0.45;
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.22, 24), std(0x222222));
    nose.position.y = 0.91;
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.112, 0.112, 0.05, 24), std(color));
    band.position.y = 0.62;
    g.add(body, nose, band);
    for (let i = 0; i < 4; i++) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.16, 0.12), std(0x333333));
      const a = (i / 4) * Math.PI * 2;
      leg.position.set(Math.cos(a) * 0.13, 0.1, Math.sin(a) * 0.13);
      leg.rotation.y = -a;
      g.add(leg);
    }
    return { object: g };
  },

  dna(color) {
    const g = new THREE.Group();
    const sphere = new THREE.SphereGeometry(0.035, 12, 12);
    const rung = new THREE.CylinderGeometry(0.01, 0.01, 0.26, 6);
    const m1 = glow(color, 0.5);
    const m2 = glow(0x4aa3ff, 0.5);
    const mr = std(0xdddddd);
    for (let i = 0; i < 18; i++) {
      const y = 0.08 + i * 0.05;
      const a = i * 0.45;
      const s1 = new THREE.Mesh(sphere, m1);
      s1.position.set(Math.cos(a) * 0.13, y, Math.sin(a) * 0.13);
      const s2 = new THREE.Mesh(sphere, m2);
      s2.position.set(-Math.cos(a) * 0.13, y, -Math.sin(a) * 0.13);
      const r = new THREE.Mesh(rung, mr);
      r.position.set(0, y, 0);
      r.rotation.z = Math.PI / 2;
      r.rotation.y = -a;
      g.add(s1, s2, r);
    }
    return { object: g };
  },

  vaccine(color) {
    const g = new THREE.Group();
    const barrel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.07, 0.07, 0.45, 20),
      new THREE.MeshStandardMaterial({ color: 0xffffff, transparent: true, opacity: 0.35, roughness: 0.1 }),
    );
    barrel.position.y = 0.45;
    const liquid = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.25, 20), glow(color, 0.6));
    liquid.position.y = 0.34;
    const plunger = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.3, 8), std(0xcccccc));
    plunger.position.y = 0.78;
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.02, 20), std(0xcccccc));
    cap.position.y = 0.93;
    const needle = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.18, 6), std(0xeeeeee, { metalness: 0.9 }));
    needle.position.y = 0.14;
    g.add(barrel, liquid, plunger, cap, needle);
    return { object: g };
  },

  phone() {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.66, 0.04), std(0x111111, { metalness: 0.6 }));
    body.position.y = 0.45;
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.56), glow(0x3a7bd5, 0.8));
    screen.position.set(0, 0.46, 0.021);
    const button = new THREE.Mesh(new THREE.CircleGeometry(0.02, 16), std(0x444444));
    button.position.set(0, 0.155, 0.021);
    g.add(body, screen, button);
    return { object: g };
  },

  chip(color) {
    const g = new THREE.Group();
    const board = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.03, 0.46), std(0x1d7a3a));
    board.position.y = 0.35;
    g.add(board);
    const cpu = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.03, 0.14), std(0x222222));
    cpu.position.set(-0.05, 0.38, 0);
    const usb = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.08, 0.12), std(0xbbbbbb, { metalness: 0.8 }));
    usb.position.set(0.27, 0.41, 0.1);
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.015, 8, 8), glow(color, 2));
    led.position.set(-0.3, 0.38, -0.18);
    g.add(cpu, usb, led);
    for (let i = 0; i < 20; i++) {
      const pin = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.05, 0.012), std(0xd4af37, { metalness: 0.9 }));
      pin.position.set(-0.3 + i * 0.026, 0.39, -0.2);
      g.add(pin);
    }
    g.rotation.x = -0.5;
    g.position.y = 0.15;
    return { object: g };
  },

  turbine(color) {
    const g = new THREE.Group();
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.025, 0.7, 8), std(0xeeeeee));
    mast.position.y = 0.35;
    const hub = new THREE.Mesh(new THREE.SphereGeometry(0.04, 12, 12), std(color));
    hub.position.y = 0.72;
    const rotor = new THREE.Group();
    rotor.position.set(0, 0.72, 0.04);
    for (let i = 0; i < 3; i++) {
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.32, 0.01), std(0xffffff));
      blade.position.y = 0.16;
      const pivot = new THREE.Group();
      pivot.rotation.z = (i / 3) * Math.PI * 2;
      pivot.add(blade);
      rotor.add(pivot);
    }
    g.add(mast, hub, rotor);
    return { object: g, spin: rotor, spinAxis: 'z' };
  },

  telescope() {
    const g = new THREE.Group();
    const gold = std(0xd4af37, { metalness: 0.9, roughness: 0.2 });
    const hex = new THREE.CylinderGeometry(0.09, 0.09, 0.02, 6);
    const mirror = new THREE.Group();
    const positions = [[0, 0]];
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
      positions.push([Math.cos(a) * 0.16, Math.sin(a) * 0.16]);
    }
    for (const [x, y] of positions) {
      const h = new THREE.Mesh(hex, gold);
      h.rotation.x = Math.PI / 2;
      h.rotation.y = Math.PI / 6;
      h.position.set(x, y, 0);
      mirror.add(h);
    }
    mirror.position.y = 0.6;
    mirror.rotation.x = -0.3;
    const shield = new THREE.Mesh(
      new THREE.BoxGeometry(0.7, 0.01, 0.45),
      std(0xc0a0d0, { metalness: 0.8, roughness: 0.25 }),
    );
    shield.position.y = 0.25;
    const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.35, 6), std(0x333333));
    strut.position.y = 0.42;
    g.add(mirror, shield, strut);
    return { object: g };
  },

  fusion(color) {
    const g = new THREE.Group();
    const torus = new THREE.Mesh(new THREE.TorusGeometry(0.25, 0.07, 16, 48), std(0x888899, { metalness: 0.8 }));
    torus.rotation.x = Math.PI / 2;
    torus.position.y = 0.45;
    const plasma = new THREE.Mesh(new THREE.TorusGeometry(0.25, 0.025, 12, 48), glow(color, 2.5));
    plasma.rotation.x = Math.PI / 2;
    plasma.position.y = 0.45;
    const core = new THREE.Mesh(new THREE.SphereGeometry(0.06, 16, 16), glow(0xfff2b0, 3));
    core.position.y = 0.45;
    g.add(torus, plasma, core);
    return { object: g };
  },

  heart(color) {
    const g = new THREE.Group();
    const m = std(color, { roughness: 0.3, emissive: color, emissiveIntensity: 0.15 });
    const l = new THREE.Mesh(new THREE.SphereGeometry(0.16, 24, 24), m);
    l.position.set(-0.11, 0.6, 0);
    const r = l.clone();
    r.position.x = 0.11;
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.235, 0.38, 24), m);
    tip.rotation.z = Math.PI;
    tip.position.y = 0.38;
    g.add(l, r, tip);
    return { object: g, pulse: g };
  },

  helmet() {
    const g = new THREE.Group();
    const shell = new THREE.Mesh(new THREE.SphereGeometry(0.26, 32, 32), std(0xf5f5f5));
    shell.position.y = 0.5;
    const visor = new THREE.Mesh(
      new THREE.SphereGeometry(0.265, 32, 32, -Math.PI / 2.6, Math.PI / 1.3, Math.PI / 3.2, Math.PI / 3),
      std(0xd4af37, { metalness: 1, roughness: 0.05 }),
    );
    visor.position.y = 0.5;
    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.04, 12, 32), std(0x999999));
    collar.rotation.x = Math.PI / 2;
    collar.position.y = 0.26;
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.07, 0.045), glow(0xc0392b, 0.5));
    flag.position.set(-0.22, 0.52, 0.12);
    flag.rotation.y = -1.1;
    g.add(shell, visor, collar, flag);
    return { object: g };
  },

  earbud(color) {
    const g = new THREE.Group();
    const bud = new THREE.Mesh(new THREE.SphereGeometry(0.13, 24, 24), std(0xffffff, { roughness: 0.2 }));
    bud.position.y = 0.6;
    const stem = new THREE.Mesh(new THREE.CapsuleGeometry(0.04, 0.25, 6, 12), std(0xffffff, { roughness: 0.2 }));
    stem.position.set(0.05, 0.38, 0);
    stem.rotation.z = 0.25;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.008, 8, 48), glow(color, 1.5));
    ring.position.y = 0.6;
    g.add(bud, stem, ring);
    return { object: g, spin: ring, spinAxis: 'x' };
  },

  orb(color) {
    const g = new THREE.Group();
    const core = new THREE.Mesh(new THREE.IcosahedronGeometry(0.16, 2), glow(color, 1.5));
    core.position.y = 0.5;
    const shell = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.3, 1),
      new THREE.MeshBasicMaterial({ color: 0xffffff, wireframe: true, transparent: true, opacity: 0.5 }),
    );
    shell.position.y = 0.5;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.38, 0.01, 8, 64), glow(0xffffff, 1));
    ring.position.y = 0.5;
    ring.rotation.x = 1.2;
    g.add(core, shell, ring);
    return { object: g, spin: shell, spinAxis: 'x' };
  },
};

const pedestalMaterial = std(0xf1ede6, { roughness: 0.3, metalness: 0 }); // marbre poli (reflets d'ambiance)

/** Ramène un modèle importé à ~0,8 m, centré, posé sur y = 0. */
function normalizeModel(object, rotation) {
  if (rotation) {
    const [rx, ry, rz] = rotation.map(THREE.MathUtils.degToRad);
    const fix = new THREE.Group();
    fix.rotation.set(rx, ry, rz);
    fix.add(object);
    object = fix;
  }
  // Matrices et squelettes à jour avant de mesurer (sinon les modèles riggés sont mal cadrés).
  object.updateMatrixWorld(true);
  object.traverse((o) => o.isSkinnedMesh && o.skeleton.update());
  const box = new THREE.Box3().setFromObject(object, true);
  const size = box.getSize(new THREE.Vector3());
  const scale = 0.8 / Math.max(size.x, size.y, size.z, 1e-6);
  object.scale.multiplyScalar(scale);
  box.setFromObject(object);
  const center = box.getCenter(new THREE.Vector3());
  object.position.x -= center.x;
  object.position.z -= center.z;
  object.position.y -= box.min.y;
  object.traverse((o) => {
    // Seuls les maillages animés (squelette) sortent de leur boîte d'origine ; les autres
    // restent éliminés hors champ (≈ 40 maillages de moins à dessiner).
    if (o.isSkinnedMesh) o.frustumCulled = false;
  });
  const wrapper = new THREE.Group();
  wrapper.add(object);
  return wrapper;
}

/**
 * Crée une stèle + l'objet de l'œuvre, posés sur le sol (y = 0).
 * Si un modèle 3D (Sketchfab, GLB) est disponible pour `artwork.model`, il remplace
 * l'objet procédural dès qu'il est chargé. Survolé, l'objet s'élève et flotte.
 */
export function createPedestal(artwork, modelLibrary) {
  const group = new THREE.Group();

  const base = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.0, 0.9), pedestalMaterial);
  base.position.y = 0.5;
  const top = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.06, 1.0), pedestalMaterial);
  top.position.y = 1.03;
  const stripe = new THREE.Mesh(
    new THREE.BoxGeometry(0.92, 0.05, 0.92),
    std(artwork.color, { emissive: artwork.color, emissiveIntensity: 0.3 }),
  );
  stripe.position.y = 0.12;
  group.add(base, top, stripe);

  const factory = MODELS[artwork.model] ?? MODELS.orb;
  let model = factory(artwork.color);
  const holder = new THREE.Group();
  const BASE_Y = 1.06;
  holder.position.y = BASE_Y;
  holder.add(model.object);
  group.add(holder);

  let mixer = null;
  modelLibrary?.load(artwork.model).then((loaded) => {
    if (!loaded) return;
    holder.remove(model.object);
    model = { object: normalizeModel(loaded.object, loaded.rotation) };
    holder.add(model.object);
    // Animations du modèle (ex. le cœur qui bat)
    if (loaded.animations.length) {
      mixer = new THREE.AnimationMixer(loaded.object);
      loaded.animations.forEach((clip) => mixer.clipAction(clip).play());
    }
  });

  let lift = 0;
  const state = {
    group,
    hovered: false,
    /** Animation : rotation lente, pièces mobiles, lévitation au survol. */
    update(t, dt) {
      lift += ((state.hovered ? 1 : 0) - lift) * (1 - Math.exp(-dt * 5));
      holder.rotation.y += dt * (0.4 + lift * 0.6);
      holder.position.y = BASE_Y + lift * (0.2 + Math.sin(t * 2.4) * 0.05);
      mixer?.update(dt);
      if (model.spin) model.spin.rotation[model.spinAxis] += dt * 2;
      if (model.pulse) model.pulse.scale.setScalar(1 + Math.sin(t * 3) * 0.04);
    },
  };
  return state;
}
