'use strict';

/**
 * Signs release files for the app's updater (see electron/update-signature.js).
 *
 *   node scripts/sign-release.js keygen
 *       makes the signing key if there is none, and prints the PUBLIC key to put in the app
 *   node scripts/sign-release.js sign <version> <file> [<file> ...]
 *       writes <file>.sig next to each file
 *   node scripts/sign-release.js sign-hash <version> <name> <sha256>
 *       prints the signature of a file that is not on this computer (a Mac disk image)
 *
 * The private key stays outside the repository: AVAL_SIGNING_KEY, else
 * ~/.aval/release-signing-key.pem. It is never printed. Keep a copy of it offline: without
 * it no update can be signed any more.
 */

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { signedText, verifyRelease } = require('../electron/update-signature');

const keyPath = () => process.env.AVAL_SIGNING_KEY || path.join(os.homedir(), '.aval', 'release-signing-key.pem');

function loadKey() {
  const file = keyPath();
  if (!fs.existsSync(file)) throw new Error(`no signing key at ${file} (run: node scripts/sign-release.js keygen)`);
  return crypto.createPrivateKey(fs.readFileSync(file, 'utf8'));
}

/** base64 of the 32 raw bytes of the public key. */
function publicKeyOf(privateKey) {
  return crypto.createPublicKey(privateKey).export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64');
}

function sign(privateKey, version, name, sha256) {
  const signature = crypto.sign(null, Buffer.from(signedText(version, name, sha256)), privateKey).toString('base64');
  // Never hand out a signature the app would refuse.
  if (!verifyRelease({ version, name, sha256, signature }, [publicKeyOf(privateKey)])) throw new Error('self-check failed');
  return signature;
}

const sha256Of = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function main([command, ...args]) {
  if (command === 'keygen') {
    const file = keyPath();
    if (!fs.existsSync(file)) {
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      const { privateKey } = crypto.generateKeyPairSync('ed25519');
      fs.writeFileSync(file, privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600, flag: 'wx' });
      console.log(`New signing key written to ${file}`);
    } else {
      console.log(`Signing key already at ${file}`);
    }
    console.log(`Public key: ${publicKeyOf(loadKey())}`);
    return;
  }
  if (command === 'sign') {
    const [version, ...files] = args;
    if (!version || !files.length) throw new Error('usage: sign <version> <file> [<file> ...]');
    const key = loadKey();
    for (const file of files) {
      const signature = sign(key, version, path.basename(file), sha256Of(file));
      fs.writeFileSync(`${file}.sig`, `${signature}\n`);
      console.log(`${path.basename(file)}.sig`);
    }
    return;
  }
  if (command === 'sign-hash') {
    const [version, name, sha256] = args;
    if (!version || !name || !/^[0-9a-f]{64}$/i.test(sha256 || '')) throw new Error('usage: sign-hash <version> <name> <sha256>');
    console.log(sign(loadKey(), version, name, sha256));
    return;
  }
  throw new Error('usage: keygen | sign <version> <file>... | sign-hash <version> <name> <sha256>');
}

if (require.main === module) {
  try { main(process.argv.slice(2)); } catch (error) { console.error(error.message); process.exit(1); }
}

module.exports = { sign, publicKeyOf };
