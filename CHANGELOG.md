# Changelog

## 1.7.13

### Changed
- Installing the browser extension is guided from the app. When the app opens and no browser is linked yet, it lists the browsers found on the computer (Chrome, Edge, Brave, Chromium); you choose one and the app tells you when the extension is linked. In Edge, the app opens the extension's page in Edge's add-on store: one click there. In Chrome, Brave and Chromium, the app starts the browser with the address of its extensions page already copied and shows the four steps left; on a Mac the browser opens on that page by itself, three steps. The same steps are in Settings to add the extension to another browser later.
- While no browser has the extension, a reminder stays at the top of the window, with a button that opens the guided installation. The proposal shown when the app opens now closes only with its "Later" button.
- In Chrome, Brave and Chromium, the extension installed from the app now follows the app's updates by itself: after an update of Aval it reloads on its own, with nothing to do and no browser to restart. A page open before the update gets the button back once it is reloaded. In Edge, the extension is updated by Edge's add-on store.

Extension 3.5.2. The first time, coming from an older extension, the browser still has to be restarted once.

---

## 1.7.13 (français)

### Modifié
- L'installation de l'extension du navigateur est guidée depuis l'app. À l'ouverture, tant qu'aucun navigateur n'est relié, l'app liste les navigateurs trouvés sur l'ordinateur (Chrome, Edge, Brave, Chromium) ; vous en choisissez un et l'app vous dit quand l'extension est reliée. Dans Edge, l'app ouvre la page de l'extension dans la boutique de modules d'Edge : un clic suffit. Dans Chrome, Brave et Chromium, l'app lance le navigateur avec l'adresse de sa page des extensions déjà copiée et affiche les quatre étapes restantes ; sur Mac le navigateur s'ouvre de lui-même sur cette page, trois étapes. Les mêmes étapes sont dans les Réglages pour ajouter l'extension à un autre navigateur plus tard.
- Tant qu'aucun navigateur n'a l'extension, un rappel reste en haut de la fenêtre, avec un bouton qui ouvre l'installation guidée. La proposition affichée à l'ouverture de l'app ne se ferme plus qu'avec son bouton « Plus tard ».
- Dans Chrome, Brave et Chromium, l'extension installée depuis l'app suit maintenant d'elle-même les mises à jour de l'app : après une mise à jour d'Aval elle se recharge seule, sans rien faire ni redémarrer le navigateur. Une page ouverte avant la mise à jour retrouve le bouton une fois rechargée. Dans Edge, l'extension est mise à jour par la boutique de modules d'Edge.

Extension 3.5.2. La première fois, en venant d'une extension plus ancienne, le navigateur doit encore être redémarré une fois.

---

## 1.7.11

### Fixed
- A recorded Twitch live no longer claims a length of several hours for a few minutes of video. Where the stream changes source, typically at the end of the opening advert, a frame or two kept a display time hours away, and the finished file took it as its length. The content was complete; only the length shown and the seek bar were wrong.

---

## 1.7.11 (français)

### Corrigé
- Un live Twitch enregistré n'annonce plus plusieurs heures pour quelques minutes de vidéo. Là où le flux change de source, en général à la fin de la publicité d'ouverture, une ou deux images gardaient une heure d'affichage décalée de plusieurs heures, et le fichier final la prenait pour sa durée. Le contenu était complet ; seules la durée affichée et la barre de lecture étaient fausses.

---

## 1.7.10

A stability release: watched channels, limits, and downloads that need a sign-in.

### Changed
- The limits are the ones announced, in the app and on the website. Free: 2 downloads at a time, 1 channel recorded automatically, 1 live at a time. Pro: 10 downloads, 50 channels, 10 lives. You can still follow as many channels as you like. No channel is removed or turned off by this update: with more than 50 already on, all of them keep recording, and only turning on another one is refused.
- In the free version, one channel is recorded automatically in all, whichever list it is in. After the trial, the other channels keep their place for Aval Pro, and the app says which one is recorded.
- Scheduled hours: a new setting, "Allow automatic live recordings outside these hours". It is off, so nothing changes unless you turn it on. When it is off, a live still on when the hours begin is recorded from that moment.
- A week after the first launch, Aval asks whether you want to give your opinion on Trustpilot: a small card in a corner, with "Write a review", "Later" and "Don't ask again". Everyone gets the same request, whatever they think of the app, with one reminder at most, a month later. The page opens in your browser and the app sends nothing to Trustpilot. The link is always in Settings > About.

### Fixed
- A watched channel is recorded live after live, for as long as Aval stays open. After a first recording, the next lives of the same channel were missed until Aval was restarted.
- YouTube channels: the live of a watched channel is found from the channel's address. Aval read its list of videos instead.
- A live that drops or stalls: Aval asks whether it is still on, then goes on or finishes the file. The parts are joined, and no existing recording is replaced.
- A live you stop by hand is not started again by itself; the channel's next live is.
- After the computer sleeps, the channels are checked at once. After an unexpected close, even a forced one that left the recorders running, the automatic recordings cut short are finished at the next start.
- The same channel written in two ways (with sharing parameters, in capitals, with or without "www") is one channel: it is counted and recorded once.
- "Allow this time" in the browser works for every link. After the first video, the next one failed without the browser asking again.
- Two links of the same site no longer share one cookies file, which could spoil a download still running.
- Settings > Browser extension: the texts say what happens. The extension links to the app by itself; the pairing code is only a fallback. They still told you to generate a code. With several browsers linked, the count reads "2 browsers", not "2 browser".
- A magnet link without any tracker now downloads. It stayed at 0 % for ever, because nothing told Aval where to find the first peers. Such a link is now announced to a few public trackers; a magnet link that names its own trackers is not changed.
- "Ready for Twitch": the final check of the file always ends. It could wait for ever, and hold a place in the queue, when FFmpeg stopped early.
- Updates: clicking "Restart & install" twice no longer starts two installations. On macOS, that could close Aval without updating it.
- macOS: an update cut short no longer leaves its disk image open until the Mac restarts.

---

## 1.7.10 (français)

Une version de stabilité : chaînes surveillées, limites, et téléchargements qui demandent une connexion.

### Modifié
- Les limites sont celles qui sont annoncées, dans l'app et sur le site. Gratuit : 2 téléchargements à la fois, 1 chaîne enregistrée automatiquement, 1 live à la fois. Pro : 10 téléchargements, 50 chaînes, 10 lives. Vous pouvez toujours suivre autant de chaînes que vous voulez. Cette mise à jour ne supprime et ne désactive aucune chaîne : si vous en aviez déjà plus de 50 activées, toutes continuent d'être enregistrées, et seule l'activation d'une chaîne de plus est refusée.
- Dans la version gratuite, une seule chaîne est enregistrée automatiquement en tout, quelle que soit sa liste. Après l'essai, les autres chaînes gardent leur place pour Aval Pro, et l'app indique laquelle est enregistrée.
- Plages horaires : un nouveau réglage, « Autoriser les enregistrements automatiques de lives en dehors des plages horaires ». Il est désactivé : rien ne change si vous n'y touchez pas. Désactivé, un live encore en cours à l'ouverture de la plage est enregistré à partir de ce moment.
- Une semaine après le premier lancement, Aval vous demande si vous voulez donner votre avis sur Trustpilot : une petite carte dans un coin, avec « Écrire un avis », « Plus tard » et « Ne plus demander ». Tout le monde reçoit la même demande, quel que soit son avis sur l'app, avec un seul rappel au plus, un mois plus tard. La page s'ouvre dans votre navigateur et l'app n'envoie rien à Trustpilot. Le lien reste dans Paramètres > À propos.

### Corrigé
- Une chaîne surveillée est enregistrée live après live, aussi longtemps qu'Aval reste ouvert. Après un premier enregistrement, les lives suivants de la même chaîne étaient manqués jusqu'au redémarrage d'Aval.
- Chaînes YouTube : le live d'une chaîne surveillée est trouvé à partir de l'adresse de la chaîne. Aval lisait la liste de ses vidéos à la place.
- Un live qui coupe ou se fige : Aval demande s'il est toujours en cours, puis continue ou termine le fichier. Les morceaux sont réunis et aucun enregistrement existant n'est remplacé.
- Un live que vous arrêtez à la main ne repart pas tout seul ; le live suivant de la chaîne, si.
- Après une mise en veille, les chaînes sont vérifiées tout de suite. Après une fermeture inattendue, même forcée et qui laissait les enregistreurs en marche, les enregistrements automatiques interrompus sont terminés au démarrage suivant.
- Une même chaîne écrite de deux façons (paramètres de partage, majuscules, avec ou sans « www ») est une seule chaîne : elle est comptée et enregistrée une fois.
- « Autoriser cette fois », dans le navigateur, fonctionne pour chaque lien. Après la première vidéo, la suivante échouait sans que le navigateur redemande.
- Deux liens du même site ne partagent plus un seul fichier de cookies, ce qui pouvait gâcher un téléchargement encore en cours.
- Paramètres > Extension navigateur : les textes disent ce qui se passe. L'extension se relie seule à l'application ; le code d'association n'est qu'un secours. Ils demandaient encore de générer un code. Avec plusieurs navigateurs reliés, le compte s'écrit « 2 navigateurs », et non « 2 navigateur ».
- Un lien magnet sans aucun tracker se télécharge maintenant. Il restait à 0 % sans fin, parce que rien n'indiquait à Aval où trouver les premières sources. Un tel lien est désormais annoncé à quelques trackers publics ; un lien magnet qui nomme ses propres trackers n'est pas modifié.
- « Prêt pour Twitch » : le contrôle final du fichier se termine toujours. Il pouvait attendre sans fin, et garder une place dans la file, quand FFmpeg s'arrêtait trop tôt.
- Mises à jour : cliquer deux fois sur « Redémarrer et installer » ne lance plus deux installations. Sur macOS, cela pouvait fermer Aval sans le mettre à jour.
- macOS : une mise à jour interrompue ne laisse plus son image disque ouverte jusqu'au redémarrage du Mac.

---

## 1.7.9

### Fixed
- The same link asked twice with the same settings no longer fails in a confusing way (a locked file for a video, "InfoHash already registered" for a torrent). The second request is refused at once with its reason; another quality, the sound alone or another folder are still allowed.
- A live stopped by hand shows the size of the file that is kept. An "Audio only" live showed the size of the recording before its conversion to MP3.
- A download waiting for its turn is labelled in the app's language (it said "En attente" in English too).

---

## 1.7.9 (français)

### Corrigé
- Le même lien demandé deux fois avec les mêmes réglages n'échoue plus de façon obscure (fichier verrouillé pour une vidéo, « InfoHash already registered » pour un torrent). La seconde demande est refusée tout de suite avec sa raison ; une autre qualité, le son seul ou un autre dossier restent possibles.
- Un live arrêté à la main affiche la taille du fichier gardé. Un live « Audio seul » affichait la taille de l'enregistrement avant sa conversion en MP3.
- Un téléchargement qui attend son tour est libellé dans la langue de l'app (il affichait « En attente » en anglais aussi).

---

## 1.7.8

### Changed
- The "Logs" button has left the bottom bar: the log is for a problem report, not for everyday use. It is now under Settings › About, "Troubleshooting log".

### Fixed
- TikTok lives record again. Aval asked for a stream that TikTok's servers refuse, so the recording stayed on "Connecting" and gave up after five tries; it now takes the stream TikTok serves. The recording is saved as an MP4, like the other lives.
- On TikTok's lists of lives (the LIVE page, a search for lives), the download button now sends the live under the pointer. It sent the address of the list, which Aval cannot record.
- Several lives recorded at once in the same folder no longer get mixed up. A live showed the size of another download as its own progress, and stopping it could save the other download's data under its name. Each recording now follows its own file only.
- A live recorded as "Audio only" and stopped by hand is saved as an MP3. It was saved as a video.
- macOS and Linux: stopping a live whose recorder is stuck (a dead connection) no longer stays on "Finalizing" for ever. Aval asks again, then ends the recorder and saves what was recorded.
- Sites that serve picture and sound separately without giving the picture's size (Coub) download again. Every quality failed with "Requested format is not available".
- A torrent whose files you chose no longer leaves an ".aria2" file beside them.
- A file whose server refuses many connections at once (answer 429 or 503) or cuts the connection is asked again after a short wait, over fewer connections, and keeps what was already received. The download failed at once.
- When YouTube asks to confirm you are not a bot, Aval says so and tells you to sign in under Settings › Accounts. The preview spoke of a members-only content and the download ended with an unexplained error.

Extension 3.5.1: it comes with the app. Restart your browser (or reload the extension) after updating Aval.

---

## 1.7.8 (français)

### Modifié
- Le bouton « Journal » a quitté la barre du bas : le journal sert à signaler un problème, pas à l'usage de tous les jours. Il se trouve maintenant dans Paramètres › À propos, « Journal de dépannage ».

### Corrigé
- Les lives TikTok s'enregistrent de nouveau. Aval demandait un flux que les serveurs de TikTok refusent : l'enregistrement restait sur « Connexion » puis abandonnait après cinq essais. Il prend maintenant le flux que TikTok sert. L'enregistrement est gardé en MP4, comme les autres lives.
- Sur les listes de lives de TikTok (la page LIVE, une recherche de lives), le bouton de téléchargement envoie maintenant le live sous le pointeur. Il envoyait l'adresse de la liste, qu'Aval ne peut pas enregistrer.
- Plusieurs lives enregistrés en même temps dans le même dossier ne se mélangent plus. Un live affichait la taille d'un autre téléchargement comme sa propre progression, et l'arrêter pouvait garder sous son nom les données de l'autre. Chaque enregistrement suit maintenant son propre fichier, et lui seul.
- Un live enregistré en « Audio seul » et arrêté à la main est gardé en MP3. Il était gardé en vidéo.
- macOS et Linux : arrêter un live dont l'enregistreur est bloqué (connexion morte) ne reste plus sur « Finalisation » sans fin. Aval redemande, puis termine l'enregistreur et garde ce qui est enregistré.
- Les sites qui servent l'image et le son séparément sans annoncer la définition (Coub) se téléchargent de nouveau. Toutes les qualités échouaient avec « Requested format is not available ».
- Un torrent dont vous avez choisi les fichiers ne laisse plus de fichier « .aria2 » à côté.
- Un fichier dont le serveur refuse beaucoup de connexions à la fois (réponse 429 ou 503) ou coupe la connexion est redemandé après une courte attente, avec moins de connexions, et garde ce qui était déjà reçu. Le téléchargement échouait aussitôt.
- Quand YouTube demande de confirmer que vous n'êtes pas un robot, Aval le dit et vous invite à vous connecter dans Paramètres › Comptes. L'aperçu parlait d'un contenu réservé aux membres et le téléchargement finissait sur une erreur sans explication.

Extension 3.5.1 : elle est fournie avec l'app. Redémarrez votre navigateur (ou rechargez l'extension) après la mise à jour d'Aval.

---

## 1.7.7

### Security
- Downloaded files now carry Windows' and macOS' "downloaded from the internet" mark, so the system checks a downloaded program before it runs. Opening a program or a shortcut from Aval asks first.
- A settings file left in the download folder can no longer change how Aval runs its downloads.
- The cookies Aval passes to its download engines, and the engines' own access key, no longer appear in the list of running programs.
- Cookies sent with a download only go to the site they belong to, even when the link redirects elsewhere.
- A new download never writes over a file you already have, and a torrent whose files have the same names goes to a folder of its own.
- The sign-in windows (Twitch, YouTube...) only show the site and the accounts it signs in with, and always show which address is open.
- Settings and history files can only be read by your own user account.
- File names can no longer hide their real type, and the log hides more kinds of signed addresses.
- The site grabber stays responsive on oversized or malformed pages.
- Every file of a metalink now waits for your choice of files, like a torrent's.
- Deleting a download only removes the files it wrote, never a file of the same name that was already there.
- The download history no longer keeps signed addresses of finished downloads.
- Another account on the same computer can no longer block the browser link or tamper with the shared trial file.
- Updates are now signed: Aval only installs an update that carries its publisher's signature, and never an older version presented as a new one.
- The app only writes to folders, and only reads cookies or torrent files, that you picked yourself.
- Pictures from websites (thumbnails, avatars) can only be web addresses.
- The browser extension and the app now prove to each other that they are paired, without ever sending the pairing key. Another program on the computer that takes Aval's place receives no link and no cookie.
- Cookies from your browser only go with a download from the site you are on: a video hosted elsewhere, or a link to another site, gets none. Nothing is taken from a private window.
- "Use my session on this site" now counts for that site only, not for every site.
- A web page can no longer read the extension's settings or act as its window, and a click made by a page's own script on Aval's button is ignored.
- The pairing key, your licence key and the cookies of the accounts you signed in to from Aval are now encrypted on your disk, with a key your system keeps for your account. A copy of these files (a backup, a synchronised folder) cannot be read elsewhere.
- Windows and Linux: Aval now updates yt-dlp itself and only installs a version that carries yt-dlp's own signature. At each start, the download engines are checked before they are used.
- With a proxy set, thumbnails, avatars, the sign-in windows and the list of followed Twitch channels now go through it too. So do the checks for updates (of Aval and of yt-dlp, on every system), the update's download and TikTok photo posts. Two things still go direct: updates when the proxy is a SOCKS proxy with a password, and the licence check.
- A proxy's password no longer shows in the computer's list of running programs: yt-dlp reads the proxy address from a private file.
- Mac: an update is installed only if it is signed by Aval's developer and is the version that was announced. Anything else is deleted instead of being opened.
- Mac: other programs can no longer load their own code into Aval.
- Mac: when Aval updates yt-dlp, its download engine, it now checks the publisher's signature, and checks before each use that the engine is still the one it installed.
- Mac: Aval no longer declares access to the camera, the microphone and Bluetooth, which it never used.

### Changed
- A video or a live sent from the browser extension now opens in the add bar with the same choices as a pasted link: format, quality, video or live, destination folder. It used to start at once in the best quality.

### Fixed
- The Channels tab only imported the first 100 channels you follow on Twitch. It now reads up to 200, and says how many are left when you follow more.
- A download taken over from the browser could end as a tiny file that would not open, when the site answered with a waiting page or an anti-robot check instead of the file (seen with VLC's download page and one of its mirrors). Aval now fetches the file from the address the browser was really receiving it from, or asks again in a way such sites accept, and never shows a web page as a finished download.
- Chrome, Brave and Edge no longer open their own "Save as" box for a download that Aval takes over: there is one question, in Aval. If you answer no within a few seconds, the browser goes on with the download itself.

Extension 3.5.0: it comes with the app. Restart your browser (or reload the extension) after updating Aval.

---

## 1.7.7 (français)

### Sécurité
- Les fichiers téléchargés portent maintenant la marque « téléchargé depuis Internet » de Windows et de macOS : le système vérifie un programme téléchargé avant qu'il ne se lance. Ouvrir un programme ou un raccourci depuis Aval demande d'abord une confirmation.
- Un fichier de réglages déposé dans le dossier de téléchargement ne peut plus changer la façon dont Aval lance ses téléchargements.
- Les cookies qu'Aval transmet à ses moteurs de téléchargement, et la clé d'accès de ces moteurs, n'apparaissent plus dans la liste des programmes en cours.
- Les cookies envoyés avec un téléchargement ne vont qu'au site auquel ils appartiennent, même si le lien redirige ailleurs.
- Un nouveau téléchargement n'écrase jamais un fichier que vous avez déjà, et un torrent dont les fichiers portent les mêmes noms va dans un dossier à part.
- Les fenêtres de connexion (Twitch, YouTube…) n'affichent que le site et les comptes avec lesquels il permet de se connecter, et indiquent toujours l'adresse ouverte.
- Les fichiers de réglages et d'historique ne sont lisibles que par votre propre compte.
- Un nom de fichier ne peut plus masquer son vrai type, et le journal masque davantage d'adresses signées.
- L'aspirateur de site reste réactif face aux pages énormes ou mal formées.
- Tous les fichiers d'un metalink attendent maintenant votre choix de fichiers, comme ceux d'un torrent.
- Supprimer un téléchargement n'efface que les fichiers qu'il a écrits, jamais un fichier du même nom déjà présent.
- L'historique ne garde plus les adresses signées des téléchargements terminés.
- Un autre compte du même ordinateur ne peut plus bloquer la liaison avec le navigateur ni modifier le fichier d'essai partagé.
- Les mises à jour sont maintenant signées : Aval n'installe qu'une mise à jour portant la signature de son éditeur, et jamais une ancienne version présentée comme nouvelle.
- L'app n'écrit que dans les dossiers, et ne lit que les fichiers de cookies ou de torrent, que vous avez choisis vous-même.
- Les images venant des sites (miniatures, avatars) ne peuvent être que des adresses web.
- L'extension du navigateur et l'app se prouvent maintenant qu'elles sont appairées, sans jamais envoyer la clé d'appairage. Un autre programme de l'ordinateur qui prendrait la place d'Aval ne reçoit ni lien ni cookie.
- Les cookies de votre navigateur n'accompagnent qu'un téléchargement du site où vous êtes : une vidéo hébergée ailleurs, ou un lien vers un autre site, n'en reçoit aucun. Rien n'est pris dans une fenêtre de navigation privée.
- « Utiliser ma session sur ce site » ne vaut plus que pour ce site, et non pour tous.
- Une page web ne peut plus lire les réglages de l'extension ni se faire passer pour sa fenêtre, et un clic fait par le script d'une page sur le bouton d'Aval est ignoré.
- La clé d'appairage, votre clé de licence et les cookies des comptes connectés depuis Aval sont maintenant chiffrés sur votre disque, avec une clé que votre système garde pour votre compte. Une copie de ces fichiers (sauvegarde, dossier synchronisé) est illisible ailleurs.
- Windows et Linux : Aval met maintenant yt-dlp à jour lui-même et n'installe qu'une version qui porte la signature de yt-dlp. À chaque démarrage, les moteurs de téléchargement sont vérifiés avant d'être utilisés.
- Avec un proxy, les miniatures, les avatars, les fenêtres de connexion et la liste des chaînes Twitch suivies passent maintenant par lui aussi. Il en va de même pour la recherche de mises à jour (d'Aval et de yt-dlp, sur tous les systèmes), le téléchargement de la mise à jour et les publications photo TikTok. Deux choses restent en direct : les mises à jour quand le proxy est un proxy SOCKS avec mot de passe, et la vérification de la licence.
- Le mot de passe d'un proxy n'apparaît plus dans la liste des programmes en cours de l'ordinateur : yt-dlp lit l'adresse du proxy dans un fichier privé.
- Mac : une mise à jour n'est installée que si elle est signée par le développeur d'Aval et si c'est bien la version annoncée. Sinon elle est supprimée au lieu d'être ouverte.
- Mac : un autre programme ne peut plus charger son propre code dans Aval.
- Mac : quand Aval met à jour yt-dlp, son moteur de téléchargement, il vérifie maintenant la signature de l'éditeur, et contrôle avant chaque utilisation que le moteur est bien celui qu'il a installé.
- Mac : Aval ne déclare plus d'accès à la caméra, au micro et au Bluetooth, qu'il n'a jamais utilisés.

### Modifié
- Une vidéo ou un live envoyé depuis l'extension du navigateur s'ouvre maintenant dans la barre d'ajout, avec les mêmes choix qu'un lien collé : format, qualité, vidéo ou live, dossier de destination. Avant, le téléchargement partait tout de suite en meilleure qualité.

### Corrigé
- L'onglet Chaînes n'importait que les 100 premières chaînes suivies sur Twitch. Il en lit maintenant jusqu'à 200, et dit combien il en reste quand vous en suivez davantage.
- Un téléchargement repris depuis le navigateur pouvait finir en un tout petit fichier impossible à ouvrir, quand le site répondait par une page d'attente ou une vérification anti-robot au lieu du fichier (vu sur la page de téléchargement de VLC et l'un de ses miroirs). Aval récupère maintenant le fichier à l'adresse d'où le navigateur le recevait vraiment, ou le redemande d'une façon que ces sites acceptent, et ne présente jamais une page web comme un téléchargement terminé.
- Chrome, Brave et Edge n'ouvrent plus leur propre boîte « Enregistrer sous » pour un téléchargement qu'Aval reprend : une seule question, dans Aval. Si vous répondez non dans les secondes qui suivent, le navigateur reprend le téléchargement lui-même.

Extension 3.5.0 : elle est fournie avec l'app. Redémarrez votre navigateur (ou rechargez l'extension) après la mise à jour d'Aval.

---

## 1.7.6

### Changed
- The Aval extension for Microsoft Edge and Firefox, now sent to their add-on stores, links to the app by itself, like the Chrome one: no pairing code to type.

---

## 1.7.6 (français)

### Modifié
- L'extension Aval pour Microsoft Edge et Firefox, désormais envoyée sur leurs boutiques d'extensions, se relie toute seule à l'app, comme celle de Chrome : plus de code d'appairage à saisir.

---

## 1.7.5

### Fixed
- Mac: Aval was slow to analyze links and check channels, because macOS scanned yt-dlp, the download engine, each time it started. yt-dlp now starts in under a second instead of 10 to 40 seconds, and links are analyzed again while your channels are watched.

### Security
- The version of yt-dlp shipped with Aval is checked against yt-dlp's official checksum when Aval is built, on Windows, Mac and Linux. On Mac, its updates are checked the same way before they are used.

---

## 1.7.5 (français)

### Corrigé
- Mac : Aval était lent à analyser les liens et à vérifier les chaînes, car macOS analysait yt-dlp, le moteur de téléchargement, à chaque lancement. yt-dlp démarre maintenant en moins d'une seconde au lieu de 10 à 40 secondes, et les liens sont de nouveau analysés pendant la surveillance de vos chaînes.

### Sécurité
- La version de yt-dlp livrée avec Aval est vérifiée avec la somme de contrôle officielle de yt-dlp au moment de la construction, sur Windows, Mac et Linux. Sur Mac, ses mises à jour sont vérifiées de la même façon avant d'être utilisées.

---

## 1.7.4

### Security
- Closed several ways to use Aval Pro features without a licence. The free version's limits now hold everywhere: Twitch-ready mode, one live at a time, 1080p, and adding many links at once.
- Aval now refuses to start if its files have been modified, and no longer opens developer tools.
- Your licence is checked again every 12 hours while Aval runs. After this update, Aval needs one connection to the internet to keep Pro working offline.

### Changed
- In the free version, a live sent as a video is now recorded as your live.

### Fixed
- "Watch the clipboard" offered nothing when you copied a link: it works again.

---

## 1.7.4 (français)

### Sécurité
- Plusieurs façons d'utiliser les fonctions d'Aval Pro sans licence sont fermées. Les limites de la version gratuite s'appliquent maintenant partout : mode Prêt pour Twitch, un live à la fois, 1080p et l'ajout de nombreux liens d'un coup.
- Aval refuse de démarrer si ses fichiers ont été modifiés, et n'ouvre plus les outils de développement.
- Votre licence est revérifiée toutes les 12 heures pendant qu'Aval tourne. Après cette mise à jour, Aval a besoin d'une connexion à Internet une fois pour garder Pro hors ligne.

### Modifié
- Dans la version gratuite, un live envoyé comme vidéo est désormais enregistré comme votre live.

### Corrigé
- « Surveiller le presse-papiers » ne proposait rien quand vous copiiez un lien : la fonction remarche.

---

## 1.7.3

### Fixed
- "Buy Aval Pro" led to a page that no longer exists. It now opens avaldownloader.com/buy, which leads to the Aval Pro page.

---

## 1.7.3 (français)

### Corrigé
- « Acheter Aval Pro » menait à une page qui n'existe plus. Le bouton ouvre maintenant avaldownloader.com/buy, qui mène à la page d'Aval Pro.

---

## 1.7.2

### New
- **Aval Pro is now on sale.** "Buy Aval Pro" opens the Aval Pro page, with two choices: 1 year (19 €) or lifetime (39 €), for 2 PCs. Your licence key arrives right after purchase, by email and on the confirmation page: paste it in Aval, under "Enter your licence".

### Fixed
- "Buy Aval Pro" led to a test payment page.

### Security
- Only keys bought for Aval Pro unlock Pro. A refunded purchase stops unlocking it, and a 1-year licence ends one year after purchase, even offline.

---

## 1.7.2 (français)

### Nouveau
- **Aval Pro est en vente.** « Acheter Aval Pro » ouvre la page d'Aval Pro, avec deux choix : 1 an (19 €) ou à vie (39 €), pour 2 PC. La clé de licence arrive juste après l'achat, par e-mail et sur la page de confirmation : collez-la dans Aval, sous « Saisir votre licence ».

### Corrigé
- « Acheter Aval Pro » menait à une page de paiement de test.

### Sécurité
- Seules les clés achetées pour Aval Pro débloquent Pro. Un achat remboursé ne débloque plus rien, et une licence d'un an s'arrête un an après l'achat, même hors ligne.

---

## 1.7.1

### New
- **Aval for Linux** (64-bit): an AppImage that runs on every distribution and updates itself, and a .deb for Ubuntu, Debian and Mint. Everything is included (ffmpeg, aria2, yt-dlp): nothing else to install. Aval can start with your session, stays in the notification area, and the browser extension links to it by itself, as on Windows and Mac.

### Fixed
- **Aval could fill your disk.** yt-dlp unpacks itself into a temporary folder each time it starts (tens of MB), and leaves it behind when it is stopped early: when you pause or stop a download, or when a channel check takes too long. With many watched channels, these folders piled up by the thousands. Aval now checks at most four channels at a time, and removes the folders yt-dlp left behind when it starts and every hour, without touching those of downloads still running. Already affected? Simply update: the space is freed in the minutes after the first start.
- On some sites that serve video and sound together, the resolution you chose was ignored and Aval downloaded the best one (1080p instead of 360p, for example). Your choice now applies everywhere.
- The extension installed from the Chrome Web Store links to the app by itself too, like the copy installed by hand.
- The app's links lead to the new website address, avaldownloader.com.

---

## 1.7.1 (français)

### Nouveau
- **Aval pour Linux** (64 bits) : une AppImage qui fonctionne sur toutes les distributions et se met à jour seule, et un .deb pour Ubuntu, Debian et Mint. Tout est inclus (ffmpeg, aria2, yt-dlp) : rien d'autre à installer. Aval peut se lancer avec votre session, reste dans la zone de notification, et l'extension du navigateur s'y relie toute seule, comme sous Windows et Mac.

### Corrigé
- **Aval pouvait remplir votre disque.** yt-dlp se décompresse dans un dossier temporaire à chaque lancement (quelques dizaines de Mo), et le laisse derrière lui quand il est arrêté avant la fin : pause ou arrêt d'un téléchargement, ou vérification de chaîne trop longue. Avec beaucoup de chaînes surveillées, ces dossiers s'accumulaient par milliers. Aval vérifie maintenant au plus quatre chaînes à la fois, et supprime les dossiers laissés par yt-dlp au démarrage puis toutes les heures, sans toucher à ceux des téléchargements en cours. Déjà touché ? Il suffit de mettre à jour : la place se libère dans les minutes qui suivent le premier lancement.
- Sur certains sites qui fournissent l'image et le son ensemble, la résolution choisie était ignorée et Aval téléchargeait la meilleure (du 1080p au lieu de 360p, par exemple). Votre choix s'applique maintenant partout.
- L'extension installée depuis le Chrome Web Store se relie elle aussi toute seule à l'app, comme la copie installée à la main.
- Les liens de l'app mènent à la nouvelle adresse du site, avaldownloader.com.

---

## 1.7.0

### New
- **The browser extension links to the app by itself**: no pairing code to type any more. The app declares itself to Chrome, Edge, Brave and Firefox (for your Windows account only, no administrator rights), and the extension finds it.
- **Your browser's sign-in, with your OK**: when a link needs an account, Aval asks the extension for your sign-in on that site. A small window in the browser asks you first: this time, always for this site, or refuse. Only that site's cookies are given to the app, which deletes them when it closes. No cookies.txt, no signing in again in the app.
- The extension window lists the sites whose sign-in you share, with a button to remove each one.

### Fixed
- "Up to date" stayed on screen and the "Check for updates" button stayed disabled until the app restarted. The message now goes away after a few seconds.

### Security
- The app and the extension's relay prove to each other that they share a secret, without ever sending it, and only Aval's own extensions are accepted.

Extension 3.4.0: update it in your browser (reload it from the folder shown in the app, or from the store once published). It asks for one new permission, to talk to the Aval app.

---

## 1.7.0 (français)

### Nouveau
- **L'extension du navigateur se relie toute seule à l'app** : plus de code d'association à saisir. L'app se déclare à Chrome, Edge, Brave et Firefox (pour votre compte Windows uniquement, sans droits administrateur), et l'extension la trouve.
- **La connexion de votre navigateur, avec votre accord** : quand un lien demande un compte, Aval demande à l'extension votre connexion à ce site. Une petite fenêtre dans le navigateur vous demande d'abord : cette fois, toujours pour ce site, ou refuser. Seuls les cookies de ce site sont donnés à l'app, qui les supprime à sa fermeture. Plus de cookies.txt, plus besoin de se reconnecter dans l'app.
- La fenêtre de l'extension liste les sites dont vous partagez la connexion, avec un bouton pour retirer chacun.

### Corrigé
- « À jour » restait affiché et le bouton « Vérifier les mises à jour » restait désactivé jusqu'au redémarrage de l'app. Le message disparaît maintenant au bout de quelques secondes.

### Sécurité
- L'app et le relais de l'extension se prouvent mutuellement qu'ils partagent un secret, sans jamais l'envoyer, et seules les extensions d'Aval sont acceptées.

Extension 3.4.0 : mettez-la à jour dans votre navigateur (rechargez-la depuis le dossier indiqué dans l'app, ou depuis la boutique une fois publiée). Elle demande une nouvelle autorisation, pour parler à l'app Aval.

---

## 1.6.5

### New
- **The browser extension (3.3.0) offers a download on what you point at**: a video thumbnail (YouTube home and channel pages) sends that video, a video in a feed (X, Instagram, Facebook) sends its post, without opening it first.
- **Images**: a "Download image" button on large images, and the right-click menu works on images too. On X, the image is taken in its original size.
- **Import Twitch follows with the Twitch account signed in to the app**: no cookies.txt to export any more.
- **Updates are announced on their own**: the app looks for a new version at startup and every 6 hours while it runs, shows the banner, and sends a Windows notification when it sits in the tray. No need to click "Check for updates".

### Changed
- The extension speaks the app's language (English or French).
- The licence window says which plan you are on. With an active licence, it shows "Aval Pro is active on this PC" instead of asking for a key.
- cookies.txt files are now under "Other methods (advanced)" where the app offers its own sign-in.

To get the new extension, update it in your browser: reload it from the folder shown in the app, or wait for the Chrome Web Store update.

---

## 1.6.5 (français)

### Nouveau
- **L'extension du navigateur (3.3.0) propose le téléchargement de ce que vous survolez** : une miniature de vidéo (accueil et pages de chaînes YouTube) envoie cette vidéo, une vidéo dans un fil (X, Instagram, Facebook) envoie son post, sans avoir à l'ouvrir.
- **Images** : un bouton « Télécharger l'image » sur les grandes images, et le menu du clic droit fonctionne aussi sur les images. Sur X, l'image est prise en taille d'origine.
- **Import des suivis Twitch avec le compte Twitch connecté dans l'app** : plus de fichier cookies.txt à exporter.
- **Les mises à jour sont signalées toutes seules** : l'app cherche une nouvelle version au démarrage puis toutes les 6 heures tant qu'elle tourne, affiche le bandeau, et envoie une notification Windows quand elle est dans la zone de notification. Plus besoin de cliquer sur « Rechercher les mises à jour ».

### Modifié
- L'extension parle la langue de l'app (anglais ou français).
- La fenêtre de licence indique votre plan. Avec une licence active, elle affiche « Aval Pro est active sur ce PC » au lieu de demander une clé.
- Les fichiers cookies.txt sont rangés sous « Autres méthodes (avancé) » là où l'app propose sa propre connexion.

Pour avoir la nouvelle extension, mettez-la à jour dans votre navigateur : rechargez-la depuis le dossier indiqué dans l'app, ou attendez la mise à jour du Chrome Web Store.

---

## 1.6.4

### New
- **Sign in from the app to Kick, Instagram, Facebook, TikTok and X (Twitter)**, besides Twitch and YouTube (Settings > Accounts, or from the error shown under a link). You sign in on the site's own page; the app never sees your password.
- **YouTube works without installing anything else**: YouTube now asks for JavaScript to be run to get every format. The app provides it itself.

### Changed
- When a link needs an account, the error offers to sign in from the app, then Firefox if it is installed, then a cookies.txt file. Chrome, Edge and Brave are no longer offered: they no longer let other apps read their cookies.

---

## 1.6.4 (français)

### Nouveau
- **Connexion depuis l'app à Kick, Instagram, Facebook, TikTok et X (Twitter)**, en plus de Twitch et YouTube (Paramètres > Comptes, ou depuis l'erreur affichée sous un lien). Vous vous connectez sur la page du site lui-même ; l'app ne voit jamais votre mot de passe.
- **YouTube fonctionne sans rien installer de plus** : YouTube demande désormais d'exécuter du JavaScript pour obtenir tous les formats. L'app le fournit elle-même.

### Modifié
- Quand un lien demande un compte, l'erreur propose de se connecter depuis l'app, puis Firefox s'il est installé, puis un fichier cookies.txt. Chrome, Edge et Brave ne sont plus proposés : ils ne laissent plus les autres applications lire leurs cookies.

---

## 1.6.3

### Fixed
- **"Restart & install" crashed** with an error window (spawn EACCES) instead of starting the update. The installer is now started with the Windows administrator prompt. If it still cannot start, the app says so and opens the installer's folder.

Versions up to 1.6.2 have this bug: to move to 1.6.3, download the installer from the website and run it once. It replaces the installed version and keeps the list, the settings and the licence.

---

## 1.6.3 (français)

### Corrigé
- **« Redémarrer et installer » plantait** avec une fenêtre d'erreur (spawn EACCES) au lieu de lancer la mise à jour. L'installeur est maintenant lancé avec la demande d'autorisation administrateur de Windows. S'il ne peut toujours pas démarrer, l'app l'indique et ouvre le dossier de l'installeur.

Les versions jusqu'à la 1.6.2 ont ce bug : pour passer en 1.6.3, téléchargez l'installeur depuis le site et lancez-le une fois. Il remplace la version installée et conserve la liste, les réglages et la licence.

---

## 1.6.2

### Fixed
- **A public video was refused with "The browser's cookies could not be read"** once a browser had been chosen for cookies: the choice stayed for every later link. The link is now checked again without cookies, and the choice is dropped when that works.
- The advice to turn on Chrome/Firefox cookies, shown under every YouTube, TikTok and Facebook video, is removed: it led to that error. Cookies are only needed for content reserved for a signed-in account.

### Changed
- The bundled browser extension (3.2.1) has its icon, and its name and description in five languages.

---

## 1.6.2 (français)

### Corrigé
- **Une vidéo publique était refusée avec « Impossible de lire les cookies du navigateur »** dès qu'un navigateur avait été choisi pour les cookies : ce choix restait pour tous les liens suivants. Le lien est maintenant revérifié sans cookies, et le choix est abandonné quand cela fonctionne.
- Le conseil d'activer les cookies de Chrome/Firefox, affiché sous chaque vidéo YouTube, TikTok et Facebook, est supprimé : il menait à cette erreur. Les cookies ne servent que pour un contenu réservé à un compte connecté.

### Modifié
- L'extension navigateur fournie (3.2.1) a son icône, et son nom et sa description en cinq langues.

---

## 1.6.1

### New
- **14-day Pro trial**: everything is unlocked for the first 14 days, with no key and no account.
- **Free version without a download count**: the limit of 10 downloads is gone, and free live recordings are no longer cut after 30 minutes. After the trial the free version keeps working with these limits: up to 1080p, 2 downloads at a time, 1 live recording at a time, 1 channel recorded automatically. MP3 extraction and video without sound are now free.
- **Aval Pro**: original quality with a new "Max" choice (4K and beyond), 10 downloads at a time, unlimited lives and channels, Twitch-ready mode, batch add, site grabber and scheduled hours. One paid version only; Elite keys keep working.
- **A licence is tied to your PCs**: a key works on the number of PCs it was sold for, and "Remove the licence from this PC" (click the version, bottom left) frees a place to move it to another computer.
- **The browser extension comes with the app**: Settings > Browser extension shows how to add it to Chrome, Edge or Brave in a minute. It updates with the app.

### Security
- A text that is not a link is refused before it reaches the download engines.
- The window only runs the app's own code, loads nothing from the network but thumbnails, and cannot be led to another page.
- The update installer is checked again right before it is run.
- Electron 45 (the previous version no longer received security fixes); two unused components removed.

---

## 1.6.1 (français)

### Nouveau
- **Essai Pro de 14 jours** : tout est débloqué pendant les 14 premiers jours, sans clé ni compte.
- **Version gratuite sans compteur** : la limite de 10 téléchargements disparaît, et les lives gratuits ne sont plus coupés au bout de 30 minutes. Après l'essai, la version gratuite continue de fonctionner avec ces limites : jusqu'en 1080p, 2 téléchargements à la fois, 1 live enregistré à la fois, 1 chaîne enregistrée automatiquement. L'extraction MP3 et la vidéo sans son deviennent gratuites.
- **Aval Pro** : qualité d'origine avec un nouveau choix « Max » (4K et plus), 10 téléchargements à la fois, lives et chaînes sans limite, mode Prêt pour Twitch, ajout en lot, aspirateur de site et plage horaire. Une seule version payante ; les clés Elite continuent de fonctionner.
- **Une licence est liée à vos PC** : une clé fonctionne sur le nombre de PC pour lequel elle a été vendue, et « Retirer la licence de ce PC » (clic sur la version, en bas à gauche) libère une place pour la déplacer sur un autre ordinateur.
- **L'extension navigateur est fournie avec l'app** : Paramètres > Extension navigateur montre comment l'ajouter à Chrome, Edge ou Brave en une minute. Elle se met à jour avec l'app.

### Sécurité
- Un texte qui n'est pas un lien est refusé avant d'atteindre les moteurs de téléchargement.
- La fenêtre n'exécute que le code de l'app, ne charge rien du réseau à part les miniatures, et ne peut pas être conduite vers une autre page.
- L'installeur de mise à jour est revérifié juste avant son lancement.
- Electron 45 (la version précédente ne recevait plus de correctifs de sécurité) ; deux composants inutilisés retirés.

---

## 1.6.0

### New
- **The app is now called Aval**, with a new icon. The update replaces Live & VOD Downloader and keeps the download list, the settings and the licence. The installer is named `Aval_Setup.exe`; the browser extension (3.2.0) carries the new name too.
- **New interface**: one list for everything (lives, videos, files, torrents, running or finished) instead of three screens. A panel on the right shows the selected download: connections, speed curve, Twitch control, checksum and every action.
- **Link bar always in view**: paste a link, a magnet or drop a .torrent file anywhere in the window. Ctrl+V works even when the bar is not focused.
- **Light and dark themes**, following Windows by default (Settings > General > Appearance).
- **Sidebar**: filters by state and by category, and the watched channels with their live status.
- **Status bar**: total speed, downloads in progress and waiting, speed limit, schedule, logs and free disk space.
- **Thumbnails** of videos in the list.
- The window now fits small screens (from 960 x 600).
- Settings, Channels and Tools screens redrawn; the site grabber moved to Tools and batch add to the "+" button of the link bar.
- **The app keeps running when its window is closed**: an icon next to the clock opens it again, and its right-click menu quits. Downloads, the watchlist and the schedule go on meanwhile. Can be turned off in the settings.
- **Start with Windows** (off by default): the app starts next to the clock, without opening its window.
- **Progress on the taskbar button**, and the number of downloads in progress on the icon.

### Fixed
- Opening the app a second time shows the one already running, instead of starting a second copy on the same download list.
- A recording started by a watched channel is listed under the channel's name instead of its link.
- Escape closes every dialog.

---

## 1.6.0 (français)

### Nouveau
- **L'app s'appelle désormais Aval**, avec une nouvelle icône. La mise à jour remplace Live & VOD Downloader et conserve la liste des téléchargements, les réglages et la licence. L'installeur se nomme `Aval_Setup.exe` ; l'extension navigateur (3.2.0) porte aussi le nouveau nom.
- **Nouvelle interface** : une seule liste pour tout (lives, vidéos, fichiers, torrents, en cours ou terminés) au lieu de trois écrans. Un volet à droite montre le téléchargement sélectionné : connexions, courbe de vitesse, contrôle Twitch, somme de contrôle et toutes les actions.
- **Barre de lien toujours visible** : collez un lien, un magnet ou déposez un fichier .torrent n'importe où dans la fenêtre. Ctrl+V fonctionne même si la barre n'a pas le focus.
- **Thèmes clair et sombre**, selon Windows par défaut (Paramètres > Général > Apparence).
- **Barre latérale** : filtres par état et par catégorie, et les chaînes surveillées avec leur état en direct.
- **Barre d'état** : vitesse totale, téléchargements en cours et en attente, limite de vitesse, planification, journal et espace disque libre.
- **Miniatures** des vidéos dans la liste.
- La fenêtre tient désormais sur les petits écrans (à partir de 960 x 600).
- Écrans Paramètres, Chaînes et Outils redessinés ; l'aspirateur de site passe dans Outils et l'ajout en lot sur le bouton « + » de la barre de lien.
- **L'app continue quand sa fenêtre est fermée** : une icône près de l'horloge la rouvre, et son menu (clic droit) permet de quitter. Les téléchargements, la surveillance de chaînes et la planification continuent pendant ce temps. Désactivable dans les réglages.
- **Démarrage avec Windows** (désactivé par défaut) : l'app démarre près de l'horloge, sans ouvrir sa fenêtre.
- **Progression sur le bouton de la barre des tâches**, et nombre de téléchargements en cours sur l'icône.

### Corrigé
- Ouvrir l'app une seconde fois affiche celle déjà lancée, au lieu de démarrer une seconde copie sur la même liste de téléchargements.
- Un enregistrement lancé par une chaîne surveillée s'affiche sous le nom de la chaîne au lieu de son lien.
- Échap ferme tous les dialogues.

---

## 1.5.3

### New
- **"Ready for Twitch" output format**, when adding a video or as the default in the settings: H.264 up to 1080p60 and AAC 48 kHz stereo, without re-encoding the picture. The finished file is checked from start to end (codecs, bitrate, lengths, keyframes, broadcast test) and marked Ready, To check or Not compatible, with the reason.
- Re-encoding on request only, with the graphics card when it works, time left and cancel.

### Fixed
- **Two videos of the same channel published on the same day shared one file name**: the second was shown as finished, but opened the first. File names now carry the video id and the picture height.
- A password written in the proxy address no longer appears in the logs.

---

## 1.5.3 (français)

### Nouveau
- **Format de sortie « Prêt pour Twitch »**, à l'ajout d'une vidéo ou par défaut dans les réglages : H.264 jusqu'à 1080p60 et AAC 48 kHz stéréo, sans réencoder l'image. Le fichier fini est contrôlé du début à la fin (codecs, débit, durées, images-clés, test de diffusion) et marqué Prêt, À vérifier ou Non compatible, avec la raison.
- Réencodage seulement à la demande, avec la carte graphique si elle fonctionne, temps restant et annulation.

### Corrigé
- **Deux vidéos d'une même chaîne publiées le même jour recevaient le même nom de fichier** : la seconde était annoncée terminée, mais ouvrait la première. Le nom contient maintenant l'identifiant de la vidéo et la hauteur de l'image.
- Un mot de passe écrit dans l'adresse du proxy n'apparaît plus dans les journaux.

---

## 1.5.2

### New
- **Pick the files of a torrent before it starts**: a torrent or magnet with several files opens a list (filter by name, "only videos / subtitles…", total size). Nothing is downloaded before you choose, and bits of the files left out are removed at the end.
- **A small download button on videos** (browser extension), instead of the large panel.

### Fixed
- YouTube downloads failing with "Requested format is not available", and videos sent by the extension saved without sound.
- The browser extension did not find the app in recent Chrome versions.
- Some sites (w3.org…) refused file downloads: the app announced itself as an outdated browser.
- A torrent whose files were already in the folder failed instead of being checked and completed.
- The trash button of the history deleted the downloaded file. It now only removes the line.
- **A live recording cut by a drop ended in several files**, and the final video only had what came after the last drop. The parts are now joined into one MP4.
- The browser extension let GitHub downloads (and other links that redirect to a signed address) go to the browser instead of the app.
- Importing Twitch follows stopped at 100 without saying so. Twitch does not let apps read further; the app now tells you how many were left out.
- The site grabber also announced itself as an outdated browser.

---

## 1.5.2 (français)

### Nouveau
- **Choisir les fichiers d'un torrent avant qu'il démarre** : un torrent ou un magnet avec plusieurs fichiers ouvre une liste (filtre par nom, « seulement les vidéos / sous-titres… », taille totale). Rien n'est téléchargé avant votre choix, et les morceaux des fichiers écartés sont retirés à la fin.
- **Un petit bouton de téléchargement sur les vidéos** (extension navigateur), à la place du grand panneau.

### Corrigé
- Les téléchargements YouTube qui échouaient avec « Requested format is not available », et les vidéos envoyées par l'extension enregistrées sans le son.
- L'extension ne trouvait pas l'app dans les versions récentes de Chrome.
- Certains sites (w3.org…) refusaient les téléchargements de fichiers : l'app se présentait comme un navigateur périmé.
- Un torrent dont les fichiers étaient déjà dans le dossier échouait au lieu d'être vérifié et terminé.
- Le bouton corbeille de l'historique supprimait le fichier téléchargé. Il retire maintenant seulement la ligne.
- **Un enregistrement de live coupé par une déconnexion finissait en plusieurs fichiers**, et la vidéo finale ne contenait que ce qui suivait la dernière coupure. Les morceaux sont maintenant assemblés en un seul MP4.
- L'extension laissait au navigateur les téléchargements GitHub (et les autres liens qui redirigent vers une adresse signée) au lieu de les envoyer à l'app.
- L'import des chaînes suivies sur Twitch s'arrêtait à 100 sans le dire. Twitch ne laisse pas les applications lire plus loin ; l'app indique maintenant combien ont été laissées de côté.
- L'aspirateur de site se présentait lui aussi comme un navigateur périmé.

---

## 1.5.1

### Fixed
- **Video downloads stayed at "Connecting to platform... 0%"** until they finished: progress, speed and time left show again.
- The size of fragmented streams (Twitch VODs) shows correctly.

### New
- **Sign in to Twitch and YouTube from the app** (Settings › Accounts, or from the error): sub-only VODs, members-only and age-restricted videos download whatever your browser. You sign in on the site's own page; the app never sees your password.
- **Clear link-check errors**: "This content needs an account", "The stream is offline", "Not available in your country"… with what to do, instead of yt-dlp's raw text. When cookies can help, the error offers to try again with them.
- Edge and Brave added to the cookie choices.

---

## 1.5.1 (français)

### Corrigé
- **Les téléchargements de vidéos restaient sur « Connexion à la plateforme… 0 % »** jusqu'à la fin : la progression, la vitesse et le temps restant s'affichent de nouveau.
- La taille des flux fragmentés (VOD Twitch) s'affiche correctement.

### Nouveau
- **Connexion à Twitch et YouTube depuis l'app** (Paramètres › Comptes, ou depuis l'erreur) : les VOD réservées aux abonnés, les vidéos pour membres et celles soumises à une limite d'âge se téléchargent, quel que soit votre navigateur. Vous vous connectez sur la page du site lui-même ; l'app ne voit jamais votre mot de passe.
- **Erreurs claires à la vérification d'un lien** : « Ce contenu demande un compte », « Le live est hors ligne », « Indisponible dans votre pays »… avec la marche à suivre, au lieu du texte brut de yt-dlp. Quand des cookies peuvent aider, l'erreur propose de réessayer avec.
- Edge et Brave ajoutés au choix des cookies.

---

## 1.5.0

The app becomes a full download manager: regular files, torrents and a browser extension join videos and lives.

### New
- **Multi-connection file downloads** (aria2): up to 16 connections per file, live segment view, resume after a cut, global speed limit.
- **Torrents, magnets and Metalink**, with the choice of which files to keep.
- **Persistent queue**: downloads survive a restart and come back paused; history is kept.
- **Queue control**: concurrent downloads (1–10), move up/down, automatic categories with a folder each.
- **Scheduler**: download only during set hours; sleep or shut down when everything is done (60-second warning).
- **Batch add** (paste many links or import a .txt) and **clipboard detection**.
- **Browser extension** for Chrome, Edge and Firefox, paired with a one-time code: catches downloads, right-click menu, lists every file on a page, spots video streams.
- **Site grabber**: lists every downloadable file a site links to, up to a chosen depth.
- **Checksums**: SHA-256 check of a finished file, or during the download with aria2.
- **Site rules**: folder, connections and cookies per site.
- **Video cutter** and **channel watchlist** (records lives automatically) are back in the Tools tab.
- Real settings: proxy, speed limit, language saved.

### Fixed
- Paused downloads no longer block the queue; resume goes back through the queue.
- Live recordings started by the watchlist now count against the free quota like any other download.
- The app update is only installed after its SHA-256 matches the published one, and a Mac or Linux PC is never offered the Windows installer.

### Under the hood
- Renderer runs sandboxed; main process and download manager split into modules; dead code removed; all text translated (English and French).

### Platforms
- This release ships for **Windows 10/11 (64-bit)**. macOS and Linux builds will follow.

---

## 1.5.0 (français)

L'app devient un vrai gestionnaire de téléchargement : fichiers classiques, torrents et extension navigateur rejoignent les vidéos et les lives.

### Nouveau
- **Fichiers en multi-connexion** (aria2) : jusqu'à 16 connexions par fichier, vue des segments en direct, reprise après coupure, limite de vitesse globale.
- **Torrents, magnets et Metalink**, avec le choix des fichiers à garder.
- **File persistante** : les téléchargements survivent à un redémarrage et reviennent en pause ; l'historique est conservé.
- **Contrôle de la file** : téléchargements simultanés (1 à 10), réordonnancement, catégories automatiques avec un dossier chacune.
- **Planificateur** : téléchargement aux heures choisies ; veille ou extinction quand tout est fini (60 secondes pour annuler).
- **Ajout en lot** (coller plusieurs liens ou importer un .txt) et **détection du presse-papiers**.
- **Extension navigateur** pour Chrome, Edge et Firefox, reliée par un code à usage unique : capte les téléchargements, menu clic droit, liste tous les fichiers d'une page, repère les flux vidéo.
- **Aspirateur de site** : liste tous les fichiers téléchargeables d'un site, jusqu'à la profondeur choisie.
- **Checksums** : vérification SHA-256 d'un fichier terminé, ou pendant le téléchargement avec aria2.
- **Règles par site** : dossier, connexions et cookies par site.
- Le **découpeur vidéo** et la **liste de chaînes surveillées** (enregistrement automatique des lives) reviennent dans l'onglet Outils.
- Vrais réglages : proxy, limite de vitesse, langue enregistrée.

### Corrigé
- Une pause ne bloque plus la file ; la reprise repasse par la file.
- Les lives lancés par la liste de chaînes comptent désormais dans le quota gratuit comme les autres téléchargements.
- La mise à jour de l'app n'est installée qu'après vérification de son SHA-256, et un Mac ou un PC Linux ne se voit plus proposer l'installeur Windows.

### Plateformes
- Cette version est disponible pour **Windows 10/11 (64 bits)**. Les versions macOS et Linux suivront.
