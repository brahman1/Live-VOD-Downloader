# Chrome Web Store listing: Aval

What is typed in the developer console. Package: `store/aval-extension-<version>.zip`
(`npm run build:extension`, then zip the content of `dist-extension/chrome`).

## Store listing

- **Category**: Workflow & Planning (Productivity)
- **Language**: English (default); name and short description are localized in the package (en, fr, de, es, pt_BR).
- **Homepage**: https://brahman1.github.io/DownloaderWebSite/
- **Support**: https://github.com/brahman1/DownloaderWebSite/issues

### Detailed description (English)

Aval is a free download manager for Windows. This extension is its link with your browser: it sends what you want to download to the Aval app, which does the downloading.

The extension needs the Aval desktop app, installed and running on the same computer. Without the app it does nothing.

What it does
• Download button on videos: hover a video or a live stream, click, and the page is sent to Aval.
• Download capture: files you download in the browser can be handed to Aval, which downloads them over several connections and resumes them after a cut.
• Right-click menu: send a link, or every link of a page, to Aval.
• Your session when you ask for it: for content reserved for subscribers or members, "Use my session on this site" passes that site's cookies to the app for this download.

Private by design
• The extension talks to one place only: the Aval app on your own computer (127.0.0.1). It sends nothing to any server, ours included.
• It only answers the app you paired it with, using a one-time code shown in the app.
• No account, no analytics, no advertising.

How to start
1. Install Aval from https://brahman1.github.io/DownloaderWebSite/
2. In Aval, open Settings > Browser extension and generate a pairing code.
3. Click the extension's icon and type the code.

Only download content you have the right to download.

### Description détaillée (français)

Aval est un gestionnaire de téléchargement gratuit pour Windows. Cette extension fait le lien avec votre navigateur : elle envoie ce que vous voulez télécharger à l'app Aval, qui s'occupe du téléchargement.

L'extension a besoin de l'app Aval, installée et lancée sur le même ordinateur. Sans l'app, elle ne fait rien.

Ce qu'elle fait
• Bouton de téléchargement sur les vidéos : survolez une vidéo ou un live, cliquez, la page est envoyée à Aval.
• Capture des téléchargements : les fichiers téléchargés dans le navigateur peuvent être confiés à Aval, qui les télécharge sur plusieurs connexions et les reprend après une coupure.
• Menu clic droit : envoyez un lien, ou tous les liens d'une page, à Aval.
• Votre session quand vous le demandez : pour un contenu réservé aux abonnés ou aux membres, « Utiliser ma session sur ce site » transmet les cookies de ce site à l'app pour ce téléchargement.

Privée par conception
• L'extension ne parle qu'à un seul endroit : l'app Aval sur votre propre ordinateur (127.0.0.1). Elle n'envoie rien à aucun serveur, pas même aux nôtres.
• Elle ne répond qu'à l'app avec laquelle vous l'avez associée, par un code à usage unique affiché dans l'app.
• Pas de compte, pas de mesure d'audience, pas de publicité.

Pour commencer
1. Installez Aval depuis https://brahman1.github.io/DownloaderWebSite/
2. Dans Aval, ouvrez Paramètres > Extension navigateur et générez un code d'association.
3. Cliquez sur l'icône de l'extension et saisissez le code.

Ne téléchargez que les contenus que vous avez le droit de télécharger.

## Privacy practices

### Single purpose

Send the downloads, links and media the user chooses in the browser to the Aval desktop app running on the same computer, which performs the download.

### Permission justifications

- **downloads**: to hand a download started in the browser over to the Aval app (the browser's own copy is cancelled once the app has taken it), so it is downloaded over several connections and can be resumed.
- **contextMenus**: adds "Download with Aval" and "Download all links of this page" to the right-click menu.
- **tabs**: reads the address and title of the tab the user acts on, to send that page to the app and to name the download.
- **webRequest**: observes the media requests of the current tab (HLS/DASH manifests and media files) to list the direct streams of a page in the button's menu. Requests are only read, never blocked or modified.
- **cookies**: only when the user picks "Use my session on this site", or for a download the user hands over: the cookies of that one site are passed to the local app so it can download content the user is signed in to. They go to 127.0.0.1 only.
- **storage**: keeps the pairing token of the local app and the user's choices (sites where the button is hidden).
- **Host permission (all sites)**: the download button and the "download all links" action work on whatever page the user is on; the list of sites cannot be known in advance.
- **Remote code**: none. All code is in the package.

### Data usage

The extension transmits data to no remote server. Page addresses, link lists and, on the user's request, a site's cookies are sent to the Aval app on the same computer over 127.0.0.1, after pairing with a one-time code.

Declared in the form, because the extension handles them even though they stay on the device:
- Authentication information (site cookies, on request)
- Web history (the address of the page sent to the app)
- Website content (links and media addresses of the page)

Certifications: data is not sold or transferred to third parties, not used for purposes unrelated to the single purpose, not used for creditworthiness or lending.

### Privacy policy URL

https://brahman1.github.io/DownloaderWebSite/privacy.html
