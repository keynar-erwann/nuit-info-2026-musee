/** Vue accessible (sans 3D) : mêmes données, navigation au clavier, lecteur d'écran. */

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function renderA11yView(container, data, { onOpen, onBack }) {
  const rooms = [...data.rooms].sort((a, b) => a.order - b.order);
  container.innerHTML = `
    <div class="a11y-top">
      <h1 id="a11y-title">${esc(data.museum.name)}</h1>
      <button class="btn" type="button" id="a11y-back">Passer à la visite 3D</button>
    </div>
    <p class="tagline">${esc(data.museum.tagline)}</p>
    <p>${esc(data.museum.intro)}</p>
    <nav aria-label="Salles du musée"><ul>
      ${rooms.map((r) => `<li><a href="#salle-${esc(r.id)}">${esc(r.name)}</a></li>`).join('')}
    </ul></nav>
    ${rooms
      .map(
        (r) => `
      <section class="room-section" id="salle-${esc(r.id)}" style="--room-color:${esc(r.color)}" aria-labelledby="titre-${esc(r.id)}">
        <h2 id="titre-${esc(r.id)}">${esc(r.name)}</h2>
        <p>${esc(r.description)}</p>
        <ul class="grid" role="list">
          ${data.artworks
            .filter((a) => a.room === r.id)
            .map(
              (a) => `
            <li><button class="card" type="button" data-id="${esc(a.id)}">
              <span class="icon" aria-hidden="true">${esc(a.icon)}</span>
              <span class="year">${esc(a.year)}${a.fictional ? ' <span class="badge badge-future">FUTUR</span>' : ''}</span>
              <strong>${esc(a.title)}</strong>
              <p>${esc(a.summary)}</p>
            </button></li>`,
            )
            .join('')}
        </ul>
      </section>`,
      )
      .join('')}
  `;
  container.querySelector('#a11y-back').addEventListener('click', onBack);
  container.addEventListener('click', (e) => {
    const card = e.target.closest('.card');
    if (card) onOpen(card.dataset.id, card);
  });
}

export function renderDetail(artwork, roomName, credit = null) {
  return `
    <div class="icon" aria-hidden="true">${esc(artwork.icon)}</div>
    <h2 id="detail-title">${esc(artwork.title)}${
      artwork.fictional ? ' <span class="badge badge-future">FUTUR</span>' : ''
    }</h2>
    <p class="meta">${esc(artwork.year)} · ${esc(artwork.authors)}</p>
    <p class="meta" style="color:var(--muted)">Salle : ${esc(roomName)}</p>
    ${
      artwork.fictional
        ? '<p><em>Souvenir du futur : cette invention n\'a pas encore eu lieu… à vous de la construire !</em></p>'
        : ''
    }
    <p><strong>${esc(artwork.summary)}</strong></p>
    <p>${esc(artwork.details)}</p>
    <h3>Impact</h3>
    <p>${esc(artwork.impact)}</p>
    ${
      credit
        ? `<p class="credit">Modèle 3D : <a href="${esc(credit.url)}" target="_blank" rel="noopener">${esc(credit.title)}</a>
           par ${esc(credit.author)} — licence ${esc(credit.license)} (Sketchfab)</p>`
        : ''
    }
  `;
}

export { esc };
