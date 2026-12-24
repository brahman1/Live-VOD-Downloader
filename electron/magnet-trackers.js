'use strict';

/**
 * Public trackers given to a magnet link that names none.
 *
 * Such a link (the one archlinux.org publishes, for instance) can only find peers through the
 * DHT network, and aria2 cannot join it from an empty routing table: the download stayed at
 * 0 % for ever. A tracker answers at once with a first list of peers.
 *
 * Each of these answered on 24 December 2026. They are tried in this order; the last one
 * speaks HTTP, for networks that block UDP.
 */
const DEFAULT_TRACKERS = Object.freeze([
  'udp://tracker.opentrackr.org:1337/announce',
  'udp://open.demonii.com:1337/announce',
  'udp://tracker.torrent.eu.org:451/announce',
  'udp://exodus.desync.com:6969/announce',
  'http://tracker.opentrackr.org:1337/announce',
]);

/**
 * The link to hand to aria2: the same magnet with the default trackers when it has none.
 * A magnet that names a tracker, even one, is left as it is: its author chose where it is
 * announced, and a private torrent must not be announced anywhere else. Anything that is
 * not a magnet link comes back unchanged.
 */
function withDefaultTrackers(url) {
  if (typeof url !== 'string' || !/^magnet:\?/i.test(url)) return url;
  // "tr=" and the numbered form "tr.1=" both name a tracker.
  if (/[?&]tr(\.\d+)?=/i.test(url)) return url;
  const separator = /[?&]$/.test(url) ? '' : '&';
  return url + separator + DEFAULT_TRACKERS.map((tracker) => `tr=${encodeURIComponent(tracker)}`).join('&');
}

module.exports = { DEFAULT_TRACKERS, withDefaultTrackers };
