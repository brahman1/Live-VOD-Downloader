'use strict';

// Everything written to the log goes through here: the log is shown in the app,
// copied into bug reports, and must never carry a secret.

const SECRET_PARAMS = 'access_token|auth|auth_token|authorization|cookie|key|license|license_key|oauth|password|pwd|secret|session|sessionid|sig|signature|token';

const RULES = [
  // user:password in a proxy or site address.
  [/([a-z][a-z0-9+.-]*:\/\/)[^\s/@'"]+@/gi, '$1[redacted]@'],
  // Cookie and authorization headers, up to the end of the line or quote.
  [/\b(cookie|set-cookie|authorization|proxy-authorization)\s*:\s*(?!\[redacted\])[^\r\n'"]+/gi, '$1: [redacted]'],
  // Signed or authenticated addresses.
  [new RegExp(`([?&;](?:${SECRET_PARAMS})=)[^&\\s'"]+`, 'gi'), '$1[redacted]'],
  // Any parameter whose name ends like a secret (X-Amz-Signature, api_key, X-Amz-Security-Token),
  // and CDN tokens (Akamai hdnts/hdnea, CloudFront Policy/Key-Pair-Id, X-Amz-Credential).
  [/([?&;](?:[a-z0-9_.-]*(?:token|key|secret|signature|sig|password|credential|session)|hdnts|hdnea|policy|key-pair-id|__token__)=)(?!\[redacted\])[^&\s'"]+/gi, '$1[redacted]'],
  [/\b(oauth:|bearer\s+)[a-z0-9._~+/-]{8,}=*/gi, '$1[redacted]'],
  // License keys (groups of capitals and digits joined by dashes).
  [/\b[A-Z0-9]{4,}(?:-[A-Z0-9]{4,}){3,}\b/g, '[redacted]'],
];

function redact(text) {
  return RULES.reduce((out, [pattern, replacement]) => out.replace(pattern, replacement), String(text));
}

module.exports = { redact };
