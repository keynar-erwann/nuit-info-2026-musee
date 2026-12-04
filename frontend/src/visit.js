/* Visite « pilotable par une IA » (défi Cyberg, serveur MCP) et livre d'or.

   - Le site ouvre une visite (POST /api/visit) et affiche son code : le visiteur le donne à son
     assistant IA, qui peut alors agir dans CE musée via le serveur MCP.
   - Le navigateur interroge le serveur toutes les 2 s : une demande de téléportation venant de
     l'IA s'affiche et n'est exécutée que si le visiteur l'accepte (O) ; N ou 20 s = refus.
   - Le livre d'or (lecture + signature) partage son stockage avec les tools MCP. */

const POLL_MS = 2000;
const PROMPT_SECONDS = 20;

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) node.append(c.nodeType ? c : document.createTextNode(c));
  return node;
}

/**
 * @param {object} hooks
 * @param {() => string|null} hooks.getArtworkId œuvre visée (envoyée au serveur)
 * @param {(artworkId: string) => boolean} hooks.teleport déplace le visiteur ; false si impossible
 * @param {() => boolean} hooks.canPrompt le visiteur est-il dans le musée 3D (pas en pause) ?
 * @param {HTMLElement} hooks.startCard carte de l'écran d'accueil (code + bouton livre d'or)
 */
export function createVisit({ getArtworkId, teleport, canPrompt, startCard }) {
  let code = null;
  let prompt = null; // { event, timer, remaining }

  // --- Code de visite -----------------------------------------------------------------------
  const badge = el('div', { id: 'visit-badge', class: 'visit-badge hidden', title: 'Donnez ce code à votre assistant IA (serveur MCP du musée)' });
  const startCode = el('p', { class: 'visit-start hidden' });
  const bookButton = el('button', { class: 'btn', type: 'button', text: 'Livre d\'or', onclick: () => openBook() });
  document.body.append(badge);
  startCard.querySelector('.start-actions')?.append(bookButton);
  startCard.querySelector('.controls-help')?.after(startCode);

  function showCode() {
    badge.replaceChildren('Code IA ', el('b', { text: code }));
    badge.classList.remove('hidden');
    startCode.replaceChildren('Code de visite pour votre assistant IA (serveur MCP) : ', el('b', { text: code }));
    startCode.classList.remove('hidden');
  }

  // --- Demande de téléportation ---------------------------------------------------------------
  const promptEl = el('div', { id: 'visit-prompt', class: 'visit-prompt hidden', role: 'alertdialog', 'aria-live': 'assertive' });
  document.body.append(promptEl);

  async function answer(accepted) {
    if (!prompt) return;
    const { event, timer } = prompt;
    clearInterval(timer);
    prompt = null;
    promptEl.classList.add('hidden');
    const done = accepted && teleport(event.artwork);
    await fetch(`/api/visit/${code}/events/${event.id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accepted: Boolean(done) }),
    }).catch(() => {});
  }

  function ask(event) {
    if (prompt) return; // une demande à la fois : les suivantes expireront côté serveur
    const count = el('span', { text: String(PROMPT_SECONDS) });
    promptEl.replaceChildren(
      el('p', { class: 'visit-prompt-title', text: 'Une IA propose de vous emmener' }),
      el('p', {}, 'devant « ', el('b', { text: event.title }), ' ».'),
      el('p', { class: 'visit-prompt-keys' }, el('kbd', { text: 'O' }), ' accepter · ', el('kbd', { text: 'N' }), ' refuser · ', count, ' s'),
      el('div', { class: 'visit-prompt-buttons' },
        el('button', { class: 'btn btn-primary', type: 'button', text: 'Accepter', onclick: () => answer(true) }),
        el('button', { class: 'btn', type: 'button', text: 'Refuser', onclick: () => answer(false) })),
    );
    promptEl.classList.remove('hidden');
    prompt = { event, remaining: PROMPT_SECONDS, timer: setInterval(() => {
      if (!prompt) return;
      prompt.remaining -= 1;
      count.textContent = String(prompt.remaining);
      if (prompt.remaining <= 0) answer(false);
    }, 1000) };
  }

  document.addEventListener('keydown', (e) => {
    if (!prompt || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (e.code === 'KeyO') answer(true);
    else if (e.code === 'KeyN') answer(false);
  });

  // --- Boucle d'interrogation ------------------------------------------------------------------
  async function poll() {
    if (!code || document.hidden) return;
    try {
      const artwork = getArtworkId();
      const res = await fetch(`/api/visit/${code}/events${artwork ? `?artwork=${encodeURIComponent(artwork)}` : ''}`);
      if (res.status === 404) return start(); // serveur redémarré : nouvelle visite
      if (!res.ok) return;
      const { events } = await res.json();
      for (const event of events) {
        if (event.type !== 'teleport') continue;
        if (canPrompt()) ask(event);
        else fetch(`/api/visit/${code}/events/${event.id}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accepted: false }),
        }).catch(() => {});
      }
    } catch { /* réseau : on réessaiera */ }
  }

  async function start() {
    try {
      const res = await fetch('/api/visit', { method: 'POST' });
      if (!res.ok) return;
      ({ code } = await res.json());
      showCode();
    } catch { /* pas de backend : pas de visite pilotable */ }
  }
  start().then(() => setInterval(poll, POLL_MS));

  // --- Livre d'or -------------------------------------------------------------------------------
  const book = el('section', { id: 'guestbook', class: 'panel guestbook hidden', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Livre d\'or' });
  document.body.append(book);

  function closeBook() {
    book.classList.add('hidden');
    bookButton.focus();
  }
  book.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); closeBook(); }
  });

  async function openBook(status = '') {
    let entries = [];
    try {
      const res = await fetch('/api/guestbook?limit=40');
      if (res.ok) ({ entries } = await res.json());
    } catch { /* affiché vide */ }
    const name = el('input', { maxlength: '40', required: true, autocomplete: 'name' });
    const message = el('textarea', { maxlength: '280', required: true, rows: '3' });
    const note = el('p', { class: 'guestbook-status', role: 'status', text: status });
    const form = el('form', { class: 'guestbook-form', onsubmit: async (e) => {
      e.preventDefault();
      note.textContent = 'Envoi…';
      try {
        const res = await fetch('/api/guestbook', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: name.value, message: message.value, artwork: getArtworkId(), code }),
        });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || res.statusText);
        openBook('Merci, votre mot est dans le livre d\'or.');
      } catch (err) {
        note.textContent = `Message refusé : ${typeof err.message === 'string' ? err.message : 'réessayez'}`;
      }
    } },
      el('label', {}, 'Votre nom', name),
      el('label', {}, 'Votre message (280 caractères)', message),
      el('div', {}, el('button', { class: 'btn btn-primary', type: 'submit', text: 'Signer' })),
      note);
    book.replaceChildren(
      el('button', { class: 'close', type: 'button', 'aria-label': 'Fermer le livre d\'or', text: '×', onclick: closeBook }),
      el('h2', { text: 'Livre d\'or' }),
      el('p', { class: 'guestbook-hint', text: 'Les visiteurs… et leurs assistants IA (via le serveur MCP du musée) y laissent un mot.' }),
      el('div', { class: 'guestbook-list' }, entries.length
        ? entries.map((m) => el('blockquote', {},
            el('p', { text: m.message }),
            el('footer', {}, '— ', el('b', { text: m.name }),
              m.date ? ` · ${new Date(m.date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}` : '',
              m.via === 'ia' ? ' · via une IA' : '')))
        : el('p', { class: 'guestbook-hint', text: 'Le livre d\'or est encore vierge. À vous l\'honneur.' })),
      form);
    book.classList.remove('hidden');
    name.focus();
  }

  return {
    get code() { return code; },
    get prompting() { return Boolean(prompt); },
    openBook,
  };
}
