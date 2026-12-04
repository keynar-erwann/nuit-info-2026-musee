const CHAR_MS = 22;

const STATES = {
  idle: '',
  connecting: 'Connexion de la voix…',
  listening: '🟢 vous écoute',
  thinking: '💭 réfléchit…',
  speaking: '🔊 parle',
};

/**
 * Boîte de dialogue façon jeu vidéo : plaque du nom, texte tapé lettre à lettre,
 * indicateur « suite » quand la réplique est complète, champ de saisie (T) et état du micro (M).
 */
export function createDialogueBox(root, { reducedMotion = false, onSubmit } = {}) {
  root.innerHTML = `
    <div class="dlg-plate"><span class="dlg-name"></span><span class="dlg-role"></span></div>
    <p class="dlg-visitor hidden"></p>
    <p class="dlg-text" aria-hidden="true"></p>
    <span class="dlg-next hidden" aria-hidden="true">▼</span>
    <div class="sr-only dlg-live" aria-live="polite"></div>
    <form class="dlg-form">
      <label class="sr-only" for="dlg-input">Votre réponse</label>
      <input id="dlg-input" type="text" maxlength="500" autocomplete="off" placeholder="T : écrire une réponse…" />
      <button class="btn btn-small btn-primary" type="submit">Envoyer</button>
    </form>
    <div class="dlg-footer">
      <span class="dlg-status" role="status"></span>
      <span class="dlg-mic" aria-live="polite"></span>
      <span class="dlg-keys"><kbd>M</kbd> micro · <kbd>T</kbd> écrire · <kbd>Espace</kbd> passer · <kbd>Échap</kbd> au revoir</span>
    </div>
    <p class="dlg-note hidden" role="status"></p>`;
  const q = (s) => root.querySelector(s);
  const nameEl = q('.dlg-name');
  const roleEl = q('.dlg-role');
  const visitorEl = q('.dlg-visitor');
  const textEl = q('.dlg-text');
  const nextEl = q('.dlg-next');
  const liveEl = q('.dlg-live');
  const form = q('.dlg-form');
  const input = q('#dlg-input');
  const statusEl = q('.dlg-status');
  const micEl = q('.dlg-mic');
  const noteEl = q('.dlg-note');

  let open = false;
  let npcName = '';
  let target = '';
  let shown = 0;
  let final = false;
  let raf = 0;
  let last = 0;

  function render() {
    textEl.textContent = target.slice(0, shown);
    const done = shown >= target.length && final;
    nextEl.classList.toggle('hidden', !done);
  }

  function tick(now) {
    raf = 0;
    if (shown < target.length) {
      const n = Math.max(1, Math.floor((now - last) / CHAR_MS));
      if (now - last >= CHAR_MS) {
        shown = Math.min(target.length, shown + n);
        last = now;
        render();
      }
      raf = requestAnimationFrame(tick);
    }
  }

  /** Réplique du PNJ (texte croissant pendant la parole, puis final). */
  function setNpcLine(text, { final: isFinal = true } = {}) {
    if (!text.startsWith(target.slice(0, shown))) shown = 0; // nouvelle réplique
    target = text;
    final = isFinal;
    if (reducedMotion) shown = target.length;
    render();
    if (!raf && shown < target.length) {
      last = performance.now();
      raf = requestAnimationFrame(tick);
    }
    if (isFinal) liveEl.textContent = `${npcName} : ${text}`;
  }

  function setVisitorLine(text) {
    visitorEl.textContent = `Vous : ${text}`;
    visitorEl.classList.toggle('hidden', !text);
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = input.value.trim();
    input.value = '';
    if (text) onSubmit?.(text);
  });

  return {
    input,
    get isOpen() {
      return open;
    },
    open({ name, role, tint }) {
      open = true;
      npcName = name;
      nameEl.textContent = name;
      roleEl.textContent = role ?? '';
      root.style.setProperty('--tint', tint ?? '#7b6cf6');
      target = '';
      shown = 0;
      final = false;
      setVisitorLine('');
      textEl.textContent = '…';
      nextEl.classList.add('hidden');
      noteEl.classList.add('hidden');
      statusEl.textContent = '';
      micEl.textContent = '';
      root.classList.remove('hidden');
    },
    close() {
      open = false;
      cancelAnimationFrame(raf);
      raf = 0;
      input.blur();
      root.classList.add('hidden');
    },
    setLine(speaker, text, opts) {
      if (speaker === 'visitor') setVisitorLine(text);
      else setNpcLine(text, opts);
    },
    /** Révèle toute la réplique en cours. */
    skip() {
      shown = target.length;
      render();
    },
    setState(state) {
      if (state === 'connecting') statusEl.textContent = STATES.connecting;
      else statusEl.textContent = STATES[state] ? `${npcName} ${STATES[state]}` : '';
    },
    setMic(on) {
      micEl.textContent = on ? '🎙️ micro ouvert' : '🔇 micro coupé';
    },
    setNote(text) {
      noteEl.textContent = text ?? '';
      noteEl.classList.toggle('hidden', !text);
    },
    focusInput() {
      input.focus();
    },
  };
}
