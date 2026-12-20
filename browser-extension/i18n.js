// Texts of the extension, in the app's languages. The extension speaks the language chosen in
// the app (sent by the app when the extension finds it), else the browser's language.
// Shared by the background worker (importScripts), the popup and the in-page button.

const AVAL_TEXTS = {
  en: {
    // In-page button
    download: 'Download',
    downloadImage: 'Download image',
    record: 'Record',
    more: 'More choices',
    sending: 'Sending…',
    added: 'Added to the app',
    pageVideo: 'This video',
    pageLive: 'This live',
    recommended: 'recommended',
    directStream: 'Direct stream',
    useSession: 'Use my session on this site',
    useSessionHint: 'For content reserved to subscribers or members.',
    hideVideo: 'Hide on this page',
    hideSite: 'Hide on this site',
    appClosed: 'Open Aval, then try again.',
    notPaired: 'Extension not paired: click its icon and enter the code shown in the app.',
    failed: 'Could not send: ',
    confirmInApp: 'Pick the quality in the app.',
    confirmLinkInApp: 'Confirm the download in the app.',
    // Right-click menu and toolbar icon
    menuLink: 'Download link with Aval',
    menuMedia: 'Download this media with Aval',
    menuPage: 'Download the video of this page',
    menuAll: 'Download everything on this page…',
    titlePairing: 'pairing needed (click here)',
    titleAppClosed: 'app closed',
    reloadPage: 'Reload the page and try again',
    videoFile: 'Video file',
    // Popup
    searching: 'Looking for the app…',
    pairingHint: 'In the app: Settings → Browser extension → "Generate a pairing code". Type it here.',
    pair: 'Pair',
    captureDownloads: 'Send browser downloads to the app',
    minCapture: 'Smallest file sent (MB)',
    sendCookies: 'Send the site\'s cookies',
    videoButton: 'Download button on videos and images',
    cookiesHint: 'Cookies let the app download files that need you to be signed in. They stay on this computer.',
    unpair: 'Unpair this browser',
    statusNotFound: 'App not found (ports 9090-9099)',
    statusConnected: 'Connected to the app{version} (port {port})',
    statusNeedsPairing: 'App found: pairing needed',
    showSites: 'Show the button again on {n} hidden site(s)',
    codeDigits: 'The code has 6 digits.',
    APP_NOT_RUNNING: 'The app is not running.',
    PAIRING_CODE_INVALID: 'Wrong code.',
    PAIRING_EXPIRED: 'Code expired: generate a new one in the app.',
    NOT_PAIRED: 'Browser not paired.',
  },
  fr: {
    download: 'Télécharger',
    downloadImage: 'Télécharger l\'image',
    record: 'Enregistrer',
    more: 'Plus de choix',
    sending: 'Envoi…',
    added: 'Ajouté à l\'app',
    pageVideo: 'Cette vidéo',
    pageLive: 'Ce live',
    recommended: 'recommandé',
    directStream: 'Flux direct',
    useSession: 'Utiliser ma session sur ce site',
    useSessionHint: 'Pour le contenu réservé aux abonnés ou aux membres.',
    hideVideo: 'Masquer sur cette page',
    hideSite: 'Masquer sur ce site',
    appClosed: 'Ouvrez Aval, puis réessayez.',
    notPaired: 'Extension non associée : cliquez sur son icône et entrez le code affiché dans l\'app.',
    failed: 'Échec de l\'envoi : ',
    confirmInApp: 'Choisissez la qualité dans l\'app.',
    confirmLinkInApp: 'Confirmez le téléchargement dans l\'app.',
    menuLink: 'Télécharger le lien avec Aval',
    menuMedia: 'Télécharger ce média avec Aval',
    menuPage: 'Télécharger la vidéo de cette page',
    menuAll: 'Tout télécharger sur cette page…',
    titlePairing: 'association requise (cliquez ici)',
    titleAppClosed: 'application fermée',
    reloadPage: 'Rechargez la page puis réessayez',
    videoFile: 'Fichier vidéo',
    searching: 'Recherche de l\'application…',
    pairingHint: 'Dans l\'application : Paramètres → Extension navigateur → « Générer un code d\'association ». Saisissez-le ici.',
    pair: 'Associer',
    captureDownloads: 'Envoyer les téléchargements du navigateur à l\'app',
    minCapture: 'Taille minimale envoyée (Mo)',
    sendCookies: 'Envoyer les cookies du site',
    videoButton: 'Bouton de téléchargement sur les vidéos et les images',
    cookiesHint: 'Les cookies permettent de télécharger les fichiers protégés par une connexion. Ils restent sur cet ordinateur.',
    unpair: 'Dissocier ce navigateur',
    statusNotFound: 'Application non détectée (ports 9090-9099)',
    statusConnected: 'Connecté à l\'application{version} (port {port})',
    statusNeedsPairing: 'Application détectée : association requise',
    showSites: 'Réafficher le bouton sur {n} site(s) masqué(s)',
    codeDigits: 'Le code contient 6 chiffres.',
    APP_NOT_RUNNING: 'L\'application n\'est pas lancée.',
    PAIRING_CODE_INVALID: 'Code incorrect.',
    PAIRING_EXPIRED: 'Code expiré : générez-en un nouveau dans l\'application.',
    NOT_PAIRED: 'Navigateur non associé.',
  },
};

/** 'fr' or 'en': the app's language when known, else the browser's. */
function avalLanguage(appLanguage, browserLanguage) {
  if (appLanguage === 'fr' || appLanguage === 'en') return appLanguage;
  return String(browserLanguage || '').toLowerCase().startsWith('fr') ? 'fr' : 'en';
}

function avalTexts(appLanguage, browserLanguage) {
  return AVAL_TEXTS[avalLanguage(appLanguage, browserLanguage)];
}

if (typeof module !== 'undefined') module.exports = { AVAL_TEXTS, avalLanguage, avalTexts };
