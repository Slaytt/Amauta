# Amauta — prof personnalisé

Application de bureau macOS (Apple Silicon) pour apprendre un sujet avec Claude.

Pour chaque **projet** (un article, un cours, un chapitre), tu déposes tes ressources. Claude les lit, consulte ton **cerveau**, puis construit avec toi le **graphe des notions** à apprendre et de leurs dépendances. Le cerveau est un dossier Markdown compatible Obsidian, avec une note par concept déjà rencontré.

- Électron + TypeScript, React + Vite (electron-vite), Tailwind v4.
- Claude Agent SDK (TypeScript) dans le processus principal, réponses en streaming vers l'interface par IPC.
- KaTeX partout (chat, cartes, objectif, éditeur), React Flow + dagre pour le graphe.
- Les fichiers Markdown/YAML font foi. L'index SQLite (`node:sqlite`, FTS5) est reconstruit à partir d'eux.

## Installation

Prérequis : macOS sur Apple Silicon, Node.js ≥ 22 et npm.

```bash
npm install
npm run dev          # développement (rechargement à chaud du renderer)
```

Autres commandes :

```bash
npm run build && npm start   # build de production lancé localement
npm run package              # application : release/mac-arm64/Amauta.app (non signée)
npm test                     # tests (cerveau, projets, opérations de graphe, contexte Claude)
npm run typecheck
```

`npm run package` produit une app non signée. On peut la copier dans `/Applications`. Le binaire Claude Code embarqué par le SDK (≈ 400 Mo) est sorti de l'archive asar (`asarUnpack`), d'où la taille de l'app (≈ 700 Mo).

Pour lancer une instance isolée (essais, tests), avec sa propre config et ses propres préférences :

```bash
AMAUTA_USER_DATA=/tmp/amauta-essai npm run dev
```

## Configuration

Tout se règle dans **Préférences** (bouton en haut à droite). Le fichier de configuration est `~/Library/Application Support/Amauta/config.json` :

```json
{
  "brainPath": "/Users/slayt/Documents/Koda/Koda/Amauta",
  "projectsPath": "/Users/slayt/Documents/Amauta/projects",
  "model": "claude-opus-5-5",
  "effort": "high",
  "autoCompactWindow": 200000,
  "mcpServers": {}
}
```

Ce fichier est déjà en place sur cette machine, avec le dossier `Amauta` du vault Obsidian `Koda` comme cerveau.

| Clé | Rôle | Défaut |
|---|---|---|
| `brainPath` | Dossier du cerveau : une note `.md` par concept. Peut être un sous-dossier d'un vault Obsidian. | `~/Documents/Amauta/brain` |
| `projectsPath` | Dossier des projets (un sous-dossier par projet). | `~/Documents/Amauta/projects` |
| `model` | Modèle Claude utilisé par le prof. | `claude-opus-5-5` |
| `effort` | Effort de raisonnement (`low`, `medium`, `high`, `xhigh`, `max`). | `high` |
| `autoCompactWindow` | Taille max. d'une conversation en tokens (100 000 à 1 000 000). Au-delà, elle est résumée automatiquement. | `200000` |
| `mcpServers` | Serveurs MCP supplémentaires (voir plus bas). | `{}` |

Changer `brainPath` réindexe immédiatement le nouveau dossier. Changer `projectsPath` ramène à la liste des projets.

### Authentification Claude

Amauta lance Claude Code via le SDK, qui cherche des identifiants dans cet ordre :

1. **La clé API saisie dans les Préférences.** Elle est chiffrée par le trousseau macOS (`safeStorage`) et stockée chiffrée dans `config.json` (`apiKeyEncrypted`). Le bouton « Effacer » la supprime.
2. **La variable d'environnement `ANTHROPIC_API_KEY`.** L'app ne la voit que si elle est lancée depuis un terminal (`npm run dev`, ou directement le binaire `Amauta.app/Contents/MacOS/Amauta`). Lancée depuis le Finder, une app macOS n'hérite pas des variables du shell.
3. **La connexion Claude Code déjà présente sur la machine** (`claude` puis `/login`). C'est ce qui a servi pendant le développement, sans aucune clé configurée. Pour un usage personnel, c'est le plus simple. Pour distribuer l'app à d'autres personnes, Anthropic demande d'utiliser des clés API plutôt que la connexion claude.ai.

Bedrock, Vertex ou une passerelle fonctionnent avec les variables d'environnement habituelles de Claude Code (`CLAUDE_CODE_USE_BEDROCK=1`, `CLAUDE_CODE_USE_VERTEX=1`, `ANTHROPIC_BASE_URL`…), qui sont transmises telles quelles. Il faut alors lancer l'app depuis un terminal.

### Serveurs MCP (outils externes)

Format identique au `mcpServers` de Claude Code. Exemple avec un serveur Python lancé par `uv` et un serveur HTTP :

```json
"mcpServers": {
  "mes-outils": {
    "command": "uv",
    "args": ["run", "--directory", "/Users/moi/mcp/mes-outils", "server.py"],
    "env": { "MA_VARIABLE": "valeur" }
  },
  "docs": { "type": "http", "url": "http://localhost:8000/mcp" }
}
```

- Les outils de ces serveurs sont autorisés d'office et chargés dans le prompt (`alwaysLoad: true` par défaut). Ajouter `"alwaysLoad": false` pour un serveur qui expose beaucoup d'outils.
- Le nom `amauta` est réservé aux outils internes.
- Dans l'app packagée lancée depuis le Finder, le `PATH` du shell de connexion est récupéré au démarrage, donc `uv`, `python3` ou `npx` installés par Homebrew sont trouvés.

## Utilisation

1. **Créer un projet** (accueil) : un titre et un objectif concret, par exemple « Reproduire la Table 2 : rappel top-1 ».
2. **Déposer les ressources** (PDF, Markdown, texte) sur la fenêtre, ou passer par le bouton « Ressources ». Elles sont copiées dans `resources/` du projet.
3. **Demander au prof** de proposer un graphe (suggestion dans le chat). Claude lit les ressources, cherche dans le cerveau ce que tu connais déjà, crée les sections, les notions et les liens. Le graphe se met à jour en direct.
4. **Ajuster**, à la main ou en le demandant dans le chat (« il manque la notion de valeur propre ») :
   - « + Notion » ajoute une carte ; un clic sur une carte l'édite ou la retire.
   - « + Section » crée une section. Sur une section, ↑ ↓ la déplace, « Renommer » la renomme et × la supprime ; ses cartes passent alors dans « Sans section ».
   - Pour créer un lien, tire depuis le point du haut d'une carte vers une autre : la première devient prérequis de la seconde. Clique sur un lien pour le retirer, ou supprime-le avec ⌫.
   - Un clic sur l'objectif le modifie.
5. **Survoler une carte** met en évidence ses prérequis, directs et indirects (terre cuite), et les notions qui en dépendent directement (indigo).
6. **Cocher « acquis »** ajoute une validation `self` à la note du concept dans le cerveau. Le compteur « n / N notions acquises » se met à jour.
7. **Le chat.** « ⤢ Agrandir » le met en pleine largeur et masque le graphe. A− / A+ règlent la taille du texte. Ces deux choix sont mémorisés. ⌘+ / ⌘− zooment toute l'app.
8. **Une question à part.** Le bouton « Aparté » (ou ⌘K) ouvre un second fil à côté du chat, pour une question rapide sans interrompre le fil principal. Sélectionne un passage d'un message (une notation, une phrase) puis « Demander en aparté » ou ⌘K : il est cité dans la question. Voir [Aparté](#aparté).
9. **Joindre une image.** Colle une capture avec ⌘V dans le champ (y compris depuis l'iPad, par le presse-papiers universel), dépose-la sur la fenêtre, ou utilise le bouton image à gauche du champ. C'est le moyen d'envoyer au prof un exercice rédigé à la main sur tablette. Voir [Images jointes](#images-jointes).

## Mémoire de la conversation

Chaque message renvoie à Claude toute la conversation, y compris les ressources qu'il a lues. Plus elle est longue, plus chaque réponse est lente et coûteuse, et moins le prof est précis sur les détails.

- **Jauge.** Le pourcentage en haut du chat indique la taille actuelle de la conversation par rapport au seuil de résumé automatique.
- **Résumé automatique.** Vers 167 k tokens (avec la fenêtre par défaut de 200 k), Claude Code résume la conversation et continue. Le chat l'indique (« Conversation résumée automatiquement (180 k → 6 k tokens) »). Sans ce réglage, il ne le ferait qu'aux abords de la limite du modèle (≈ 1 M). La taille se règle dans les Préférences.
- **« Résumer la conversation »** (clic sur la jauge) déclenche le résumé tout de suite, par exemple après une longue lecture de PDF.
- **« Nouvelle conversation »** repart d'une session vierge. L'historique reste affiché, mais le prof ne se souvient plus des échanges.

Dans tous les cas, rien d'important n'est perdu. Le graphe, les cases « acquis » et le cerveau vivent dans des fichiers, pas dans la conversation. Après un résumé ou une nouvelle conversation, l'app renvoie au prof l'objectif, les ressources et l'avancement.

## Aparté

L'aparté sert aux questions annexes : une notation qu'on ne comprend pas, un mot, un rappel. Tu peux les poser pendant que tu rédiges ta réponse dans le fil principal, dont le brouillon reste en place.

- **Contexte.** La première question d'un aparté copie la session principale (`forkSession` du SDK). Le prof voit donc toute la conversation, figures comprises. Le début de la requête est identique à celui du fil principal, si bien que le cache de prompt sert et que la réponse arrive vite. S'il n'y a pas encore de session principale, ou si la copie échoue, l'aparté démarre une nouvelle session avec l'objectif, l'avancement et le dernier message du prof.
- **Rien ne revient dans le fil principal.** Le prof de l'aparté sait qu'il ne doit pas donner la solution de l'exercice en cours ni enchaîner sur la leçon.
- **Lecture seule.** Dans l'aparté, seuls `get_graph`, `search_brain`, `get_concept` et `show_figure` sont permis, ainsi que la lecture des ressources : le graphe et les cases « acquis » ne bougent pas.
- **Copie à jour.** Si le fil principal a avancé depuis la copie, la question suivante de l'aparté repart d'une copie à jour ; une note l'indique. « Effacer » vide l'aparté.
- **Indépendance.** Les deux fils peuvent répondre en même temps. L'aparté est enregistré dans `<projet>/aside.json` et retrouvé à la réouverture. Échap (champ vide) le ferme ; une réponse en cours continue en arrière-plan.

## Images jointes

Le prof lit les images jointes aux messages (fil principal ou aparté), jusqu'à 6 par message.

- **Préparation.** L'app ramène chaque image à la résolution maximale que lit le modèle : 2 576 px de côté, environ 3,7 Mpx (Claude 4.7 et suivants). Au-delà, l'API la réduirait de toute façon. Une capture d'iPad (2 732 × 2 048) devient ainsi 2 237 × 1 677. Le fond transparent est remplacé par du blanc, pour qu'une écriture sombre exportée sans fond reste lisible. L'image est envoyée en PNG, ou en JPEG si elle dépasse 6,5 Mo.
- **Stockage.** Elle est enregistrée dans `<projet>/attachments/` et reste affichée dans l'historique ; un clic l'agrandit.
- **Coût.** Une image pleine taille compte environ 4 800 tokens dans la conversation, et elle y reste jusqu'au prochain résumé.
- **Consigne au prof.** Il lit la copie en entier, recopie en LaTeX les passages qu'il commente, et demande plutôt que de deviner quand un passage est illisible.
- **Glisser-déposer.** Les images déposées sur la fenêtre vont au message en cours, celui de l'aparté si tu les déposes dessus. Les PDF, Markdown et textes vont aux ressources.

## Figures interactives

Pour tout visuel (schéma, graphe de fonction, figure géométrique, déroulé d'un algorithme), le prof appelle l'outil `show_figure` au lieu de dessiner en ASCII. Il écrit un fragment HTML (SVG, canvas, JavaScript), que l'app affiche dans le chat. Ces figures peuvent être interactives : curseurs, points déplaçables, étapes. Le bouton ⤢ affiche une figure en grand.

- Chaque figure est enregistrée dans `<projet>/figures/<titre>.html` et reste dans l'historique du chat.
- Elle s'exécute dans une iframe isolée (`sandbox="allow-scripts"`, origine opaque), servie par le protocole interne `amauta-fig:`. Sa CSP interdit tout accès réseau : le script de la figure ne voit ni l'app, ni tes fichiers, ni internet.
- Seule bibliothèque fournie : KaTeX, servie localement. Le texte entre `$…$` est rendu automatiquement, et `renderMath(el)` sert pour le texte modifié par le script. Les couleurs et la police de l'app sont disponibles en variables CSS.
- Le code d'une figure fait partie de la conversation et compte dans sa taille (voir la jauge).

## Journal

L'app tient un journal des erreurs et du déroulé des conversations dans `~/Library/Logs/Amauta/amauta.log`. Une instance lancée avec `AMAUTA_USER_DATA` écrit dans `$AMAUTA_USER_DATA/logs/`. Pour le suivre en direct :

```bash
tail -f ~/Library/Logs/Amauta/amauta.log
```

- **Processus principal** : avertissements et erreurs (projets, cerveau, config, IPC), plantages non rattrapés, stderr de Claude Code.
- **Interface** : erreurs et avertissements de la console (exceptions, promesses rejetées, figures), plantage ou blocage de la fenêtre.
- **Conversations** : début et fin de chaque tour (fil principal ou aparté, durée, nombre d'outils), outils en échec ou refusés avec leur message, tokens du tour (entrée, cache lu ou écrit, sortie).
- Seules des métadonnées sont écrites : jamais le texte de tes messages, des réponses du prof ni la clé API.
- Au-delà de 5 Mo, le journal devient `amauta.old.log` : un seul ancien fichier est gardé.

## Format des données

### Cerveau : `<brainPath>/<id>.md`

```markdown
---
id: acp
title: Analyse en composantes principales
aliases: [ACP, PCA]
validations:
  - date: 2026-11-02
    depth: comprendre
    by: self
    project: stats-l3
    context: "projet « Stats L3 » ; objectif : … ; rôle : Sert à réduire la dimension avant la régression"
  - date: 2026-12-03
    depth: calculer
    by: prof
    project: paper-faisceaux
    context: "projet « Faisceaux » ; objectif : … ; rôle : …"
    evidence: A diagonalisé $\Sigma$ sur l'exemple 2×2 du cours et interprété la première composante.
---
Notes libres en Markdown (jamais modifiées par Amauta).
```

- Seules les notes qui ont un `id` dans leur frontmatter sont des concepts. Les autres notes du vault sont ignorées. Les sous-dossiers sont indexés.
- Chaque validation garde son cadre (`context` : projet, objectif, rôle de la notion dans ce projet). Quand le prof valide, il doit aussi écrire `evidence` : ce que tu as démontré, et dans quel cas. Dans un autre projet, il relit ces champs (`get_concept`) pour te réexpliquer la notion en partant de la façon dont tu l'as apprise. Les validations écrites avant cette version n'ont pas ces champs.
- `validations` est en ajout seul. Amauta ajoute une entrée à la fin et ne réécrit ni ne supprime rien d'autre. Le reste du frontmatter et le corps de la note sont conservés.
- Les modifications faites dans Obsidian sont prises en compte en direct : le dossier est surveillé et réindexé.

### Projet : `<projectsPath>/<slug>/`

```
project.yaml     # graphe : objectif, sections, nœuds, liens
resources/       # ressources déposées
chat.json        # historique du chat + identifiant de session Claude
aside.json       # aparté : historique + session (copie de la session principale)
figures/         # figures du prof (HTML)
attachments/     # images jointes aux messages
```

```yaml
id: paper-faisceaux
title: Paper faisceaux — interprétabilité
goal: Reproduire la Table 2 : rappel top-1 $R@1$
resources:
  - resources/paper.pdf
groups:              # ordre d'affichage des sections
  - id: etapes
    title: Les 5 étapes du calcul, à savoir faire
nodes:
  - concept: acp     # = id du concept (dans le cerveau s'il y existe)
    title: Analyse en composantes principales
    role: Sert à construire la projection $P$
    depth: comprendre
    group: etapes
    done: false
    validatedBy: null  # self | prof quand done
edges:
  - from: acp        # prérequis
    to: projection-p # notion qui en dépend ; « goal » = l'objectif
```

On peut modifier `project.yaml` à la main pendant que le projet est ouvert : l'app le recharge, et Claude est prévenu au message suivant.

## Choix par défaut

Ces points n'étaient pas tranchés par le brief. J'ai pris à chaque fois l'option la plus simple :

**Cerveau et validations**
- **Entrée dans le cerveau.** Un concept n'entre dans le cerveau qu'à sa **première validation** (case cochée ou validation par le prof). Amauta crée alors `<brainPath>/<id>.md` à la racine du cerveau. Avant cela, il n'existe que dans le projet.
- **« Déjà vu ».** Le badge s'affiche quand le concept existe dans le cerveau et qu'il a été validé dans un *autre* projet, ou qu'il n'a encore aucune validation (note écrite à la main). Il n'est jamais acquis automatiquement dans le nouveau projet.
- **Décocher « acquis ».** Le projet est mis à jour, mais la validation déjà écrite dans le cerveau reste (journal en ajout seul).
- **Validation `prof`.** Claude ne marque une notion acquise (`by: prof`) qu'après que tu as démontré la compétence dans la conversation. Ses instructions le lui imposent.
- **Profondeurs.** `coder`, `calculer`, `comprendre`, `utiliser`, `intuition`, `vocabulaire`, `boite-noire` sont des étiquettes sans ordre. La profondeur notée dans une validation est celle du nœud dans le projet.

**Identifiants et liens**
- **Identifiants.** Ce sont des slugs ASCII en kebab-case. Un nœud dont le titre ou un alias correspond à un concept du cerveau (casse et accents ignorés) reprend son `id`. Son titre vient alors du cerveau et n'est pas modifiable dans le projet.
- **Liens.** `from` est le prérequis de `to`. Les cycles, les boucles et les liens qui partent de l'objectif sont refusés.

**Affichage**
- **Disposition.** Elle est automatique et non sauvegardée : l'objectif en haut, puis une bande par section dans l'ordre de `groups`. Dans une section, dagre range les cartes par niveau de dépendance, prérequis en bas. Les cartes ne se déplacent pas à la main.
- **Cadrage.** La vue est cadrée sur toute la largeur du graphe et ancrée en haut. On fait défiler pour voir la suite, et le bouton ⛶ affiche tout le graphe.

**Claude et la conversation**
- **Accès de Claude.** Claude peut seulement lire les fichiers du projet (`Read`, `Glob`, `Grep`), utiliser les outils du graphe et du cerveau (`get_graph`, `search_brain`, `get_concept`, `set_goal`, `upsert_group`, `remove_group`, `add_concept`, `update_node`, `remove_node`, `add_edge`, `remove_edge`), afficher des figures (`show_figure`, qui écrit uniquement dans `figures/`) et utiliser les serveurs MCP déclarés. Il n'a ni shell, ni autre écriture de fichiers, ni web. Les réglages Claude Code de la machine (`~/.claude`, CLAUDE.md, hooks, plugins) ne sont pas chargés.
- **Conversation.** Il y a une session Claude par projet, reprise à la réouverture grâce à l'identifiant de session dans `chat.json`. Si la reprise échoue (session expirée), une nouvelle session démarre avec un résumé de l'état du graphe. Les modifications manuelles faites entre deux messages sont signalées à Claude.
- **Index.** L'index SQLite est stocké dans `~/Library/Application Support/Amauta/brain-index.sqlite`. Il est reconstruit à chaque démarrage et mis à jour à chaque changement de fichier. On peut le supprimer sans risque.
- **Langue.** L'interface et le prof sont en français. Les formules sont écrites en LaTeX entre `$…$` ou `$$…$$` ; `\(…\)` et `\[…\]` sont aussi acceptées.

## Hors périmètre (V1)

Sessions d'apprentissage, répétition espacée, exécution de code (hors figures du chat), synchronisation ou plugin Obsidian, multi-utilisateur, cloud, mobile, Windows et Linux.

## Organisation du code

```
src/shared/        types, opérations pures sur le graphe, slugs
src/main/brain/    cerveau : frontmatter, index SQLite + FTS5, surveillance du dossier
src/main/projects/ stockage des projets (YAML, écriture atomique, ressources)
src/main/figures.ts    figures du prof : document isolé, protocole amauta-fig:
src/main/log.ts        journal (~/Library/Logs/Amauta/amauta.log)
src/main/workspace.ts  règles métier (déjà vu, acquis → validation, ajout de concept)
src/main/agent/    Claude Agent SDK : outils MCP internes, prompt système, sessions, chat
src/main/config.ts préférences (clé API chiffrée), src/main/ipc.ts canaux IPC
src/preload/       pont sécurisé window.amauta (contextIsolation + sandbox)
src/renderer/      interface React : accueil, graphe (React Flow), chat, éditeurs
tests/             tests Vitest
```
