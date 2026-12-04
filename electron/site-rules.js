'use strict';

const MAX_RULES = 100;
const MAX_CONNECTIONS = 16;
const COOKIE_BROWSERS = ['chrome', 'firefox', 'edge', 'brave', 'opera', 'vivaldi', 'safari'];

/** "https://www.Example.com/path" or "*.example.com" -> "example.com"; invalid -> ''. */
function normalizeDomain(value) {
  if (typeof value !== 'string') return '';
  let text = value.trim().toLowerCase().replace(/^\*\./, '');
  if (!text) return '';
  if (!/^[a-z][a-z0-9+.-]*:\/\//.test(text)) text = `http://${text}`;
  try {
    const host = new URL(text).hostname.replace(/^www\./, '');
    return /^[a-z0-9.-]+\.[a-z0-9-]+$/.test(host) || host === 'localhost' ? host : '';
  } catch {
    return '';
  }
}

/** Valid, de-duplicated rules (later duplicates of a domain are dropped). */
function normalizeRules(input) {
  if (!Array.isArray(input)) return [];
  const seen = new Set();
  const rules = [];
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') continue;
    const domain = normalizeDomain(raw.domain);
    if (!domain || seen.has(domain)) continue;
    seen.add(domain);
    const connections = Number.parseInt(raw.connections, 10);
    rules.push({
      domain,
      folder: typeof raw.folder === 'string' ? raw.folder.trim().slice(0, 1024) : '',
      connections: Number.isFinite(connections) ? Math.min(MAX_CONNECTIONS, Math.max(0, connections)) : 0,
      cookieBrowser: COOKIE_BROWSERS.includes(raw.cookieBrowser) ? raw.cookieBrowser : '',
    });
    if (rules.length >= MAX_RULES) break;
  }
  return rules;
}

/** The most specific rule whose domain is the URL's host or one of its parents. */
function matchRule(url, rules) {
  let host;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  let best = null;
  for (const rule of rules || []) {
    if (host === rule.domain || host.endsWith(`.${rule.domain}`)) {
      if (!best || rule.domain.length > best.domain.length) best = rule;
    }
  }
  return best;
}

/** Download options with the rule applied (folder, connections, browser cookies). */
function applyRule(options, rule) {
  if (!rule) return options;
  const next = { ...options, siteRule: rule.domain };
  if (rule.folder) {
    next.outputFolder = rule.folder;
    next.baseFolder = rule.folder;
  }
  if (rule.connections > 0) next.connections = rule.connections;
  if (rule.cookieBrowser && !next.useCookies) {
    next.useCookies = true;
    next.cookieBrowser = rule.cookieBrowser;
  }
  return next;
}

module.exports = { normalizeDomain, normalizeRules, matchRule, applyRule, MAX_RULES };
