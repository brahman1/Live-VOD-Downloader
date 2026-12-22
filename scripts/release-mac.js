#!/usr/bin/env node
'use strict';

// Builds the macOS disk images for a release: signed with the Developer ID, notarized by Apple
// (the app and the disk image, both stapled), checked the way a user's Mac will check them,
// then a <image>.sha256 next to each, for the built-in updater.
//
//   node scripts/release-mac.js                 both architectures
//   node scripts/release-mac.js arm64           one
//   node scripts/release-mac.js --no-notarize   signed only, for a local test (Gatekeeper refuses it)
//
// Needs, once per Mac: the "Developer ID Application" certificate in the login keychain, and the
// notary credentials saved by `xcrun notarytool store-credentials aval-notary` (asks for the
// Apple ID and an app-specific password itself; nothing is written in the project).
// Settings: AVAL_SIGN_IDENTITY (default below), AVAL_NOTARY_PROFILE (default aval-notary).

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync, spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'release');
const TEAM_ID = '85S9R3PNJT';
const IDENTITY = process.env.AVAL_SIGN_IDENTITY || `Brahim arab (${TEAM_ID})`;
const PROFILE = process.env.AVAL_NOTARY_PROFILE || 'aval-notary';
const ARCHS = ['arm64', 'x64'];

const args = process.argv.slice(2);
const notarize = !args.includes('--no-notarize');
const archs = args.filter(arg => ARCHS.includes(arg));

const say = (line) => console.log(`[release-mac] ${line}`);
const fail = (line) => { console.error(`[release-mac] ${line}`); process.exit(1); };
/** Runs a tool and returns what it printed (both streams: codesign and spctl answer on stderr). */
const out = (command, list, options = {}) => {
  const result = spawnSync(command, list, { encoding: 'utf8', ...options });
  const text = `${result.stdout || ''}${result.stderr || ''}`;
  if (result.status !== 0 && !options.allowFail) throw new Error(`${path.basename(command)} ${list[0]} failed${result.error ? ` (${result.error.code})` : ''}:\n${text.trim()}`);
  return { ok: result.status === 0, text };
};

function checkPrerequisites() {
  if (process.platform !== 'darwin') fail('macOS only.');
  const identities = out('/usr/bin/security', ['find-identity', '-v', '-p', 'codesigning']).text;
  const line = identities.split('\n').find(entry => entry.includes(`Developer ID Application: ${IDENTITY}`));
  if (!line) fail(`No "Developer ID Application: ${IDENTITY}" certificate in the keychain.`);
  // The certificate's end date: a release signed after it is refused by Gatekeeper.
  const pem = out('/usr/bin/security', ['find-certificate', '-c', `Developer ID Application: ${IDENTITY}`, '-p']).text;
  const end = out('/usr/bin/openssl', ['x509', '-noout', '-enddate'], { input: pem }).text.replace('notAfter=', '').trim();
  const days = Math.floor((new Date(end) - Date.now()) / 86400000);
  say(`Signing as Developer ID Application: ${IDENTITY} (valid until ${end}, ${days} days)`);
  if (days < 60) say(`WARNING: the certificate expires in ${days} days: renew it at developer.apple.com before then.`);
  if (notarize && !out('/usr/bin/xcrun', ['notarytool', 'history', '--keychain-profile', PROFILE], { allowFail: true }).ok) {
    fail(`No notary credentials "${PROFILE}" in the keychain. Run once, in Terminal:\n`
      + `  xcrun notarytool store-credentials ${PROFILE} --apple-id <Apple ID> --team-id ${TEAM_ID}\n`
      + 'It asks for an app-specific password (appleid.apple.com > Sign-In and Security). '
      + 'Or build a local test with --no-notarize.');
  }
}

function build(arch) {
  say(`Building ${arch}…`);
  const env = { ...process.env, CSC_NAME: IDENTITY, CSC_IDENTITY_AUTO_DISCOVERY: 'true' };
  delete env.APPLE_ID; delete env.APPLE_API_KEY; // one way to notarize: the keychain profile
  if (notarize) env.APPLE_KEYCHAIN_PROFILE = PROFILE; else delete env.APPLE_KEYCHAIN_PROFILE;
  const result = spawnSync('npm', ['run', `build:mac-${arch}`], { cwd: ROOT, env, stdio: 'inherit' });
  if (result.status !== 0) fail(`The ${arch} build failed.`);
}

/** Notarizes and staples the disk image itself (the app inside already is). */
function notarizeImage(dmg) {
  say(`Notarizing ${path.basename(dmg)} (a few minutes)…`);
  const submit = out('/usr/bin/xcrun', ['notarytool', 'submit', dmg, '--keychain-profile', PROFILE, '--wait'], { allowFail: true }).text;
  if (!/status:\s*Accepted/.test(submit)) {
    const id = (/id:\s*([0-9a-f-]{36})/.exec(submit) || [])[1];
    fail(`Apple did not accept ${path.basename(dmg)}.${id ? ` Details: xcrun notarytool log ${id} --keychain-profile ${PROFILE}` : `\n${submit}`}`);
  }
  out('/usr/bin/xcrun', ['stapler', 'staple', dmg]);
}

/** No program of the release may accept foreign code (see build/entitlements.mac.plist). */
function checkRights(target) {
  const rights = out('/usr/bin/codesign', ['-d', '--entitlements', '-', '--xml', target]).text;
  const found = ['disable-library-validation', 'allow-dyld-environment-variables'].filter(right => rights.includes(right));
  if (found.length) fail(`${path.basename(target)}: unwanted entitlement ${found.join(', ')}.`);
}

/** What a Mac checks, and what Aval needs from its own tools under the hardened runtime. */
function verify(arch, app, dmg) {
  out('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]);
  const details = out('/usr/bin/codesign', ['-dv', '--verbose=2', app]).text;
  if (!details.includes(`TeamIdentifier=${TEAM_ID}`)) fail(`${app}: not signed by team ${TEAM_ID}.`);
  if (!/flags=0x[0-9a-f]+\(runtime\)/.test(details)) fail(`${app}: hardened runtime missing.`);
  const helpers = path.join(app, 'Contents', 'Frameworks');
  for (const target of [app, ...fs.readdirSync(helpers).filter(name => name.endsWith('.app')).map(name => path.join(helpers, name))]) checkRights(target);
  const bin = path.join(app, 'Contents', 'Resources', 'bin');
  const ffmpeg = path.join(app, 'Contents', 'Resources', 'app.asar.unpacked', 'node_modules', 'ffmpeg-static', 'ffmpeg');
  const ffprobe = path.join(app, 'Contents', 'Resources', 'app.asar.unpacked', 'node_modules', 'ffprobe-static', 'bin', 'darwin', arch, 'ffprobe');
  const tools = [[path.join(bin, 'yt-dlp_macos_dir', 'yt-dlp_macos'), '--version'], [path.join(bin, 'aria2c'), '--version'], [ffmpeg, '-version'], [ffprobe, '-version']];
  for (const [tool, flag] of tools) {
    out('/usr/bin/codesign', ['--verify', '--strict', tool]);
    checkRights(tool);
    const run = arch === 'x64' && process.arch === 'arm64' ? ['/usr/bin/arch', ['-x86_64', tool, flag]] : [tool, [flag]];
    const first = out(run[0], run[1], { timeout: 60000 }).text.split('\n')[0];
    say(`  ${path.basename(tool)}: ${first.slice(0, 70)}`);
  }
  // Safari's extension: there, from the same team, in its sandbox with the shared App Group.
  const appex = path.join(app, 'Contents', 'PlugIns', 'AvalSafari.appex');
  out('/usr/bin/codesign', ['--verify', '--strict', appex]);
  if (!out('/usr/bin/codesign', ['-dv', appex]).text.includes(`TeamIdentifier=${TEAM_ID}`)) fail('AvalSafari.appex: not signed by the team.');
  const rights = out('/usr/bin/codesign', ['-d', '--entitlements', '-', '--xml', appex]).text;
  if (!rights.includes('com.apple.security.app-sandbox') || !rights.includes(`${TEAM_ID}.com.aval.shared`)) fail('AvalSafari.appex: sandbox or App Group missing.');
  say('  Safari extension: signed, sandboxed, App Group shared with Aval.');
  if (notarize) {
    out('/usr/sbin/spctl', ['--assess', '--type', 'execute', app]);
    out('/usr/sbin/spctl', ['--assess', '--type', 'open', '--context', 'context:primary-signature', dmg]);
    out('/usr/bin/xcrun', ['stapler', 'validate', dmg]);
    say('  Gatekeeper accepts the app and the disk image (notarized, stapled).');
  } else {
    say('  Not notarized: Gatekeeper will refuse it on another Mac (local test only).');
  }
}

function writeChecksum(dmg) {
  const hash = crypto.createHash('sha256').update(fs.readFileSync(dmg)).digest('hex');
  fs.writeFileSync(`${dmg}.sha256`, `${hash}  ${path.basename(dmg)}\n`);
  return hash;
}

function main() {
  checkPrerequisites();
  const done = [];
  for (const arch of archs.length ? archs : ARCHS) {
    build(arch);
    const dmg = path.join(OUT, `Aval_macOS_${arch}.dmg`);
    const app = path.join(OUT, arch === 'x64' ? 'mac' : `mac-${arch}`, 'Aval.app');
    if (!fs.existsSync(dmg) || !fs.existsSync(app)) fail(`Missing ${dmg} or ${app}.`);
    if (notarize) notarizeImage(dmg);
    verify(arch, app, dmg);
    done.push([dmg, writeChecksum(dmg)]);
  }
  say('Ready to publish (with the Windows files of the same version):');
  for (const [dmg, hash] of done) say(`  ${path.relative(ROOT, dmg)}  +  .sha256  (${hash.slice(0, 16)}…)`);
}

try { main(); } catch (error) { fail(error.message); }
