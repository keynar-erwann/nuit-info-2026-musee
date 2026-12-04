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
  const connectButton = el('button', { class: 'btn btn-ai', type: 'button', text: '✨ Connecter mon IA', onclick: () => openConnect() });
  startCard.querySelector('.start-actions')?.append(connectButton, bookButton);
  startCard.querySelector('.controls-help')?.after(startCode);

  // Budget voix du jour (les voix des PNJ sont payantes) : affiché pour que le visiteur comprenne
  // pourquoi elles peuvent s'arrêter.
  const budgetLine = el('p', { class: 'visit-start visit-budget hidden', role: 'status' });
  startCode.after(budgetLine);
  const money = (v) => `${Number(v).toFixed(2).replace('.', ',')} $`;
  async function refreshBudget() {
    try {
      const res = await fetch('/api/quotas');
      if (!res.ok) return;
      const { budget } = await res.json();
      budgetLine.textContent = budget.epuise
        ? `Budget voix du jour épuisé (${money(budget.budget_usd)}) : les visiteurs ne parlent plus à voix haute jusqu'à demain, mais leurs répliques restent affichées.`
        : `Budget voix du jour : ${money(budget.depense_usd)} utilisés sur ${money(budget.budget_usd)}. Les voix s'arrêtent quand il est épuisé.`;
      budgetLine.classList.toggle('visit-budget-out', budget.epuise);
      budgetLine.classList.remove('hidden');
    } catch { /* pas de backend */ }
  }
  refreshBudget();
  setInterval(() => { if (!document.hidden) refreshBudget(); }, 60000);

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

  // --- « Connecter mon IA » : brancher Claude, ChatGPT… sur le serveur MCP du musée ---------------
  const MCP_URL = `${location.origin}/mcp/`;
  const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const connect = el('section', { id: 'connect-ai', class: 'panel connect hidden', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Connecter mon IA' });
  document.body.append(connect);
  const closeConnect = () => { connect.classList.add('hidden'); connectButton.focus(); };
  connect.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); closeConnect(); } });

  function copyRow(label, value, { mono = true } = {}) {
    const status = el('span', { class: 'connect-copied', role: 'status' });
    const button = el('button', { class: 'btn btn-small', type: 'button', text: 'Copier', onclick: async () => {
      try {
        await navigator.clipboard.writeText(value);
        status.textContent = 'Copié !';
      } catch {
        status.textContent = 'Sélectionnez le texte et copiez-le.';
      }
      setTimeout(() => { status.textContent = ''; }, 2500);
    } });
    return el('div', { class: 'connect-row' },
      el('span', { class: 'connect-label', text: label }),
      el('div', { class: 'connect-value' }, el(mono ? 'code' : 'span', { text: value }), button),
      status);
  }
  function steps(title, items, link) {
    return el('details', { class: 'connect-client' },
      el('summary', { text: title }),
      el('ol', {}, items.map((item) => el('li', {}, item))),
      link && el('p', {}, el('a', { href: link.href, target: '_blank', rel: 'noopener', text: link.text })));
  }

  function openConnect() {
    const cursorConfig = btoa(JSON.stringify({ url: MCP_URL }));
    const vscodeConfig = encodeURIComponent(JSON.stringify({ name: 'musee-2046', type: 'http', url: MCP_URL }));
    const codeText = code ?? '······';
    connect.replaceChildren(
      el('button', { class: 'close', type: 'button', 'aria-label': 'Fermer', text: '×', onclick: closeConnect }),
      el('h2', { text: 'Connecter mon IA' }),
      el('p', { class: 'guestbook-hint', text: 'Branchez votre assistant (Claude, ChatGPT, Cursor…) sur le musée : il pourra le parcourir, vous y guider et signer le livre d\'or pour vous.' }),
      isLocal && el('p', { class: 'connect-warning', text: 'Vous êtes sur une adresse locale : Claude et ChatGPT en ligne ne peuvent pas la joindre. Utilisez le musée en ligne, ou un client installé sur ce poste (Claude Code, Cursor).' }),
      copyRow('1. Adresse du serveur MCP du musée', MCP_URL),
      copyRow('2. Votre code de visite (à donner à l\'IA pour qu\'elle agisse ici)', codeText),
      el('h3', { text: '3. Ajoutez le musée dans votre assistant' }),
      steps('Claude (claude.ai ou application)', [
        'Ouvrez Paramètres → Connecteurs.',
        'Choisissez « Ajouter un connecteur personnalisé ».',
        'Nom : Musée 2046 · URL : collez l\'adresse du serveur MCP.',
        'Dans une conversation, activez le connecteur puis parlez au musée.',
      ], { href: 'https://claude.ai/settings/connectors', text: 'Ouvrir les connecteurs de Claude ↗' }),
      steps('ChatGPT', [
        'Ouvrez Paramètres → Applications et connecteurs.',
        'Activez le mode développeur (Paramètres avancés) si « Créer » n\'apparaît pas.',
        'Créez un connecteur : nom Musée 2046, URL du serveur MCP, sans authentification.',
        'Dans une conversation, ajoutez le connecteur depuis le menu « + ».',
      ], { href: 'https://chatgpt.com/#settings/Connectors', text: 'Ouvrir les connecteurs de ChatGPT ↗' }),
      el('details', { class: 'connect-client' },
        el('summary', { text: 'Cursor, VS Code, Claude Code' }),
        el('p', {},
          el('a', { class: 'btn btn-small', href: `cursor://anysphere.cursor-deeplink/mcp/install?name=musee-2046&config=${cursorConfig}`, text: 'Installer dans Cursor' }), ' ',
          el('a', { class: 'btn btn-small', href: `vscode:mcp/install?${vscodeConfig}`, text: 'Installer dans VS Code' })),
        copyRow('Claude Code (terminal)', `claude mcp add --transport http musee-2046 ${MCP_URL}`)),
      el('h3', { text: '4. Essayez' }),
      copyRow('Une visite guidée', `Mon code de visite du Musée 2046 est ${codeText}. Emmène-moi voir le télescope James Webb et raconte-le-moi.`, { mono: false }),
      copyRow('La galerie', 'Fais-moi visiter le Musée 2046 : montre-moi la galerie.', { mono: false }),
      el('p', { class: 'guestbook-hint', text: 'Rien ne bouge sans vous : chaque déplacement proposé par l\'IA s\'affiche ici et attend votre accord (touche O).' }),
    );
    connect.classList.remove('hidden');
    connect.querySelector('.connect-value button')?.focus();
  }

  return {
    get code() { return code; },
    get prompting() { return Boolean(prompt); },
    openBook,
    openConnect,
  };
}
