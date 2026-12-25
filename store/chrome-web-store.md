# Store listings: Aval

What is typed in the developer consoles (Chrome Web Store, Microsoft Edge Add-ons, Firefox Add-ons).
Packages: `store/aval-extension-<version>.zip` for Chrome and Edge (content of `dist-extension/chrome`),
`store/aval-extension-firefox-<version>.zip` for Firefox (content of `dist-extension/firefox`).

Once a store gives the extension its id, write it in `electron/native-setup.js` (`STORE_IDS`) and
publish an app update: the app only links by itself to the extension ids it knows.
Chrome Web Store id: `kkkdbigafnabpocggnodbleaomhhejli` (in the app since 1.7.0).
Edge Add-ons id: `egcpnddcdmghbgpbpjnfngfiecclhjgl`, Store ID `0RDCKFRD6BFV` (in the app from the next version).
Firefox Add-ons: id `aval@avaldownloader.com`, page https://addons.mozilla.org/firefox/addon/aval-downloader/
(desktop only: Firefox for Android has no native messaging).

## Store listing

- **Category**: Workflow & Planning (Productivity)
- **Language**: English (default); name and short description are localized in the package (en, fr, de, es, pt_BR).
- **Homepage**: https://avaldownloader.com/
- **Support**: https://x.com/avaldownloader (direct messages)

### Detailed description (English)

Aval is a free download manager for Windows, Mac and Linux. This extension is its link with your browser: it sends what you want to download to the Aval app, which does the downloading.

The extension needs the Aval desktop app, installed and running on the same computer. Without the app it does nothing.

What it does
• Download button on what you point at: a video or a live, a video thumbnail (YouTube home, channel pages), a video in a feed (X, Instagram, Facebook) or a large image. One click sends it to Aval.
• Download capture: files you download in the browser can be handed to Aval, which downloads them over several connections and resumes them after a cut.
• Right-click menu: send a link, or every link of a page, to Aval.
• Your sign-in, with your OK: when a link needs an account, Aval can use your sign-in on that site in this browser. A window asks you first (this time, always for this site, or refuse); only that site's cookies are given to the app.

Private by design
• The extension talks to one place only: the Aval app on your own computer (127.0.0.1). It sends nothing to any server, ours included.
• It links by itself to the Aval app installed on your computer, through the browser's channel for local apps: no code to type. (A one-time code shown in the app remains possible.)
• No account, no analytics, no advertising.

How to start
1. Install Aval from https://avaldownloader.com/ and open it once.
2. Add this extension. It finds the app by itself.

Only download content you have the right to download.

### Description détaillée (français)

Aval est un gestionnaire de téléchargement gratuit pour Windows, Mac et Linux. Cette extension fait le lien avec votre navigateur : elle envoie ce que vous voulez télécharger à l'app Aval, qui s'occupe du téléchargement.

L'extension a besoin de l'app Aval, installée et lancée sur le même ordinateur. Sans l'app, elle ne fait rien.

Ce qu'elle fait
• Bouton de téléchargement sur ce que vous survolez : une vidéo ou un live, une miniature de vidéo (accueil et chaînes YouTube), une vidéo dans un fil (X, Instagram, Facebook) ou une grande image. Un clic l'envoie à Aval.
• Capture des téléchargements : les fichiers téléchargés dans le navigateur peuvent être confiés à Aval, qui les télécharge sur plusieurs connexions et les reprend après une coupure.
• Menu clic droit : envoyez un lien, ou tous les liens d'une page, à Aval.
• Votre connexion, avec votre accord : quand un lien demande un compte, Aval peut utiliser votre connexion à ce site dans ce navigateur. Une fenêtre vous demande d'abord (cette fois, toujours pour ce site, ou refuser) ; seuls les cookies de ce site sont donnés à l'app.

Privée par conception
• L'extension ne parle qu'à un seul endroit : l'app Aval sur votre propre ordinateur (127.0.0.1). Elle n'envoie rien à aucun serveur, pas même aux nôtres.
• Elle se relie toute seule à l'app Aval installée sur votre ordinateur, par le canal du navigateur réservé aux applications locales : aucun code à saisir. (Un code à usage unique affiché dans l'app reste possible.)
• Pas de compte, pas de mesure d'audience, pas de publicité.

Pour commencer
1. Installez Aval depuis https://avaldownloader.com/ et ouvrez-le une fois.
2. Ajoutez cette extension. Elle trouve l'app toute seule.

Ne téléchargez que les contenus que vous avez le droit de télécharger.

## Privacy practices

### Single purpose

Send the downloads, links and media the user chooses in the browser to the Aval desktop app running on the same computer, which performs the download.

### Permission justifications

- **downloads**: to hand a download started in the browser over to the Aval app (the browser's own copy is cancelled once the app has taken it), so it is downloaded over several connections and can be resumed.
- **contextMenus**: adds "Download with Aval" and "Download all links of this page" to the right-click menu.
- **tabs**: reads the address and title of the tab the user acts on, to send that page to the app and to name the download.
- **webRequest**: observes the media requests of the current tab (HLS/DASH manifests and media files) to list the direct streams of a page in the button's menu. Requests are only read, never blocked or modified.
- **cookies**: only for one site at a time, and only after the user agrees in a window of the extension (this time, always for this site, or refuse), or when the user picks "Use my session on this site": that site's cookies are passed to the local app so it can download content the user is signed in to. They never leave the computer. The sites allowed for good are listed in the extension's window and can be removed there.
- **nativeMessaging**: connects to the Aval desktop app installed on the same computer (host `com.aval.bridge`, declared by the app for this user). It replaces typing a pairing code and carries the app's requests for one site's sign-in, which the user approves.
- **storage**: keeps the token of the local app and the user's choices (sites where the button is hidden, sites whose sign-in may be shared).
- **Host permission (all sites)**: the download button and the "download all links" action work on whatever page the user is on; the list of sites cannot be known in advance.
- **Remote code**: none. All code is in the package.

### Data usage

The extension transmits data to no remote server. Page addresses, link lists and, with the user's consent, one site's cookies are sent to the Aval app on the same computer (over 127.0.0.1 or the browser's native messaging channel).

Declared in the form, because the extension handles them even though they stay on the device:
- Authentication information (site cookies, on request)
- Web history (the address of the page sent to the app)
- Website content (links and media addresses of the page)

Certifications: data is not sold or transferred to third parties, not used for purposes unrelated to the single purpose, not used for creditworthiness or lending.

### Privacy policy URL

https://avaldownloader.com/privacy.html

## Microsoft Edge Add-ons

Same package as Chrome (`store/aval-extension-<version>.zip`), same texts and justifications.
Console: https://partner.microsoft.com/dashboard/microsoftedge (free developer account).
Category: Productivity.

### Update 3.5.1 (after 3.4.0)

Package: `store/aval-extension-3.5.1.zip`. Same permissions, same texts, same screenshots; only the code changes.

Notes for certification (typed in the console):

> Update from 3.4.0 to 3.5.1. No new permission and no change to the listing.
> - Security (fixes from an audit): the extension and the local app now prove the pairing token to each other instead of sending it; a site's cookies, shared only with the user's consent, go only to that site's own addresses; nothing is read from a private window; page scripts can no longer read the extension's storage or click its button.
> - A download started in the browser is handed to the app before the browser's "Save as" box appears; if the user refuses in the app, the browser keeps the download.
> - On TikTok's lists of lives, the button sends the live, not the list.
> - A cookie valid for one host only stays so when it is shared with the app (always after the user's consent).
> To test: install the Aval desktop app from https://avaldownloader.com/ and open it once; the extension then links to it by itself. Without the app the extension only shows that the app is not running.


## Firefox Add-ons (AMO)

Package: `store/aval-extension-firefox-<version>.zip`. Add-on id: `aval@avaldownloader.com`
(fixed in the package; the app accepts it from 1.7.6). Firefox 140 or later: the manifest declares
the data handed to the app (`data_collection_permissions`), which AMO requires for new add-ons. Console: https://addons.mozilla.org/developers/
Source code: none needed (no minified or generated code in the package). Same texts.
