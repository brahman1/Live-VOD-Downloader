'use strict';

// Checks a detached OpenPGP signature (gpg --detach-sign) with one RSA key known in advance.
// Only what yt-dlp's releases use is read: version 4 signatures of a file, RSA, SHA-2 (RFC 4880,
// section 5.2). Anything else is refused. The arithmetic is Node's; nothing here signs.

const crypto = require('crypto');

const HASHES = { 8: 'sha256', 9: 'sha384', 10: 'sha512' };

/** Splits OpenPGP data into packets; throws on anything cut short or of unknown length. */
function packets(buffer) {
  const found = [];
  let at = 0;
  const need = (count) => { if (at + count > buffer.length) throw new Error('OpenPGP data cut short'); };
  while (at < buffer.length) {
    const head = buffer[at++];
    if (!(head & 0x80)) throw new Error('not OpenPGP data');
    let tag;
    let length;
    if (head & 0x40) {
      tag = head & 0x3f;
      need(1);
      const first = buffer[at++];
      if (first < 192) length = first;
      else if (first < 224) { need(1); length = ((first - 192) << 8) + buffer[at++] + 192; }
      else if (first === 255) { need(4); length = buffer.readUInt32BE(at); at += 4; }
      else throw new Error('partial OpenPGP packet');
    } else {
      tag = (head >> 2) & 0x0f;
      const size = [1, 2, 4][head & 3];
      if (!size) throw new Error('OpenPGP packet without a length');
      need(size);
      length = buffer.readUIntBE(at, size);
      at += size;
    }
    need(length);
    found.push({ tag, body: buffer.subarray(at, at + length) });
    at += length;
  }
  return found;
}

/** True when this signature packet signs `data` with `key`. */
function signs(body, data, key, keyBytes) {
  // version 4, signature of a binary file, RSA, a SHA-2 hash
  if (body.length < 6 || body[0] !== 4 || body[1] !== 0 || body[2] !== 1 || !HASHES[body[3]]) return false;
  const hashedEnd = 6 + body.readUInt16BE(4);
  if (hashedEnd + 2 > body.length) return false;
  let at = hashedEnd + 2 + body.readUInt16BE(hashedEnd) + 2; // unhashed part, then the hash's first 2 bytes
  if (at + 2 > body.length) return false;
  const size = Math.ceil(body.readUInt16BE(at) / 8);
  at += 2;
  if (size === 0 || size > keyBytes || at + size !== body.length) return false;
  const value = Buffer.concat([Buffer.alloc(keyBytes - size), body.subarray(at)]);
  const trailer = Buffer.from([4, 0xff, 0, 0, 0, 0]);
  trailer.writeUInt32BE(hashedEnd, 2);
  return crypto.createVerify(HASHES[body[3]]).update(data).update(body.subarray(0, hashedEnd)).update(trailer).verify(key, value);
}

/**
 * @param {Buffer} data the signed file
 * @param {Buffer} signature its .sig, in binary form
 * @param {{n: string, e: string}} rsa the signer's public key (base64url)
 */
function verifyDetached(data, signature, { n, e }) {
  try {
    const key = crypto.createPublicKey({ key: { kty: 'RSA', n, e }, format: 'jwk' });
    const keyBytes = Buffer.from(n, 'base64url').length;
    return packets(signature).some(({ tag, body }) => tag === 2 && signs(body, data, key, keyBytes));
  } catch (_) {
    return false;
  }
}

module.exports = { verifyDetached, packets };
