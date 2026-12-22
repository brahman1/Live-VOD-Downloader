'use strict';

const { classifyByUrl } = require('./url-router');
const { USER_AGENTS } = require('./user-agents');

const MAX_LINKS = 500;
const MAX_PAGE_BYTES = 5 * 1024 * 1024;
const LINK_PROTOCOLS = new Set(['http:', 'https:', 'ftp:']);
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code) => {
    if (code[0] === '#') {
      const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : match;
    }
    return ENTITIES[code.toLowerCase()] ?? match;
  });
}

function absolute(href, base) {
  try {
    const url = new URL(decodeEntities(href.trim()), base);
    if (!LINK_PROTOCOLS.has(url.protocol)) return null;
    url.hash = '';
    return url.toString();
  } catch {
    return null;
  }
}

const stripTags = (html) => decodeEntities(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim().slice(0, 200);

/**
 * Links of an HTML page: anchors (with their text) and media/image sources.
 * Regex-based on purpose: the main process has no DOM and never runs page scripts.
 */
function extractLinks(html, pageUrl) {
  // An unclosed comment or script runs to the end of the page in one match: otherwise every
  // later "<!--" would scan the rest of a 5 MB page again (minutes of CPU).
  const source = String(html || '').replace(/<!--[\s\S]*?(?:-->|$)/g, '').replace(/<script\b[\s\S]*?(?:<\/script>|$)/gi, '');
  const baseTag = source.match(/<base\b[^>]*\bhref\s*=\s*["']([^"']+)["']/i);
  const base = (baseTag && absolute(baseTag[1], pageUrl)) || pageUrl;
  const links = new Map();
  const add = (href, text) => {
    const url = absolute(href, base);
    if (!url) return;
    const known = links.get(url);
    if (!known) links.set(url, { url, text });
    else if (!known.text && text) known.text = text;
  };

  // The link text is looked for over 2000 characters at most, for the same reason.
  const anchor = /<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]{0,2000}?)<\/a>/gi;
  for (const m of source.matchAll(anchor)) add(m[1] ?? m[2] ?? m[3], stripTags(m[4]));

  const media = /<(?:img|video|audio|source|track|embed)\b[^>]*?\b(?:src|data-src)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
  for (const m of source.matchAll(media)) add(m[1] ?? m[2] ?? m[3], '');

  return [...links.values()];
}

async function readCapped(response, max) {
  if (!response.body || typeof response.body.getReader !== 'function') return (await response.text()).slice(0, max);
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  while (size < max) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
  }
  reader.cancel().catch(() => {});
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).subarray(0, max).toString('utf8');
}

async function fetchPage(url, { fetchFn, timeoutMs }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchFn(url, {
      redirect: 'follow',
      signal: controller.signal,
      // A current browser version: an outdated one is a bot signal some sites answer with 403.
      headers: { 'User-Agent': USER_AGENTS[0] },
    });
    const type = response.headers.get('content-type') || '';
    if (!response.ok || !/text\/html|application\/xhtml/i.test(type)) return null;
    const length = Number(response.headers.get('content-length') || 0);
    if (length > MAX_PAGE_BYTES) return null;
    // Read up to the limit only: a page sent without its length could be endless.
    const text = await readCapped(response, MAX_PAGE_BYTES);
    return { html: text, finalUrl: response.url || url };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Collects the downloadable links of a page and, with depth 2, of the pages
 * it links to on the same site (files may live on another host, e.g. a CDN).
 * Pages themselves are crawled, not returned; other sites' pages are skipped.
 */
async function grabSite(startUrl, { depth = 1, maxPages = 30, fetchFn = fetch, timeoutMs = 15000 } = {}) {
  const start = absolute(startUrl, undefined);
  if (!start || !/^https?:/.test(start)) throw new Error('INVALID_URL');
  const startHost = new URL(start).hostname;
  const visited = new Set();
  const found = new Map();
  let frontier = [start];
  let pages = 0;

  for (let level = 1; level <= Math.min(2, Math.max(1, depth)) && frontier.length; level++) {
    const next = [];
    for (const pageUrl of frontier) {
      if (visited.has(pageUrl) || pages >= maxPages) continue;
      visited.add(pageUrl);
      const page = await fetchPage(pageUrl, { fetchFn, timeoutMs });
      if (!page) continue;
      pages++;
      for (const link of extractLinks(page.html, page.finalUrl)) {
        const host = new URL(link.url).hostname;
        const kind = classifyByUrl(link.url);
        // Links without a file extension are most likely pages: crawl same-site ones, list none.
        if (kind === 'unknown') {
          if (host === startHost && level < depth) next.push(link.url);
          continue;
        }
        if (!found.has(link.url) && found.size < MAX_LINKS) found.set(link.url, link);
      }
    }
    frontier = next;
  }

  if (pages === 0) throw new Error('PAGE_UNREACHABLE');
  return { pageUrl: start, pages, links: [...found.values()] };
}

module.exports = { extractLinks, grabSite, decodeEntities };
