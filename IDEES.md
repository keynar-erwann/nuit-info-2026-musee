# Idées — Musée des réussites de l'Humanité (Nuit de l'Info 2026)

## Concept général

Un **musée virtuel en 3D, à la première personne** : le joueur se déplace librement et visite différentes salles d'exposition.

## Expérience de visite

### Interaction avec les œuvres
- Lorsque le joueur **passe devant / sélectionne une œuvre**, un **texte descriptif** s'affiche à son sujet.
- Le joueur peut **poser des questions à une IA en temps réel** à propos de l'œuvre.

### Mise en valeur (highlight)
- Les œuvres sont **sélectionnables** : à la sélection, elles s'entourent d'un **highlight blanc**.

## Présentation des œuvres

| Type d'invention | Présentation | Exemple d'affichage |
|---|---|---|
| **Inventions « visuelles »** | Dans un **cadre** (comme un tableau), avec une image de l'invention | Cadre accroché au mur, contour blanc à la sélection |
| **Inventions physiques** | Sur une **stèle / un socle**, à la manière d'une statue | Modèle 3D posé sur un piédestal |

## Stack technique

| Brique | Rôle |
|---|---|
| **Three.js** | Rendu 3D du musée, déplacement à la première personne, sélection des œuvres |
| **LiveKit** | Échanges en temps réel avec l'IA (voix / texte) pour les questions sur les œuvres |

## Lien avec les défis

- **Sujet national** : musée des réussites de l'Humanité (2006 → 2046), ouvert et accessible à toutes et tous.
- **Défi Cyberg (MCP)** : exposer les données du musée (salles, œuvres, visites) via un serveur MCP pour qu'une IA puisse utiliser le site.

## À préciser

- [x] Liste des salles thématiques : Hall 2046, Santé & Vivant, Climat & Énergie, Espace, Numérique & IA
- [x] Liste des œuvres : 23 œuvres (réelles 2006-2026 + « souvenirs du futur » 2027-2046) dans `data/museum.json`
- [x] Accessibilité : vue 2D sans 3D, navigation clavier, guide Ada en texte
- [ ] Tools MCP « qui agissent » (téléporter le visiteur, proposer une œuvre, livre d'or, visite guidée ?)
- [ ] Déploiement en ligne
