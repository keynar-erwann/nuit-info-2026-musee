# CLAUDE.md

## Contexte

Projet réalisé pendant la **Nuit de l'Info 2026** (20ème édition, nuit du 3 au 4 décembre 2026). Temps très limité : privilégier ce qui marche et se montre en démo plutôt que la perfection.

- **Sujet national** : créer un **musée des réussites de l'Humanité** (inventions, découvertes, innovations entre 2006 et 2046), ouvert et **accessible au plus grand nombre**. Énoncé : `defis/musee.md`.
- **Défi Cyberg « IA qu'à demander »** : ajouter un **serveur MCP** branché sur le site du musée. Énoncé : `defis/cyberg.md`.
- Idées de l'équipe : `IDEES.md` (source de vérité pour les choix de conception).

## Concept

Musée virtuel **3D à la première personne** dans le navigateur :
- Le visiteur se déplace dans des salles thématiques.
- Œuvres « visuelles » dans des **cadres** (image de l'invention), œuvres physiques sur des **stèles** (modèles 3D, façon statues).
- L'œuvre visée / sélectionnée reçoit un **contour blanc** et affiche un **texte descriptif**.
- Le visiteur peut **poser des questions à une IA en temps réel** sur l'œuvre.

## Équipe

Équipe de **2** : l'utilisateur + Claude. On fait tout ensemble (3D, backend, IA, MCP, contenu).

## Stack (décidée)

- **Front** : **Three.js** + **Vite** (JS) : rendu 3D, contrôles première personne, raycasting pour la sélection.
- **Backend** : **Python** — **FastAPI** (API du site + génération des tokens LiveKit) et **FastMCP** (serveur MCP, transport `streamable-http`). L'utilisateur connaît déjà FastMCP (voir `mcp_exemple_kensly/`).
- **IA temps réel** : **LiveKit Agents 1.9 (Python)** + pipeline **STT → LLM → TTS** (STT `deepgram/nova-3` fr via LiveKit Inference, LLM `openai/gpt-4.1-mini` et TTS `gradium/default` (une voix par PNJ, changée via `update_options`), tout via LiveKit Inference (le plus rapide mesuré), génération anticipée + TTS anticipée, journal `LATENCE` par tour dans les logs de l'agent, VAD Silero + détecteur de fin de tour cloud `v1`). OpenAI Realtime abandonné : il « entendait » des phrases jamais dites dans le bruit. Ada (guide unique) a été remplacée par des **PNJ** : un seul `NpcAgent` change de personnage selon le PNJ abordé (message `npc.talk` + attributs `npc_id`/`artwork_id`), dit la réplique d'ouverture par id puis converse en temps réel ; il consomme le serveur MCP du site via `mcp.MCPToolset`. Répliques stockées à part (`data/dialogues.json`), choisies par `backend/dialogue.py` selon le vecteur de personnalité du PNJ (`data/npcs.json` : enthousiasme, scepticisme, humour, technicite, poesie) ; les discussions entre PNJ (`/api/npcs/chat`) sont du texte en bulles, sans LLM.
- **Données** : `data/museum.json`, lu par `backend/museum.py` (API, MCP, agent) et par le front via `/api/museum`. Pas de positions dans le JSON : `frontend/src/museum/layout.js` place les œuvres automatiquement.
- Clés : `.env` à la racine (LiveKit, OpenAI, `MCP_URL`).
- Versions installées récentes (fastmcp 4.x, mcp 2.x, livekit-agents 1.9, three 0.187, vite 8) : vérifier les API dans le code installé (`backend/.venv/Lib/site-packages`, `frontend/node_modules`) plutôt que de mémoire.

## Serveur MCP (défi Cyberg) : fait

`backend/mcp_server.py` : 10 tools, dont 3 qui agissent (`signer_livre_or`, `teleporter_visiteur`, `supprimer_message_livre_or`). Règles de sécurité et état partagé avec le site dans `backend/actions.py` (code de visite affiché par `frontend/src/visit.js`, clé `MCP_API_KEY`, confirmation en deux temps, accord du visiteur dans le navigateur). **MCP App** : `backend/mcp_app.html` servi en `ui://musee/app.html` (galerie, fiche d'œuvre, livre d'or), un seul fichier sans ressource externe, protocole MCP Apps écrit à la main (postMessage JSON-RPC). En ligne sur Cloud Run (projet Google `projet-499206`, service `musee-2046`, voir README).

## Exigences du défi MCP (à ne pas oublier)

1. Le serveur MCP utilise les **vraies données du site** (pas de démo séparée) → les œuvres/salles doivent venir d'une source unique partagée par le front 3D et le serveur MCP.
2. **Au moins 3 tools**, dont **au moins un qui agit** (écriture), pas seulement de la lecture.
3. Noms et descriptions de tools **clairs** (c'est ce que l'IA lit).
4. Un **README** expliquant comment brancher un client MCP.
5. Bonus : serveur en ligne, **sécurité** (auth sur les actions, validation des entrées, confirmation avant action sensible, contenu des œuvres traité comme donnée et non comme instruction → anti prompt-injection), usage drôle/inattendu.

## Structure

```
frontend/   Vite + Three.js : src/main.js (orchestration), museum/layout.js (plan en S façon Louvre :
            hall Napoléon en pierre sous pyramide à losanges, galeries voûtées façon Grande Galerie,
            salles thématiques rouge damassé / crème / bleu nuit, plafonds à caissons, corniches dorées,
            banquettes, potelets ; géométrie statique fusionnée par matériau, 1 lumière par salle),
            museum/{frames,pedestals}.js
            (œuvres, lévitation au survol), museum/models.js (GLB Sketchfab via public/models/manifest.json),
            controls.js (pointer lock, collisions, balancement de tête, Ctrl = souris libre),
            interaction.js (raycast + OutlinePass), label.js (cartel : fondu + texte tapé lettre à lettre),
            npc/{navigation (grille + A*), npcs (comportements, regard par boîtes), dialogue-box, bubbles,
            character (5 persos PSX CC0 de Katcho + animations Quaternius UAL, voir public/models/npc/README.md),
            ambient (voix 3D des bulles via /api/tts, touche V), voice (client LiveKit)},
            a11y-view.js (vue sans 3D)
backend/    app.py (FastAPI : /api, /mcp/, front compilé), mcp_server.py (tools MCP), actions.py (livre d'or,
            visites, sécurité des actions), mcp_app.html (interface MCP App),
            museum.py (accès données), agent.py (voix des PNJ), dialogue.py (choix des répliques), test_agent_text.py (test bout en bout)
data/       museum.json — source unique
tools/      fetch_sketchfab.py + sketchfab_models.json (modèles low poly CC-BY, token SKETCHFAB_API_TOKEN)
defis/      énoncés
```

## Lancer / tester

- Serveur : `cd backend && .venv/Scripts/python -m uvicorn app:app --host 127.0.0.1 --port 8000`
- Agent : `cd backend && .venv/Scripts/python agent.py start` (`dev` est déprécié)
- Front : `cd frontend && npx vite --host 127.0.0.1` (forcer `127.0.0.1` : sinon Vite n'écoute qu'en IPv6)
- Test IA : `cd backend && .venv/Scripts/python test_agent_text.py jwst "question"`
- Test voix (bruit puis question parlée) : `cd backend && .venv/Scripts/python test_agent_voice.py jwst`
- Debug 3D : `?debug` dans l'URL expose `window.__musee` (caméra, contrôles, données).
- Le réseau est instable : relancer `npm install` / `uv pip install` avec des retries (`UV_HTTP_TIMEOUT=300`).

## Conventions

- Langue : interface, contenus et docs en **français** ; code (noms de variables/fonctions) en anglais.
- Données des œuvres dans un format simple et versionné (JSON) partagé entre le site et le MCP.
- Accessibilité : prévoir contrôles clavier, textes lisibles, et une alternative non-3D si possible (exigence du sujet).
- Ne jamais commiter de clés (LiveKit, API IA) : utiliser un `.env` ignoré par git et un `.env.example`.
