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

// Reads Claude Code's generic credential from Windows Credential Manager.
const WINDOWS_CRED_READ = `
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class CredHelper {
    [DllImport("advapi32.dll", SetLastError=true, CharSet=CharSet.Unicode)]
    public static extern bool CredRead(string target, int type, int flags, out IntPtr credential);
    [DllImport("advapi32.dll")]
    public static extern void CredFree(IntPtr buffer);
    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
    public struct CREDENTIAL {
        public int Flags; public int Type;
        public string TargetName; public string Comment;
        public long LastWritten; public int CredentialBlobSize;
        public IntPtr CredentialBlob; public int Persist;
        public int AttributeCount; public IntPtr Attributes;
        public string TargetAlias; public string UserName;
    }
    public static string Read(string target) {
        IntPtr ptr;
        if (!CredRead(target, 1, 0, out ptr)) return null;
        try {
            var cred = (CREDENTIAL)Marshal.PtrToStructure(ptr, typeof(CREDENTIAL));
            if (cred.CredentialBlobSize > 0)
                return Marshal.PtrToStringUni(cred.CredentialBlob, cred.CredentialBlobSize / 2);
            return null;
        } finally { CredFree(ptr); }
    }
}
'@
[CredHelper]::Read('${SERVICE}')
`;

// Claude Code's own credential stores; we only read them, never copy them.
function readRawCredentials() {
  const run = (cmd, args) => {
    try { return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
    catch { return ''; }
  };
  let raw = '';
  if (process.platform === 'darwin') raw = run('/usr/bin/security', ['find-generic-password', '-s', SERVICE, '-w']);
  else if (process.platform === 'linux') raw = run('secret-tool', ['lookup', 'service', SERVICE]);
  else if (process.platform === 'win32') raw = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_CRED_READ]);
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
