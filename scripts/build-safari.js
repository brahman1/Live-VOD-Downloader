#!/usr/bin/env node
'use strict';

// Builds AvalSafari.appex: the Safari copy of the extension (dist-extension/safari, from
// `npm run build:extension`) with its native handler (safari/), for both kinds of Mac.
// Same bundle as the Xcode template of `xcrun safari-web-extension-converter`, without an Xcode
// project to keep in step with the extension. scripts/after-pack.js puts it in
// Aval.app/Contents/PlugIns and signs it there; Safari finds it once Aval has been opened.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const EXTENSION = path.join(ROOT, 'dist-extension', 'safari');
const SOURCE = path.join(ROOT, 'safari', 'SafariWebExtensionHandler.swift');
const OUT = path.join(ROOT, 'dist-safari', 'AvalSafari.appex');
const NAME = 'AvalSafari';
const MIN_MACOS = '12.0';

function infoPlist({ bundleId, version }) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key><string>en</string>
  <key>CFBundleDisplayName</key><string>Aval</string>
  <key>CFBundleExecutable</key><string>${NAME}</string>
  <key>CFBundleIdentifier</key><string>${bundleId}</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>CFBundleName</key><string>${NAME}</string>
  <key>CFBundlePackageType</key><string>XPC!</string>
  <key>CFBundleShortVersionString</key><string>${version}</string>
  <key>CFBundleVersion</key><string>${version}</string>
  <key>CFBundleSupportedPlatforms</key><array><string>MacOSX</string></array>
  <key>LSMinimumSystemVersion</key><string>${MIN_MACOS}</string>
  <key>NSHumanReadableCopyright</key><string>Aval</string>
  <key>NSExtension</key>
  <dict>
    <key>NSExtensionPointIdentifier</key><string>com.apple.Safari.web-extension</string>
    <key>NSExtensionPrincipalClass</key><string>SafariWebExtensionHandler</string>
  </dict>
</dict>
</plist>
`;
}

function buildSafari() {
  if (process.platform !== 'darwin') throw new Error('The Safari extension is built on macOS.');
  if (!fs.existsSync(path.join(EXTENSION, 'manifest.json'))) throw new Error('Run `npm run build:extension` first.');
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  // An app extension's id starts with its app's id.
  const bundleId = `${pkg.build.appId}.safari`;

  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'aval-safari-'));
  try {
    const sdk = execFileSync('/usr/bin/xcrun', ['--sdk', 'macosx', '--show-sdk-path'], { encoding: 'utf8' }).trim();
    const slices = ['arm64', 'x86_64'].map((arch) => {
      const output = path.join(work, `${NAME}-${arch}`);
      // An app extension starts in NSExtensionMain, which loads the principal class.
      execFileSync('/usr/bin/xcrun', ['swiftc', '-O', '-sdk', sdk, '-target', `${arch}-apple-macos${MIN_MACOS}`,
        '-module-name', NAME, '-parse-as-library', '-application-extension', '-framework', 'SafariServices',
        '-Xlinker', '-e', '-Xlinker', '_NSExtensionMain', '-o', output, SOURCE], { stdio: 'inherit' });
      return output;
    });

    fs.rmSync(OUT, { recursive: true, force: true });
    const contents = path.join(OUT, 'Contents');
    fs.mkdirSync(path.join(contents, 'MacOS'), { recursive: true });
    execFileSync('/usr/bin/lipo', ['-create', ...slices, '-output', path.join(contents, 'MacOS', NAME)]);
    fs.writeFileSync(path.join(contents, 'Info.plist'), infoPlist({ bundleId, version: pkg.version }));
    fs.cpSync(EXTENSION, path.join(contents, 'Resources'), { recursive: true });
    console.log(`[safari] ${path.relative(ROOT, OUT)} (${bundleId} ${pkg.version}, arm64 + x86_64)`);
    return OUT;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

if (require.main === module) {
  try { buildSafari(); } catch (error) { console.error(`[safari] ${error.message}`); process.exit(1); }
}
module.exports = { buildSafari, infoPlist, OUT };
