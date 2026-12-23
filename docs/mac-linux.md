# Compiler et valider Aval sur Mac et Linux

Ces étapes préparent une version, sans rien publier. La signature des mises à jour (`scripts/sign-release.js`) et l'envoi sur GitHub se font ensuite, depuis le PC Windows, après accord.

Remplacez `<branche>` par la branche à compiler (pour la 1.7.10 : `prepare/1.7.10`, une fois poussée).

## Avant tout lancement : isoler le profil

L'app choisit elle-même son dossier : une option comme `--user-data-dir` ne l'isole pas. Elle écrit aussi hors de ce dossier.

| Système | Profil | Date de l'essai Pro | Liaison avec les navigateurs |
|---|---|---|---|
| Mac | `~/Library/Application Support/LiveAndVODDownloader` | même dossier, et trousseau `com.aval.trial` | `~/Library/Application Support/<navigateur>/NativeMessagingHosts` |
| Linux | `~/.config/LiveAndVODDownloader` | `~/.local/share/LiveAndVODDownloader` | `~/.config/<navigateur>/NativeMessagingHosts` |

- **Mac** : testez dans un compte macOS réservé aux tests (Réglages › Utilisateurs et groupes). Changer `HOME` ne suffit pas, à cause du trousseau.
- **Linux** : un compte réservé aux tests, ou un dossier personnel temporaire :

  ```bash
  export HOME="$(mktemp -d /tmp/aval-test-XXXX)"
  export XDG_CONFIG_HOME="$HOME/.config" XDG_DATA_HOME="$HOME/.local/share"
  echo "$HOME"   # doit afficher /tmp/aval-test-…, sinon ne lancez rien
  ```

Les tests automatiques (`node --test`) n'ouvrent pas l'app et n'utilisent pas ce profil.

## Mac

Une seule fois par Mac :
- Node 22, Xcode avec ses outils en ligne de commande, et le certificat « Developer ID Application » dans le trousseau ;
- les identifiants de notarisation, à saisir soi-même : `xcrun notarytool store-credentials aval-notary` ;
- `npm run build:aria2-mac`.

Compiler :

```bash
git fetch && git switch <branche>
npm ci
npx tsc --noEmit
node --test tests/*.test.js
node scripts/release-mac.js
```

Résultat attendu :
- aucun échec, y compris « macOS: the host is declared… », « the pairing goes to the App Group folder… » et « a shared sign-in serves its own site only… ». Ces trois tests échouent seulement sous Windows, qui n'a pas les droits de fichiers Unix ;
- `release/Aval_macOS_arm64.dmg` et `release/Aval_macOS_x64.dmg`, chacun avec son `.sha256`. Le script vérifie lui-même la signature, la notarisation et le lancement des outils fournis.

Pour un essai local sans notarisation : `node scripts/release-mac.js arm64 --no-notarize`.

## Linux (x86_64)

Une seule fois : Node 22, et `node scripts/build-aria2-linux.js` (demande Docker), qui crée `bin/aria2c-linux-x64`.

`bin/ffmpeg-linux-x64` se télécharge à la première compilation. Le fichier épinglé disparaît du site d'origine après quelques semaines : gardez le dossier `bin/` d'une compilation à l'autre.

Compiler :

```bash
git fetch && git switch <branche>
npm ci
npx tsc --noEmit
node --test tests/*.test.js
npm run build:linux -- --publish never
```

Les tests qui lancent yt-dlp cherchent `bin/yt-dlp`. S'il manque : `cp bin/yt-dlp_linux bin/yt-dlp` avant les tests, puis supprimez cette copie avant de compiler.

Résultat attendu : aucun échec (référence de la 1.7.10 : 401 tests, 394 réussis, 7 ignorés car propres à Windows ou macOS), puis `release/Aval_Linux_x86_64.AppImage` et `release/Aval_Linux_amd64.deb`.

## Validation à la main (profil isolé)

### Mise à jour depuis la version publiée
1. Installer la version publiée (1.7.9 pour cette fois), puis préparer : quelques réglages, un dossier de sortie, deux chaînes cochées, un téléchargement terminé, un autre en pause au milieu.
2. Noter la formule et les jours d'essai affichés, puis quitter.
3. Remplacer l'app (Mac : la glisser dans Applications ; Linux : remplacer l'AppImage, ou `sudo apt install ./Aval_Linux_amd64.deb`) et la rouvrir.
4. Vérifier :
   - [ ] la bonne version dans Paramètres › À propos ;
   - [ ] la même formule, le même nombre de jours d'essai ;
   - [ ] les mêmes réglages, le même dossier, les mêmes chaînes cochées ;
   - [ ] « Autoriser les enregistrements automatiques de lives en dehors des plages horaires » est désactivé ;
   - [ ] le téléchargement en pause reprend là où il en était.

La mise à jour depuis l'app elle-même ne se teste qu'une fois la version publiée et signée.

### Ce qui change dans la 1.7.10
- [ ] Une chaîne en live s'enregistre toute seule, une seule fois. Arrêtée à la main, elle ne repart pas pour le même live.
- [ ] Mise en veille d'au moins 10 minutes pendant la surveillance : au réveil, les chaînes sont vérifiées et rien n'est enregistré deux fois.
- [ ] Forcer la fermeture de l'app pendant un enregistrement automatique : au démarrage suivant, le fichier est terminé et lisible.
- [ ] « Autoriser cette fois » dans le navigateur : une deuxième vidéo protégée redemande l'accord, puis se télécharge.
- [ ] « Prêt pour Twitch » : annuler pendant le contrôle final. La place se libère et aucun `ffmpeg` ne reste (`pgrep -fl ffmpeg`).
- [ ] Quitter l'app pendant un live : ni `yt-dlp` ni `ffmpeg` ne reste.
- [ ] Mac : quitter puis rouvrir l'app après une mise à jour ne laisse pas d'image disque montée (`hdiutil info`).

## À rapporter
- la version du système et l'architecture ;
- le résultat des tests, avec le nom de chaque échec ;
- les SHA-256 des fichiers ;
- chaque case non vérifiée, avec la raison.
