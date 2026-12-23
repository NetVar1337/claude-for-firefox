#!/usr/bin/env node
// Downloads the official Claude extension from the Chrome Web Store and patches it for Firefox.
// Usage: node build-extension.mjs <output-dir> [local.crx]
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const TESTED_VERSION = '1.0.122';
const CRX_URL = 'https://clients2.google.com/service/update2/crx?response=redirect&prodversion=140.0'
  + '&acceptformat=crx3&x=id%3Dfcoeoabgfenejglbffodgkkbkcdhcgfn%26uc';
const REPO = path.dirname(fileURLToPath(import.meta.url));

// Not available in Firefox; firefox-compat.js provides replacements.
const CHROME_ONLY_PERMISSIONS = new Set(['sidePanel', 'debugger', 'tabGroups', 'offscreen', 'favicon', 'identity']);
const CLAUDE_AI = ['https://claude.ai/*', 'https://*.claude.ai/*'];
const PAGES = ['sidepanel.html', 'options.html', 'pairing.html'];

function fail(message) {
  console.error(`Error: ${message}`);
  process.exit(1);
}

async function readCrx(localFile) {
  if (localFile) return fs.readFileSync(localFile);
  const response = await fetch(CRX_URL);
  if (!response.ok) fail(`Chrome Web Store answered HTTP ${response.status}.`);
  return Buffer.from(await response.arrayBuffer());
}

/** Returns Map<path, Buffer> for a CRX3 file (a signed header followed by a ZIP archive). */
function unpackCrx(crx) {
  if (crx.length < 12 || crx.toString('latin1', 0, 4) !== 'Cr24' || crx.readUInt32LE(4) !== 3) {
    fail('The Chrome Web Store did not return a CRX3 file.');
  }
  const zip = crx.subarray(12 + crx.readUInt32LE(8));
  const end = zip.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
  if (end < 0) fail('The downloaded extension is not a valid archive.');

  const files = new Map();
  let entry = zip.readUInt32LE(end + 16);
  for (let left = zip.readUInt16LE(end + 10); left > 0; left--) {
    const method = zip.readUInt16LE(entry + 10);
    const crc = zip.readUInt32LE(entry + 16);
    const size = zip.readUInt32LE(entry + 20);
    const nameLength = zip.readUInt16LE(entry + 28);
    const local = zip.readUInt32LE(entry + 42);
    const name = zip.toString('utf8', entry + 46, entry + 46 + nameLength);
    entry += 46 + nameLength + zip.readUInt16LE(entry + 30) + zip.readUInt16LE(entry + 32);
    if (name.endsWith('/')) continue;

    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const raw = zip.subarray(start, start + size);
    const data = method === 8 ? zlib.inflateRawSync(raw) : raw;
    if (zlib.crc32 && zlib.crc32(data) !== crc) fail(`The downloaded extension is damaged (${name}).`);
    files.set(name, data);
  }
  return files;
}

function patchManifest(chrome) {
  const withoutDynamicUrl = ({ use_dynamic_url, ...resource }) => resource;
  return {
    manifest_version: 3,
    name: 'Claude for Firefox (unofficial)',
    version: chrome.version,
    description: 'Unofficial Firefox port of the Claude browser extension.',
    browser_specific_settings: {
      gecko: { id: 'claude-for-firefox@anthropic.community', strict_min_version: '128.0' },
    },
    icons: chrome.icons,
    background: { scripts: ['firefox-bg-loader.js'], type: 'module' },
    sidebar_action: {
      default_title: 'Claude',
      default_panel: 'sidepanel.html',
      default_icon: 'icon-128.png',
      open_at_install: false,
    },
    action: { ...chrome.action, default_icon: 'icon-128.png' },
    options_ui: { page: chrome.options_page, open_in_tab: true },
    permissions: chrome.permissions.filter((permission) => !CHROME_ONLY_PERMISSIONS.has(permission)),
    host_permissions: chrome.host_permissions,
    content_scripts: [
      ...chrome.content_scripts.map((script) => ({ ...script, js: ['firefox-compat-content.js', ...script.js] })),
      { js: ['firefox-claude-ai-bridge.js'], matches: CLAUDE_AI, run_at: 'document_end' },
    ],
    web_accessible_resources: chrome.web_accessible_resources.map(withoutDynamicUrl),
    commands: {
      ...Object.fromEntries(Object.entries(chrome.commands).filter(([name]) => name !== 'toggle-side-panel')),
      _execute_sidebar_action: chrome.commands['toggle-side-panel'],
    },
    content_security_policy: chrome.content_security_policy,
  };
}

function patchPage(name, html) {
  const patched = html.replace(/<script type="module"/, '<script src="/firefox-compat.js"></script>\n    $&');
  if (patched === html) fail(`${name} has changed in the official extension and cannot be patched.`);
  return patched;
}

function patchExtension(files) {
  for (const name of ['manifest.json', 'service-worker-loader.js', 'icon-128.png', ...PAGES]) {
    if (!files.has(name)) fail(`${name} is missing from the official extension. This port needs an update.`);
  }
  const manifest = JSON.parse(files.get('manifest.json'));
  for (const key of ['version', 'permissions', 'content_scripts', 'web_accessible_resources', 'options_page']) {
    if (!manifest[key]) fail(`The official manifest has no "${key}". This port needs an update.`);
  }
  if (!manifest.commands?.['toggle-side-panel']) {
    fail('The official manifest has no side panel command. This port needs an update.');
  }

  for (const name of files.keys()) if (name.startsWith('_metadata/')) files.delete(name);
  files.set('manifest.json', JSON.stringify(patchManifest(manifest), null, 2));
  for (const name of PAGES) files.set(name, patchPage(name, files.get(name).toString('utf8')));
  for (const name of fs.readdirSync(REPO).filter((file) => /^firefox-.*\.js$/.test(file))) {
    files.set(name, fs.readFileSync(path.join(REPO, name)));
  }
  return manifest.version;
}

const [outputArgument, localCrx] = process.argv.slice(2);
if (!outputArgument) fail('Usage: node build-extension.mjs <output-dir> [local.crx]');
const output = path.resolve(outputArgument);
if (fs.existsSync(output) && fs.readdirSync(output).length && !fs.existsSync(path.join(output, 'manifest.json'))) {
  fail(`${output} is not empty and does not contain an extension.`);
}

const files = unpackCrx(await readCrx(localCrx));
const version = patchExtension(files);

fs.rmSync(output, { recursive: true, force: true });
for (const [name, data] of files) {
  const target = path.join(output, name);
  if (!target.startsWith(output + path.sep)) fail(`Unsafe path in the downloaded extension: ${name}`);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, data);
}

console.log(`Claude extension ${version} downloaded and patched for Firefox.`);
if (version !== TESTED_VERSION) {
  console.warn(`Warning: this port was last tested with version ${TESTED_VERSION}. Some features may not work.`);
}
