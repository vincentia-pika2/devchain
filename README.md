# DevChain

Une blockchain sur laquelle les développeurs déposent leurs projets (back-end, sites web, bibliothèques) depuis une interface web.

Aucune dépendance à installer : il faut seulement **Node.js 18 ou plus récent**.

## Démarrer

```bash
npm start            # ouvre http://localhost:3000
```

1. Créez un compte (onglet *Inscription*).
2. Allez dans **Déposer un projet**, glissez vos fichiers ou un dossier entier, puis cliquez sur **Miner et ajouter à la blockchain**.
3. Ouvrez l'**Explorateur** pour voir la chaîne de blocs, ou cliquez sur **Vérifier sur la blockchain** sur un projet.

## Vérifier que les blocs sont bien ajoutés

```bash
npm run verify       # vérifie toute la chaîne + les fichiers (code de sortie 1 si problème)
npm test             # 6 tests automatisés
```

Pour chaque bloc, le vérificateur contrôle :
- que `previousHash` est égal au `hash` du bloc précédent (le chaînage) ;
- que le hash recalculé à partir du contenu est le même que celui enregistré (aucune modification) ;
- que la preuve de travail est valide (le hash commence par N zéros) ;
- que les fichiers du projet ont toujours le même SHA-256 et la même racine de Merkle.

## Fonctionnement d'un dépôt

```
fichiers → SHA-256 de chaque fichier → racine de Merkle
        → nouveau bloc { index, timestamp, data, previousHash = hash du dernier bloc }
        → minage (recherche d'un nonce) → validation du lien → ajout et sauvegarde
```

## Structure

| Fichier | Rôle |
|---|---|
| `src/blockchain.js` | Blocs, minage, validation de la chaîne, racine de Merkle |
| `src/server.js` | API REST, comptes (mots de passe hachés avec scrypt, jetons signés), stockage des fichiers |
| `public/index.html` | Interface web (connexion, tableau de bord, dépôt, explorateur) |
| `scripts/verify-chain.js` | Vérificateur en ligne de commande |
| `test/blockchain.test.js` | Tests automatisés |
| `data/` | Créé au premier démarrage : `chain.json`, `users.json`, `storage/` |

## API

| Méthode | Route | Description |
|---|---|---|
| POST | `/api/register`, `/api/login` | `{username, password}` → `{token}` |
| GET | `/api/chain` | Toute la chaîne |
| GET | `/api/validate` | Rapport de validité bloc par bloc |
| GET | `/api/stats` | Statistiques |
| GET | `/api/projects` | Mes projets (jeton requis) |
| POST | `/api/projects` | `{name, description, version, category, files:[{name, content(base64)}]}` |
| GET | `/api/projects/:id/verify` | Vérifie le bloc et les fichiers d'un projet |

## Variables d'environnement

`PORT` (3000), `DIFFICULTY` (3), `DEVCHAIN_DATA` (./data), `DEVCHAIN_SECRET` (**à changer en production**).

## Limites actuelles (prototype)

Il n'y a qu'un seul nœud : pas de réseau pair-à-pair ni de consensus entre plusieurs machines. Les fichiers sont stockés sur disque et seuls leurs hachages sont inscrits dans la chaîne. Les projets déposés ne sont pas exécutés ni hébergés.
