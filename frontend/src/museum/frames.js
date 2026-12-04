import * as THREE from 'three';

const W = 512;
const H = 640;

function wrapText(ctx, text, maxWidth) {
  const words = text.split(' ');
  const lines = [];
  let line = '';
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** Dessine l'affiche d'une œuvre (générée par code) dans un canvas. */
export function drawPoster(artwork) {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  // Fond dégradé
  const base = new THREE.Color(artwork.color);
  const dark = base.clone().multiplyScalar(0.35);
  const grad = ctx.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, `#${base.getHexString()}`);
  grad.addColorStop(1, `#${dark.getHexString()}`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // Motif de cercles concentriques
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.lineWidth = 2;
  for (let r = 60; r < 600; r += 45) {
    ctx.beginPath();
    ctx.arc(W / 2, 250, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Icône
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '150px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif';
  ctx.fillText(artwork.icon, W / 2, 250);

  // Année
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 64px system-ui, "Segoe UI", sans-serif';
  ctx.fillText(String(artwork.year), W / 2, 75);

  // Titre
  ctx.font = 'bold 36px system-ui, "Segoe UI", sans-serif';
  const lines = wrapText(ctx, artwork.title, W - 70).slice(0, 3);
  lines.forEach((l, i) => ctx.fillText(l, W / 2, 440 + i * 44));

  // Bandeau « FUTUR »
  if (artwork.fictional) {
    ctx.save();
    ctx.translate(W - 90, 90);
    ctx.rotate(Math.PI / 4);
    ctx.fillStyle = '#ff5fa2';
    ctx.fillRect(-140, -22, 280, 44);
    ctx.fillStyle = '#1a0010';
    ctx.font = 'bold 26px system-ui, sans-serif';
    ctx.fillText('FUTUR', 0, 2);
    ctx.restore();
  }

  // Halo de la lampe de tableau (éclairage peint, sans lumière dynamique)
  const halo = ctx.createRadialGradient(W / 2, -80, 40, W / 2, -80, H * 0.95);
  halo.addColorStop(0, 'rgba(255,236,200,0.28)');
  halo.addColorStop(1, 'rgba(255,236,200,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, W, H);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

// Or véritable (métal) : reflète l'environnement (RoomEnvironment, voir main.js).
const frameMaterial = new THREE.MeshStandardMaterial({ color: 0xd4a640, metalness: 1, roughness: 0.32 });
const matMaterial = new THREE.MeshStandardMaterial({ color: 0xece3cf, roughness: 0.9 });
const brassMaterial = new THREE.MeshStandardMaterial({ color: 0xb8913a, metalness: 1, roughness: 0.4 });
const lampGlowMaterial = new THREE.MeshBasicMaterial({ color: 0xfff1d0 });

const PW = 1.6; // affiche
const PH = 2.0;
const MAT = 0.1; // marie-louise
const FRAME = 0.16; // largeur de la baguette

/** Cadre mouluré : rectangle évidé, extrudé avec biseau (partagé par tous les tableaux). */
const frameGeometry = (() => {
  const a = PW / 2 + MAT + FRAME;
  const b = PH / 2 + MAT + FRAME;
  const ia = PW / 2 + MAT;
  const ib = PH / 2 + MAT;
  const shape = new THREE.Shape().moveTo(-a, -b).lineTo(a, -b).lineTo(a, b).lineTo(-a, b).lineTo(-a, -b);
  shape.holes.push(new THREE.Path().moveTo(-ia, -ib).lineTo(-ia, ib).lineTo(ia, ib).lineTo(ia, -ib).lineTo(-ia, -ib));
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.05, bevelEnabled: true, bevelThickness: 0.035, bevelSize: 0.045, bevelSegments: 2, curveSegments: 1,
  });
  geo.translate(0, 0, -0.02);
  return geo;
})();
const matGeometry = new THREE.PlaneGeometry(PW + MAT * 2 + 0.02, PH + MAT * 2 + 0.02);
const lampArmGeometry = new THREE.CylinderGeometry(0.015, 0.015, 0.32, 8).rotateX(Math.PI / 2);
const lampHoodGeometry = new THREE.CylinderGeometry(0.05, 0.05, 0.7, 12, 1).rotateZ(Math.PI / 2);
const lampGlowGeometry = new THREE.PlaneGeometry(0.66, 0.05).rotateX(Math.PI / 2);

/**
 * Crée un tableau (affiche 1,6 m × 2 m, marie-louise, cadre doré mouluré, lampe) centré sur l'origine, face +Z.
 * Survolé, il se détache légèrement du mur et flotte doucement.
 */
export function createFrame(artwork) {
  const group = new THREE.Group();
  const base = new THREE.Vector3();
  const normal = new THREE.Vector3();
  let lift = 0;
  const state = {
    group,
    hovered: false,
    /** À appeler une fois le tableau placé sur son mur. */
    setBase() {
      base.copy(group.position);
      normal.set(0, 0, 1).applyQuaternion(group.quaternion);
    },
    update(t, dt) {
      lift += ((state.hovered ? 1 : 0) - lift) * (1 - Math.exp(-dt * 6));
      if (lift < 0.001 && !state.hovered) return;
      group.position.copy(base).addScaledVector(normal, 0.14 * lift);
      group.position.y += Math.sin(t * 2.2) * 0.035 * lift;
    },
  };
  group.add(new THREE.Mesh(frameGeometry, frameMaterial));

  const mat = new THREE.Mesh(matGeometry, matMaterial);
  mat.position.z = 0.01;
  group.add(mat);

  const poster = new THREE.Mesh(new THREE.PlaneGeometry(PW, PH), new THREE.MeshBasicMaterial({ map: drawPoster(artwork) }));
  poster.position.z = 0.02;
  group.add(poster);

  // Lampe de tableau en laiton au-dessus du cadre
  const top = PH / 2 + MAT + FRAME;
  const arm = new THREE.Mesh(lampArmGeometry, brassMaterial);
  arm.position.set(0, top + 0.16, 0.12);
  const hood = new THREE.Mesh(lampHoodGeometry, brassMaterial);
  hood.position.set(0, top + 0.16, 0.28);
  const glowStrip = new THREE.Mesh(lampGlowGeometry, lampGlowMaterial);
  glowStrip.position.set(0, top + 0.105, 0.28);
  group.add(arm, hood, glowStrip);

  return state;
}
