'use strict';

/**
 * aria2 sends a Cookie header to every address a download is redirected to, other sites
 * included. A link like https://site.example/out?to=https://evil.example/file.zip would
 * hand site.example's cookies to evil.example. Before giving aria2 a link with cookies,
 * follow its redirects here (each hop only gets the cookies while it stays on the same
 * site and on https): when the chain leaves the site, aria2 gets the address it leads to,
 * without the cookies.
 */

const MAX_HOPS = 10;
const TIMEOUT_MS = 8000;

/**
 * Returns { url, keepCookie }: the address to give aria2 and whether the cookies go with it.
 * `fetchFn` must not follow redirects by itself (it is called with redirect: 'manual').
 */
async function cookieSafeTarget(url, { cookie, headers = {}, fetchFn = globalThis.fetch, maxHops = MAX_HOPS, timeoutMs = TIMEOUT_MS } = {}) {
  const start = new URL(url);
  let current = start;
  for (let hop = 0; hop < maxHops; hop++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response;
    try {
      response = await fetchFn(current.href, {
        method: 'GET',
        redirect: 'manual',
        headers: { ...headers, Cookie: cookie, Range: 'bytes=0-0' },
        signal: controller.signal,
      });
    } catch {
      // The site could not be reached from here: aria2 will try and report it. Only the
      // site's own answers can lead elsewhere, and none was received.
      return { url: start.href, keepCookie: true };
    } finally {
      clearTimeout(timer);
    }
    try { await response.body?.cancel(); } catch { /* nothing to read */ }
    const location = response.status >= 300 && response.status < 400 && response.headers.get('location');
    // Stays on the site to the end: aria2 gets the original link (signed addresses expire)
    // and follows the same redirects itself.
    if (!location) return { url: start.href, keepCookie: true };
    let next;
    try { next = new URL(location, current); } catch { return { url: current.href, keepCookie: false }; }
    if (!['http:', 'https:'].includes(next.protocol)) return { url: current.href, keepCookie: false };
    const leavesSite = next.host !== start.host;
    const dropsTls = start.protocol === 'https:' && next.protocol !== 'https:';
    if (leavesSite || dropsTls) return { url: next.href, keepCookie: false };
    current = next;
  }
  // Too many hops on the same site: let aria2 follow them, without the cookies.
  return { url: current.href, keepCookie: false };
}

module.exports = { cookieSafeTarget };
