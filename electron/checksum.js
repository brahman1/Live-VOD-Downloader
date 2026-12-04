'use strict';

const crypto = require('crypto');
const fs = require('fs');

// Hex length -> algorithm, for checksums pasted without a name.
const BY_LENGTH = { 32: 'md5', 40: 'sha1', 64: 'sha256', 128: 'sha512' };
const NAMES = { md5: 'md5', sha1: 'sha1', 'sha-1': 'sha1', sha256: 'sha256', 'sha-256': 'sha256', sha512: 'sha512', 'sha-512': 'sha512' };
// aria2 spells them with a dash.
const ARIA2_NAMES = { md5: 'md5', sha1: 'sha-1', sha256: 'sha-256', sha512: 'sha-512' };
const ALGORITHMS = Object.keys(ARIA2_NAMES);

/**
 * Reads an expected checksum as published on download pages:
 * "abc123…", "sha256:abc…", "SHA-256=abc…", or a sha256sum line "abc…  file.zip".
 * Returns { algo, hex } or null.
 */
function parseExpected(input) {
  if (typeof input !== 'string') return null;
  const text = input.trim().toLowerCase();
  if (!text) return null;
  const named = text.match(/^(md5|sha-?1|sha-?256|sha-?512)\s*[:=\s]\s*([0-9a-f]+)$/);
  if (named) {
    const algo = NAMES[named[1]];
    return BY_LENGTH[named[2].length] === algo ? { algo, hex: named[2] } : null;
  }
  const hex = text.split(/\s+/)[0].replace(/^\*/, '');
  if (!/^[0-9a-f]+$/.test(hex)) return null;
  const algo = BY_LENGTH[hex.length];
  return algo ? { algo, hex } : null;
}

/** Streams a file through the hash (large files never sit in memory). */
function hashFile(filePath, algo = 'sha256') {
  if (!ALGORITHMS.includes(algo)) return Promise.reject(new Error(`Unsupported algorithm: ${algo}`));
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash(algo);
    const stream = fs.createReadStream(filePath, { highWaterMark: 1024 * 1024 });
    stream.on('error', reject);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

/** Verifies a file: with an expected value, compares; without, returns its SHA-256. */
async function verifyFile(filePath, expected) {
  const parsed = expected ? parseExpected(expected) : null;
  if (expected && !parsed) return { success: false, error: 'CHECKSUM_FORMAT' };
  const algo = parsed ? parsed.algo : 'sha256';
  const actual = await hashFile(filePath, algo);
  return { success: true, algo, actual, match: parsed ? actual === parsed.hex : null };
}

/** aria2 "checksum" option value ("sha-256=<hex>"), or null when the input is not a checksum. */
function aria2Checksum(expected) {
  const parsed = parseExpected(expected);
  return parsed ? `${ARIA2_NAMES[parsed.algo]}=${parsed.hex}` : null;
}

module.exports = { parseExpected, hashFile, verifyFile, aria2Checksum, ALGORITHMS };
