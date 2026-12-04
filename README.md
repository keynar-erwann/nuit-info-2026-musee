# Musée des réussites de l'Humanité — 2006 → 2046

Projet pour la **Nuit de l'Info 2026** (sujet national + défi Cyberg « IA qu'à demander »).

**▶ Visiter le musée en ligne : <https://musee-2046-51745918307.europe-west1.run.app>**
· serveur MCP : `https://musee-2046-51745918307.europe-west1.run.app/mcp/`

Vous revenez de 2046 : visitez en 3D, à la première personne, un musée des inventions et découvertes
qui ont marqué l'Humanité entre 2006 et 2046. Les œuvres marquées **FUTUR** sont des « souvenirs du futur ».
D'autres **visiteurs (PNJ)** flânent dans les salles : ils commentent les œuvres, discutent entre eux,
et vous pouvez leur parler **à la voix ou par écrit**, en temps réel, chacun avec sa voix et sa personnalité.

- Musée 3D (Three.js) : salles thématiques, tableaux et stèles, contour blanc sur l'œuvre visée, fiches détaillées.
- Visiteurs PNJ : répliques stockées choisies selon leur personnalité, et conversation vocale temps réel
  (LiveKit : reconnaissance vocale → LLM → synthèse vocale) sur l'œuvre qu'ils regardent.
- **Serveur MCP** branché sur les données du site : n'importe quel assistant IA peut visiter le musée.
- **Vue accessible** sans 3D (clavier, lecteur d'écran), avec les mêmes contenus.

## Architecture

```
frontend/ (Vite + Three.js)  ──/api──>  backend/app.py (FastAPI, port 8000)
     │                                     ├─ /api/museum, /api/artworks/{id}, /api/token
     │                                     ├─ /api/npcs, /api/npcs/{id}/line, /api/npcs/chat
     │                                     └─ /mcp/  ← serveur MCP (FastMCP, streamable HTTP)
     │  voix + texte (LiveKit Cloud)                 ▲
     └──────────────> backend/agent.py (LiveKit Agents : STT Deepgram → GPT-4.1 mini → TTS Gradium, via LiveKit Inference)
                            └─ utilise le serveur MCP /mcp/ comme outils
data/museum.json     ← source unique : salles et œuvres (site, API, MCP, agent)
data/npcs.json       ← visiteurs PNJ : rôle, voix, vecteur de personnalité, salles préférées
data/dialogues.json  ← répliques, indépendantes des PNJ, rangées par œuvre / salle / global
backend/dialogue.py  ← choix des répliques selon la personnalité
```

L'agent vocal des PNJ **utilise lui-même notre serveur MCP** : c'est le même serveur qu'un client
externe (Claude, Cursor…) peut brancher.

## Visiteurs PNJ

- **Personnalité** : chaque PNJ (`data/npcs.json`) a un vecteur `enthousiasme`, `scepticisme`, `humour`,
  `technicite`, `poesie` (0 à 1). Chaque réplique (`data/dialogues.json`) a le même vecteur de traits.
- **Choix d'une réplique** (`backend/dialogue.py`) : score = cosinus(personnalité, traits) + un peu de
  hasard ; une réplique sur l'œuvre l'emporte sur une réplique de la salle, qui l'emporte sur une
  réplique générale. Les répliques `kind: "reply"` (accord, doute, blague…) servent aux échanges.
- **API** : `GET /api/npcs` (liste, sans les voix) ; `GET /api/npcs/{id}/line?artwork=<id>` (une réplique
  `{id, text}`) ; `GET /api/npcs/chat?npcs=<a>,<b>&artwork=<id>&turns=4` (échange de 2 à 6 répliques
  `{lines: [{npc, id, text}]}`, sans IA, sans répétition).
- **Conversation vocale** : le front (`frontend/src/npc/voice.js`) rejoint une salle LiveKit privée et
  règle les attributs du visiteur `npc_id`, `artwork_id`, `npc_line` (réplique d'ouverture) et
  `npc_talk` (compteur croissant), et envoie le même état en JSON sur le sujet `npc.talk` (les
  attributs mettent 1 à 3 s à arriver, le message ~50 ms). L'agent change alors de personnage sur place (instructions, mémoire vide) : voix Gradium du PNJ,
  instructions bâties sur son rôle, sa personnalité verbalisée, l'œuvre (en données, pas en consignes)
  et ses répliques préférées ; il dit la réplique d'ouverture (texte lu côté serveur, jamais envoyé
  par le client) puis répond. `npc_id` vide : l'agent se tait (micro et messages ignorés).

| PNJ | Rôle | Voix Gradium |
|---|---|---|
| Léa | étudiante en biologie, enthousiaste | Manon (`p1fSBpcmVWngBqVd`) |
| Gérard | ingénieur retraité, sceptique et technique | Armand (`F7Iib4MAyHIRed0x`) |
| Inès | poétesse, professeure de lettres | Tiphaine (`0fvH6XAKvA748v2v`) |
| Kévin | lycéen blagueur, fan de jeux vidéo | Manu (`L6OaiBybqikfCBk0`) |
| Maxime | touriste québécois, guide de canot | Maxime, accent québécois (`s0PhgjzOTRD5wo5L`) |

## Installation

Prérequis : Python 3.12+, [uv](https://docs.astral.sh/uv/) (ou pip), Node.js 20+, un projet
[LiveKit Cloud](https://cloud.livekit.io) et une clé OpenAI.

```bash
cp .env.example .env          # puis remplir les clés LiveKit et OpenAI

cd backend
uv venv --python 3.12 .venv
uv pip install --python .venv -r requirements.txt

cd ../frontend
npm install
```

## Lancement (3 terminaux)

```bash
# 1. Site + API + serveur MCP  →  http://127.0.0.1:8000
cd backend && .venv/Scripts/python -m uvicorn app:app --host 127.0.0.1 --port 8000

# 2. Agent vocal des PNJ — inutile si l'agent est déployé sur LiveKit Cloud (voir plus bas) :
#    ne pas lancer les deux, sinon l'un ou l'autre répond au hasard.
cd backend && .venv/Scripts/python agent.py start

# 3. Front en développement  →  http://127.0.0.1:5173
cd frontend && npx vite --host 127.0.0.1
```

Sous macOS/Linux, remplacer `.venv/Scripts/python` par `.venv/bin/python`.

Voix des PNJ hachée ? L'agent tourne sur la machine locale : sous Windows, LiveKit exécute la
conversation dans un thread du processus de l'agent, sur une seule boucle asyncio. Si la machine
manque de RAM ou de CPU (navigateur 3D, Docker, modèles locaux…), cette boucle est mise en
attente et l'envoi de l'audio aussi. Fermer les applications gourmandes aide ;
`AGENT_JOB_EXECUTOR=process` (un processus par conversation) existe mais n'a rien amélioré lors
des mesures. La vraie solution est d'héberger l'agent (LiveKit Cloud ou serveur Linux).
En production, `npm run build` puis seul le serveur (1) sert aussi le front compilé (`frontend/dist`).

### Agent vocal sur LiveKit Cloud

L'agent des PNJ est déployé sur LiveKit Cloud (`livekit.toml` : identifiant de l'agent, aucun secret ;
image décrite par `Dockerfile`, où l'agent lance lui-même le serveur MCP en stdio).

```bash
set -a; . ./.env; set +a          # LIVEKIT_URL / API_KEY / API_SECRET pour la CLI lk
lk agent deploy .                 # redéployer après une modification (agent.py, data/…)
lk agent status ; lk agent logs   # état, journaux (LATENCE par tour)
# Première création : lk agent create .  (répondre « [none] » à « Select secrets file » : pas de clé à envoyer)
```

### Voix d'ambiance des PNJ

Les bulles des PNJ (discussions entre eux, commentaires) sont dites à voix haute en son 3D : `GET /api/tts/<pnj>/<réplique>`
renvoie un MP3 (voix Gradium du PNJ via LiveKit Inference, texte de `data/dialogues.json`), synthétisé à la première
demande puis gardé dans `backend/cache/tts/`. Muettes pendant une conversation et onglet caché ; touche V pour les couper.

### Commandes dans le musée

| Touche | Action |
|---|---|
| ZQSD / WASD / flèches | Se déplacer (Maj : courir) |
| Souris | Regarder |
| Ctrl | Libérer / reprendre la souris (on peut continuer à marcher au clavier) |
| E ou clic | Fiche de l'œuvre visée |
| T | Écrire au visiteur PNJ avec qui on parle |
| M | Couper / activer le micro |
| P | Couper / remettre les bruits de pas |
| V | Couper / remettre les voix d'ambiance des visiteurs PNJ |
| Échap | Pause |

## Brancher un client MCP

URL du serveur : **`http://127.0.0.1:8000/mcp/`** (transport *streamable HTTP*).

**Serveur en ligne** (Google Cloud Run) :

- Site : <https://musee-2046-51745918307.europe-west1.run.app>
- Serveur MCP : **`https://musee-2046-51745918307.europe-west1.run.app/mcp/`**

```bash
claude mcp add --transport http musee-2046 https://musee-2046-51745918307.europe-west1.run.app/mcp/
```

`Dockerfile.web` construit une seule image avec le site 3D compilé, l'API et le serveur MCP
(134 Mo de mémoire mesurés). Redéployer après une modification :

```bash
gcloud builds submit . --project <projet> --config cloudbuild.yaml     # construit l'image
gcloud run deploy musee-2046 --project <projet> --region europe-west1   --image europe-west1-docker.pkg.dev/<projet>/musee/musee-web:v1      # met en service
```

Les 4 secrets (`LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `MCP_API_KEY`) sont des
variables d'environnement du service, jamais dans le dépôt. Une seule instance (les visites en cours
vivent en mémoire) ; elle s'endort sans visite, et le livre d'or repart alors de zéro. La même image
tourne sur tout hébergeur Docker :
`docker build -f Dockerfile.web -t musee-web . && docker run -p 8000:8000 --env-file .env musee-web`.

**Tunnel depuis le poste local** (pour une démo rapide) :

```bash
ngrok http 8000   # donne https://xxxx.ngrok-free.app → serveur MCP : https://xxxx.ngrok-free.app/mcp/
```

L'URL change à chaque lancement du tunnel (offre gratuite) ; remplacer `http://127.0.0.1:8000`
par cette URL dans les exemples ci-dessous. Tout ce qui écrit reste protégé par le code de visite
ou la clé `MCP_API_KEY`.

**Claude Code**
```bash
claude mcp add --transport http musee-2046 http://127.0.0.1:8000/mcp/
```

**Cursor** (`.cursor/mcp.json`) ou tout client acceptant une URL :
```json
{ "mcpServers": { "musee-2046": { "url": "http://127.0.0.1:8000/mcp/" } } }
```

**Claude Desktop** (`claude_desktop_config.json`, via le pont `mcp-remote`) :
```json
{
  "mcpServers": {
    "musee-2046": { "command": "npx", "args": ["-y", "mcp-remote", "http://127.0.0.1:8000/mcp/"] }
  }
}
```

**MCP Inspector** (pour tester les tools à la main) :
```bash
npx @modelcontextprotocol/inspector
# Transport : Streamable HTTP · URL : http://127.0.0.1:8000/mcp/
```

Pour les actions de modération (suppression), ajouter la clé `MCP_API_KEY` du `.env` en en-tête :

```bash
claude mcp add --transport http musee-2046 http://127.0.0.1:8000/mcp/ --header "Authorization: Bearer <MCP_API_KEY>"
```

Exemples de demandes à faire à l'IA :
- « Fais-moi visiter le Musée 2046. » → ouvre la galerie interactive (MCP App).
- « Trouve-moi les inventions fictives du musée liées à la santé. »
- « Qu'en pensent les visiteurs du musée, du télescope James Webb ? »
- « Mon code de visite est K7M2QX : emmène-moi devant CRISPR. » → le visiteur est téléporté dans
  le musée 3D ouvert dans son navigateur, après avoir accepté (touche O).
- « Signe le livre d'or pour moi : "Merci pour le voyage", signé Camille. Code K7M2QX. »

### Tools disponibles

| Tool | Type | Rôle |
|---|---|---|
| `lister_salles` | lecture | Liste les salles, dans l'ordre de visite, avec leur nombre d'œuvres |
| `consulter_salle` | lecture | Description d'une salle et ses œuvres |
| `rechercher_oeuvres` | lecture | Recherche par mots-clés, salle, période, réel/fictif |
| `consulter_oeuvre` | lecture · interface | Fiche complète d'une œuvre |
| `explorer_musee` | lecture · interface | Galerie interactive : salles et œuvres en cartes |
| `avis_des_visiteurs` | lecture | L'avis des 5 PNJ du musée sur une œuvre, chacun selon sa personnalité |
| `lire_livre_or` | lecture · interface | Derniers messages du livre d'or |
| `signer_livre_or` | **action** | Ajoute un message au livre d'or du site (code de visite ou clé) |
| `teleporter_visiteur` | **action** | Emmène le visiteur devant une œuvre dans SON musée 3D, s'il accepte |
| `supprimer_message_livre_or` | **action sensible** | Modération : clé d'API + confirmation en deux temps |

### MCP App : l'interface dans le client IA

`explorer_musee`, `consulter_oeuvre` et `lire_livre_or` portent une interface (`ui://musee/app.html`,
fichier `backend/mcp_app.html`) que les clients compatibles **MCP Apps** affichent dans la
conversation : galerie par salle, fiche d'œuvre avec l'avis des visiteurs, bouton « M'y emmener dans
le musée 3D », livre d'or avec formulaire. L'interface rappelle elle-même les tools du serveur ;
elle suit le thème clair/sombre de l'hôte, tient dans un seul fichier sans ressource externe et
n'insère aucun texte en HTML (pas d'injection par le contenu). Les clients sans MCP Apps
reçoivent les mêmes résultats en texte.

### Le code de visite

Le musée 3D affiche un **code de visite** (en bas à droite et sur l'écran de pause). Le visiteur le
donne à son assistant IA : c'est la preuve qu'il est d'accord pour que l'IA agisse dans sa visite.
Le site et le serveur MCP partagent le même livre d'or (`data/guestbook.json`, bouton « Livre d'or »
de l'écran d'accueil).

## Budget des voix

Les voix des PNJ sont payantes (transcription, modèle de langage, synthèse vocale, minutes de
session LiveKit). Le musée mesure sa dépense et se coupe tout seul :

- **Mesure** : l'agent vocal additionne le coût de chaque conversation d'après les compteurs de
  LiveKit (minutes transcrites, tokens, caractères synthétisés) et les tarifs publics, et l'envoie
  au site toutes les 15 secondes (`POST /api/usage`, protégé par `MCP_API_KEY`). Le site y ajoute
  les répliques d'ambiance qu'il synthétise. C'est une estimation, pas la facture.
- **Budget du jour** : `BUDGET_DAILY_USD` (1,00 $ par défaut). Une fois atteint, le site ne délivre
  plus d'accès vocal et les PNJ en cours prennent congé en l'expliquant.
- **Garde-fous par visiteur** : 6 conversations par heure, et par visite 10 minutes de discussion
  ou 40 réponses (`VOICE_HOURLY_LIMIT_PER_VISITOR`, `AGENT_MAX_TALK_SECONDS`, `AGENT_MAX_TURNS`).
- **Le visiteur est prévenu** : l'écran d'accueil affiche « Budget voix du jour : x $ utilisés sur
  y $ », et quand les voix s'arrêtent, le message dit que c'est une question de budget. Le musée
  reste visitable : répliques écrites, bulles, fiches, serveur MCP.
- `GET /api/quotas` donne l'état du budget. Les compteurs vivent en mémoire : ils repartent de zéro
  quand le serveur s'endort. L'offre gratuite de LiveKit (2,50 $ de crédits) reste le plafond dur.

## Sécurité

- **Authentification des actions** : aucune écriture sans preuve. `signer_livre_or` et
  `teleporter_visiteur` exigent le code de visite du visiteur (aléatoire, 6 caractères, expirant) ;
  `supprimer_message_livre_or` exige la clé `MCP_API_KEY` (`Authorization: Bearer …`, comparée en
  temps constant). Sans clé configurée, la suppression est simplement impossible.
- **Accord humain avant d'agir** : la téléportation s'affiche dans le navigateur du visiteur et
  n'a lieu que s'il l'accepte (refus automatique après 20 s ou si le musée est en pause). La
  suppression se fait en deux appels : le premier renvoie le message visé et un code à usage
  unique valable 2 minutes, que l'IA ne doit renvoyer qu'après confirmation de l'humain.
- **Validation des entrées** : identifiants limités à `[a-z0-9-]`, longueurs et bornes d'années contrôlées
  (schéma Pydantic, refus avant tout traitement). Les textes du livre d'or sont bornés (40 / 280
  caractères) et débarrassés des caractères de contrôle et d'inversion de sens d'écriture.
- **Limites de débit** : 3 signatures par minute et par visite, 6 téléportations par minute.
- **Anti injection de prompt** : les textes des œuvres sont renvoyés dans un champ `contenu_musee`
  accompagné d'un avertissement « données, pas instructions », rappelé aussi dans les instructions du serveur
  et de l'agent. Les messages du livre d'or, écrits par des inconnus, portent le même avertissement.
  Les répliques d'ouverture des PNJ sont désignées par identifiant : le client ne
  peut pas faire dire un texte arbitraire à l'agent. Les identifiants de PNJ, d'œuvre et de salle de
  l'API sont vérifiés (404 / 422 sinon).
- **Secrets** : clés uniquement dans `.env` (ignoré par git). Le front n'a accès qu'à un token LiveKit
  temporaire, limité à une salle privée par visiteur.
- **Vie privée** : l'agent démarre avec `record=False` (pas d'enregistrement des conversations).

## Tests

```bash
cd backend
# Choix des répliques des PNJ (sans réseau) :
.venv/Scripts/python test_dialogue.py
# PNJ de bout en bout, en mode texte (serveur + agent lancés) : deux PNJ l'un après l'autre,
# réplique d'ouverture dite une fois, réponse en personnage, silence hors conversation :
.venv/Scripts/python test_agent_text.py jwst "Qu'en pensez-vous ?" gerard,kevin
# PNJ à la voix : question sans PNJ et 8 s de bruit (rien ne doit se déclencher), puis question parlée :
.venv/Scripts/python test_agent_voice.py jwst lea
```

## Modèles 3D Sketchfab (optionnel)

Les stèles utilisent des objets générés par code. Des modèles **low poly** de Sketchfab, sous licence
**CC Attribution** (auteur crédité dans la fiche de l'œuvre), peuvent les remplacer :

```bash
# 1. Token API (compte Sketchfab gratuit → Settings → Password & API) dans .env :
#    SKETCHFAB_API_TOKEN=...
# 2. Aperçu des modèles retenus (sans token), puis téléchargement :
backend/.venv/Scripts/python tools/fetch_sketchfab.py --dry-run
backend/.venv/Scripts/python tools/fetch_sketchfab.py
```

Les modèles choisis sont fixés dans `tools/sketchfab_models.json` (uid par type d'objet) ; ils sont
enregistrés dans `frontend/public/models/` avec un `manifest.json` (titre, auteur, licence, lien).
Sans modèle téléchargé, l'objet procédural est utilisé. Un champ optionnel `"rotation": [x, y, z]` (degrés)
redresse un modèle exporté de travers ; les animations du modèle (ex. le cœur qui bat) sont jouées.

## Ajouter une œuvre

Ajouter une entrée dans `data/museum.json` (`kind: "frame"` pour un tableau, `"pedestal"` + `model` pour
une stèle). Elle apparaît automatiquement dans la 3D, la vue accessible, l'API et le serveur MCP.
Modèles 3D disponibles : `rocket`, `dna`, `vaccine`, `phone`, `chip`, `turbine`, `telescope`, `fusion`,
`heart`, `helmet`, `earbud`, `orb`.
