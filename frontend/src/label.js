import { esc } from './a11y-view.js';

const FADE_MS = 280; // apparition du cadre avant la frappe
const CHAR_MS = 14; // délai entre deux lettres

/**
 * Cartel de l'œuvre visée : le cadre apparaît en fondu, puis le texte se tape lettre
 * par lettre, chaque lettre grossissant puis revenant à sa taille (effet « pop »).
 * Les lecteurs d'écran reçoivent le texte complet d'un coup (zone sr-only).
 */
export function createLabel(el, { reducedMotion = false } = {}) {
  let raf = 0;
  let timer = 0;
  let current = null;

  const visual = document.createElement('div');
  visual.setAttribute('aria-hidden', 'true');
  const live = document.createElement('div');
  live.className = 'sr-only';
  live.setAttribute('aria-live', 'polite');
  el.removeAttribute('aria-live');
  el.removeAttribute('role');
  el.append(visual, live);

  /** Découpe un texte en mots insécables contenant des lettres animables. */
  function typed(text, letters) {
    const frag = document.createDocumentFragment();
    text.split(' ').forEach((word, i) => {
      if (i > 0) frag.append(' ');
      const w = document.createElement('span');
      w.className = 'word';
      for (const ch of Array.from(word)) {
        const s = document.createElement('span');
        s.className = 'ch';
        s.textContent = ch;
        w.append(s);
        letters.push(s);
      }
      frag.append(w);
    });
    return frag;
  }

  function stop() {
    cancelAnimationFrame(raf);
    clearTimeout(timer);
  }

  function show(artwork) {
    if (current === artwork) return;
    stop();
    current = artwork;

    const letters = [];
    visual.innerHTML = '';
    const h2 = document.createElement('h2');
    h2.append(typed(`${artwork.icon} ${artwork.title}`, letters));
    if (artwork.fictional) {
      const badge = document.createElement('span');
      badge.className = 'badge badge-future ch';
      badge.textContent = 'FUTUR';
      h2.append(' ', badge);
      letters.push(badge);
    }
    const p = document.createElement('p');
    p.append(typed(`${artwork.year} · ${artwork.summary}`, letters));
    const hint = document.createElement('p');
    hint.className = 'hint';
    hint.append(typed('E / clic : en savoir plus', letters));
    visual.append(h2, p, hint);
    live.innerHTML = `${esc(artwork.title)}, ${esc(artwork.year)}. ${esc(artwork.summary)}`;

    el.classList.remove('hidden');
    void el.offsetWidth; // relance la transition de fondu
    el.classList.add('visible');

    if (reducedMotion) {
      letters.forEach((s) => s.classList.add('shown'));
      return;
    }
    timer = setTimeout(() => {
      const start = performance.now();
      let revealed = 0;
      const tick = (now) => {
        const target = Math.min(letters.length, Math.floor((now - start) / CHAR_MS) + 1);
        for (; revealed < target; revealed++) letters[revealed].classList.add('on');
        if (revealed < letters.length) raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    }, FADE_MS);
  }

  function hide() {
    if (!current) return;
    stop();
    current = null;
    el.classList.remove('visible');
    timer = setTimeout(() => el.classList.add('hidden'), FADE_MS);
  }

  return { show, hide };
}
