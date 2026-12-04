/* Bruits de pas synthétisés (Web Audio, aucun fichier son) : un « toc » de talon grave + un léger
   frottement de semelle, avec un écho court de grande salle. Chaque pas varie un peu (hauteur,
   volume) pour ne pas sonner comme une boucle. Touche P : couper / remettre les pas. */

const STORAGE_KEY = 'musee-pas';

export function createFootsteps() {
  let ctx = null;
  let out = null;
  let noise = null;
  let enabled = localStorage.getItem(STORAGE_KEY) !== 'off';

  function init() {
    ctx = new AudioContext();
    // Bruit blanc partagé par tous les pas (frottement de semelle).
    noise = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.5), ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

    out = ctx.createGain();
    out.gain.value = 0.28;
    out.connect(ctx.destination);

    // Écho de grande salle : retard court, réinjecté et assourdi.
    const delay = ctx.createDelay(0.5);
    delay.delayTime.value = 0.085;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.3;
    const damp = ctx.createBiquadFilter();
    damp.type = 'lowpass';
    damp.frequency.value = 1400;
    out.connect(delay);
    delay.connect(damp).connect(feedback).connect(delay);
    damp.connect(ctx.destination);
  }

  /** Joue un pas ; `run` : pas de course, plus appuyé. */
  function step(run = false) {
    if (!enabled) return;
    if (!ctx) init();
    if (ctx.state === 'suspended') ctx.resume();
    const t = ctx.currentTime + 0.005;
    const vary = 0.85 + Math.random() * 0.3;
    const level = (run ? 1 : 0.7) * (0.85 + Math.random() * 0.3);

    // Talon : sinus grave qui chute vite (le « toc » sur le parquet).
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(130 * vary, t);
    osc.frequency.exponentialRampToValueAtTime(55, t + 0.09);
    const heel = ctx.createGain();
    heel.gain.setValueAtTime(0.0001, t);
    heel.gain.exponentialRampToValueAtTime(level, t + 0.004);
    heel.gain.exponentialRampToValueAtTime(0.0001, t + 0.13);
    osc.connect(heel).connect(out);
    osc.start(t);
    osc.stop(t + 0.15);

    // Semelle : bruit filtré, bref, un peu après le talon.
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 1600 * vary;
    band.Q.value = 0.9;
    const sole = ctx.createGain();
    sole.gain.setValueAtTime(0.0001, t + 0.01);
    sole.gain.exponentialRampToValueAtTime(level * 0.35, t + 0.016);
    sole.gain.exponentialRampToValueAtTime(0.0001, t + 0.08);
    src.connect(band).connect(sole).connect(out);
    src.start(t + 0.01, Math.random() * 0.4, 0.09);
  }

  return {
    step,
    get enabled() {
      return enabled;
    },
    toggle() {
      enabled = !enabled;
      localStorage.setItem(STORAGE_KEY, enabled ? 'on' : 'off');
      return enabled;
    },
  };
}
