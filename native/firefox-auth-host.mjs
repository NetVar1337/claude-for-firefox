// Native messaging host that hands the extension Claude Code's current OAuth
// tokens, so signing in happens on demand instead of via refresh-tokens.sh.
// Registered as "claude_for_firefox.auth"; only our extension ID may call it.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const log = (...args) => process.stderr.write(`[Claude Firefox Auth] ${args.join(' ')}\n`);
const send = (message) => {
  const body = Buffer.from(JSON.stringify(message), 'utf8');
  const header = Buffer.alloc(4);
  header.writeUInt32LE(body.length, 0);
  process.stdout.write(Buffer.concat([header, body]));
};

const SERVICE = 'Claude Code-credentials';
const credFile = path.join(os.homedir(), '.claude', '.credentials.json');

// Same sources, in the same order, as the installer's inject_tokens.
function readRawCredentials() {
  const run = (cmd, args) => {
    try { return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
    catch { return ''; }
  };
  let raw = '';
  if (process.platform === 'darwin') raw = run('/usr/bin/security', ['find-generic-password', '-s', SERVICE, '-w']);
  else if (process.platform === 'linux') raw = run('secret-tool', ['lookup', 'service', SERVICE]);
  if (!raw && fs.existsSync(credFile)) raw = fs.readFileSync(credFile, 'utf8');
  return raw;
}

function getTokens() {
  const raw = readRawCredentials();
  if (!raw) return { type: 'error', error: 'not_signed_in' };
  let oauth;
  try { oauth = JSON.parse(raw).claudeAiOauth || {}; }
  catch { return { type: 'error', error: 'unreadable_credentials' }; }
  if (!oauth.accessToken) return { type: 'error', error: 'not_signed_in' };
  return {
    type: 'tokens',
    accessToken: oauth.accessToken,
    refreshToken: oauth.refreshToken || '',
    expiresAt: typeof oauth.expiresAt === 'number' ? oauth.expiresAt : 0,
  };
}

let pending = Buffer.alloc(0);
process.stdin.on('data', (chunk) => {
  pending = Buffer.concat([pending, chunk]);
  while (pending.length >= 4) {
    const length = pending.readUInt32LE(0);
    if (pending.length < 4 + length) return;
    let message;
    try { message = JSON.parse(pending.subarray(4, 4 + length).toString('utf8')); }
    catch (e) { log('invalid message', e.message); }
    pending = pending.subarray(4 + length);
    if (message?.type === 'get_tokens') send(getTokens());
    else send({ type: 'error', error: `Unknown message type: ${message?.type}` });
  }
});
process.stdin.on('end', () => process.exit(0));
