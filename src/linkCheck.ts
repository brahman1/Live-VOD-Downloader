/**
 * Checks a link, with the sign-in it may need.
 *
 * A browser's session lent by the user is for the link it was lent for: it is returned with that
 * link's answer and kept nowhere else. Kept as the chosen cookies, it was sent again with the next
 * link, which then failed without the browser being asked ("Allow this time" worked once only).
 */
export interface LinkAnswer {
  success: boolean;
  errorCode?: string;
  /** The cookies file lent by the browser for this link. */
  sessionCookiePath?: string;
}

export interface CookieChoice {
  browser: string;
  filePath: string;
}

export interface LinkCheckApi<T extends LinkAnswer> {
  info: (url: string, options: { useCookies: boolean; cookieBrowser: string; cookieFilePath: string; customCookies?: string }) => Promise<T>;
  /** Whether a browser is linked (or, in Safari, a sign-in was shared). */
  linked?: () => Promise<boolean>;
  /** Asks the linked browser for its session on this site; it asks the user unless always allowed. */
  session?: (url: string) => Promise<{ file?: string; error?: string }>;
  asking?: (waiting: boolean) => void;
}

export const COOKIE_FIXABLE = ['NEEDS_LOGIN', 'SESSION_EXPIRED', 'BOT_CHECK', 'COOKIES_UNREADABLE'];
const NO_COOKIES = { useCookies: false, cookieBrowser: 'none', cookieFilePath: '' };

/** @returns the answer, and whether the chosen browser turned out useless and is to be forgotten. */
export async function checkLink<T extends LinkAnswer>(api: LinkCheckApi<T>, url: string, { browser, filePath }: CookieChoice, customCookies = ''): Promise<{ data: T; forgetBrowser: boolean }> {
  const useCookies = browser !== 'none' && (browser !== 'file' || Boolean(filePath));
  const data = await api.info(url, { useCookies, cookieBrowser: browser, cookieFilePath: filePath, ...(customCookies ? { customCookies } : {}) });
  // A browser picked for an earlier link stays selected. If its cookies cannot be read,
  // most links (public videos) work without them: try that before showing an error.
  if (!data.success && useCookies && data.errorCode === 'COOKIES_UNREADABLE') {
    const plain = await api.info(url, NO_COOKIES);
    if (plain.success) return { data: plain, forgetBrowser: true };
  }
  // A link that needs an account: the session of a browser where the user is signed in, through
  // the extension (the user says yes in the browser, once or for good).
  const pickedFile = browser === 'file' && Boolean(filePath);
  if (!data.success && COOKIE_FIXABLE.includes(data.errorCode || '') && !pickedFile && api.session && await api.linked?.().catch(() => false)) {
    api.asking?.(true);
    const session = await api.session(url).catch(() => ({ error: 'FAILED' }) as { file?: string; error?: string });
    api.asking?.(false);
    if (session.file) {
      const signedIn = await api.info(url, { useCookies: true, cookieBrowser: 'file', cookieFilePath: session.file });
      if (signedIn.success) return { data: { ...signedIn, sessionCookiePath: session.file }, forgetBrowser: false };
    }
  }
  return { data, forgetBrowser: false };
}
