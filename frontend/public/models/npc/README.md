# Personnages PNJ

Cinq visiteurs PSX low poly (≈ 500 triangles, texture ≤ 256 px en filtrage « nearest ») de Katcho
et quatre animations de l'Universal Animation Library de Quaternius, le tout en CC0
(voir `CREDITS.md`). Total ≈ 1 Mo.

- `manifest.json` : liste des corps, corps attribué à chaque PNJ (`assign` : id de
  `data/npcs.json` → corps ; un PNJ inconnu reçoit un corps tiré de son id) et fichiers des clips.
- `anims.glb` : les quatre clips (`idle`, `walk`, `sit`, `talk`) sur un squelette aux noms Mixamo.

## Remplacer les animations par des fichiers Mixamo (facultatif)

Des FBX Mixamo déposés dans `anims/` sont utilisés **automatiquement** à la place des clips
fournis (ordre défini dans `manifest.json`), sans toucher au code. Le chargement affiche dans la
console du navigateur quel fichier est utilisé pour chaque clip (`PNJ : corps « nanzy », clips {...}`).

Mixamo demande un compte Adobe (gratuit) : ce téléchargement se fait à la main.

## Étapes

1. Aller sur https://www.mixamo.com et se connecter.
2. Onglet **Characters** : garder le personnage par défaut (« Y Bot ») ; peu importe lequel,
   seul le mouvement est utilisé.
3. Onglet **Animations**, pour chacune des lignes ci-dessous : chercher le nom, cliquer sur
   l'animation, régler les options, puis **Download**.

| Fichier à créer | Recherche Mixamo | Réglages |
|---|---|---|
| `anims/idle.fbx` | `Idle` (ou « Breathing Idle », « Looking Around ») | — |
| `anims/walk.fbx` | `Walking` (ou « Casual Walk ») | cocher **In Place** ; « Character Arm-Space » ~50 |
| `anims/sit.fbx` | `Sitting Idle` | — |
| `anims/talk.fbx` | `Talking` (ou « Explaining », « Having A Meeting ») | — |

4. Fenêtre de téléchargement :
   - **Format** : `FBX Binary (.fbx)`
   - **Skin** : `Without Skin`
   - **Frames per Second** : `30`
   - **Keyframe Reduction** : `none` (ou `uniform`)
5. Renommer le fichier téléchargé exactement comme dans la colonne « Fichier à créer »
   et le placer dans `frontend/public/models/npc/anims/`.
6. Recharger la page. Rien à compiler en dev ; pour la prod, refaire `npx vite build`
   (le dossier `public/` est copié tel quel).

## Notes techniques

- `src/npc/character.js` lit `manifest.json`, charge chaque clip (premier fichier disponible ;
  `fichier.glb#nom` désigne un clip nommé), puis le retargete sur chaque corps **par nom d'os**
  (`mixamorig:Hips`, `mixamorigHips`, `Hips`, `Hips_12` → `Hips`), en espace monde : les écarts
  de pose de repos (T-pose / A-pose) et d'unités (Mixamo est en cm) sont compensés.
- `walk` est rendu « sur place » (translation horizontale du bassin supprimée) : c'est le code
  du musée qui déplace le PNJ. `sit` recentre le bassin au-dessus de l'origine.
- Le matériau « fantôme » garde la texture du corps (assombrie, translucide, liseré teinté).
- Ajouter un corps : un GLB riggé dont les os portent les noms Mixamo (`Hips`, `Spine`, `Head`,
  `LeftArm`, `LeftForeArm`, `LeftHand`, `LeftUpLeg`, `LeftLeg`, `LeftFoot`…) + une entrée dans
  `bodies`. Pour un autre squelette, ajouter `"boneMap": { "Hips": "pelvis", ... }` à l'entrée
  (nom Mixamo → nom d'os du corps).
- Régénérer les GLB : `tools/npc_convert/convert.html` (page Three.js qui lit les Collada de
  Katcho et le GLB de Quaternius, nomme les os d'après la hiérarchie, réduit les textures et
  exporte avec `GLTFExporter` ; les chemins en tête de fichier sont à adapter aux archives
  téléchargées depuis itch.io).
