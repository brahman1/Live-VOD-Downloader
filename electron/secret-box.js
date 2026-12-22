'use strict';

// Secrets kept on disk (the bridge token, the licence key, the signed-in accounts' cookies) are
// encrypted with a key the operating system keeps for this account: DPAPI on Windows, the
// Keychain on macOS, the keyring on Linux. A copy of the files (a backup, a synchronised folder,
// another account on the computer) is useless without that key.
//
// It does not stop a program running as the same user while the session is open: nothing kept
// on the computer can.

const PREFIX = 'enc:v1:';

/**
 * @param {Electron.SafeStorage} safeStorage Electron's safeStorage (usable once the app is ready)
 * @returns {{usable(): boolean, seal(text: string): string, open(value: string): string, sealed(value: unknown): boolean}}
 */
function secretBox(safeStorage, { platform = process.platform } = {}) {
  const usable = () => {
    try {
      if (!safeStorage || !safeStorage.isEncryptionAvailable()) return false;
      // Linux with no keyring: Electron would "encrypt" with a password written in its own code.
      if (platform === 'linux' && typeof safeStorage.getSelectedStorageBackend === 'function'
        && safeStorage.getSelectedStorageBackend() === 'basic_text') return false;
      return true;
    } catch {
      return false;
    }
  };
  const sealed = (value) => typeof value === 'string' && value.startsWith(PREFIX);
  return {
    usable,
    sealed,
    /** The text encrypted, or the text itself where the system offers no key. */
    seal(text) {
      if (typeof text !== 'string' || !text || sealed(text) || !usable()) return text;
      try { return PREFIX + safeStorage.encryptString(text).toString('base64'); } catch { return text; }
    },
    /** The text back; '' when it was encrypted for another account or another computer. */
    open(value) {
      if (!sealed(value)) return value;
      try { return safeStorage.decryptString(Buffer.from(value.slice(PREFIX.length), 'base64')); } catch { return ''; }
    },
  };
}

module.exports = { secretBox, PREFIX };
