'use strict';

const crypto = require('crypto');

/**
 * Updates are signed. The checksum next to an installer comes from the same place as the
 * installer, so whoever could replace one could replace both; the signature cannot be made
 * without the private key, which never leaves the publisher's computer. The app only installs a
 * file whose signature matches one of the public keys below.
 *
 * What is signed is the version, the file's name and its SHA-256: a signed file cannot be
 * offered under another version number (an old, vulnerable release shown as "new") or as
 * another platform's installer.
 *
 * Several keys may be listed, so a new key can be introduced one version before the old one
 * is retired.
 */
const RELEASE_KEYS = [
  // Ed25519 public keys, base64 of the 32 raw bytes.
  '5+2bjs74FZmcJePhoc+MjRUJMH7fJBWy6syQqIe5V6s=',
];

// DER header of an Ed25519 public key (SubjectPublicKeyInfo), before its 32 bytes.
const SPKI_ED25519 = Buffer.from('302a300506032b6570032100', 'hex');

function publicKey(base64) {
  const raw = Buffer.from(String(base64), 'base64');
  if (raw.length !== 32) throw new Error('not an Ed25519 public key');
  return crypto.createPublicKey({ key: Buffer.concat([SPKI_ED25519, raw]), format: 'der', type: 'spki' });
}

/** The exact text a release signature covers. */
function signedText(version, name, sha256) {
  const clean = [version, name, sha256].map((value) => String(value));
  if (clean.some((value) => !value || /[\r\n]/.test(value))) throw new Error('invalid release description');
  return `aval-update-v1\n${clean[0]}\n${clean[1]}\n${clean[2].toLowerCase()}\n`;
}

/** True when `signature` (base64) is a publisher's signature of this version, name and hash. */
function verifyRelease({ version, name, sha256, signature }, keys = RELEASE_KEYS) {
  let text;
  let sig;
  try {
    text = Buffer.from(signedText(version, name, sha256));
    sig = Buffer.from(String(signature || '').trim(), 'base64');
  } catch (_) {
    return false;
  }
  if (sig.length !== 64) return false;
  return keys.some((key) => {
    try { return crypto.verify(null, text, publicKey(key), sig); } catch (_) { return false; }
  });
}

module.exports = { verifyRelease, signedText, RELEASE_KEYS };
