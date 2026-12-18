'use strict';

/**
 * Desktop browser user agents sent with downloads.
 *
 * Their version numbers follow the browsers' 4-week release cycle: a fixed, outdated
 * "Chrome/120" is a bot signal, and sites such as w3.org answer it with 403.
 * Chrome 120 and Firefox 121 both shipped in December 2023.
 */
const RELEASE_CYCLE_MS = 28 * 24 * 60 * 60 * 1000;
const CYCLE_ORIGIN = Date.UTC(2023, 11, 5);

function currentMajor(baseVersion, now = Date.now()) {
  return baseVersion + Math.max(0, Math.floor((now - CYCLE_ORIGIN) / RELEASE_CYCLE_MS));
}

function userAgents(now = Date.now()) {
  const chrome = currentMajor(120, now);
  const firefox = currentMajor(121, now);
  return [
    `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chrome}.0.0.0 Safari/537.36`,
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15',
    `Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:${firefox}.0) Gecko/20100101 Firefox/${firefox}.0`,
  ];
}

const USER_AGENTS = userAgents();

module.exports = { USER_AGENTS, userAgents, currentMajor };
