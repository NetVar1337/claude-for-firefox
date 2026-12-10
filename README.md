<p align="center">
  <img src="icon-128.png" width="80" height="80" alt="Claude for Firefox">
</p>

<h1 align="center">Claude for Firefox</h1>

<p align="center">
  <strong>A helping hand across all your tabs — now in Firefox.</strong>
</p>

<p align="center">
  Community port of Anthropic's <a href="https://claude.com/claude-for-chrome">Claude browser extension</a> for Firefox.<br>
  Full feature parity with Claude for Chrome — sidebar chat, browser automation, Claude Code integration.
</p>

<p align="center">
  <a href="#installation"><img src="https://img.shields.io/badge/Firefox-128%2B-FF7139?style=flat&logo=firefox-browser&logoColor=white" alt="Firefox 128+"></a>
  <a href="https://github.com/VoidChecksum/claude-for-firefox/blob/main/manifest.json"><img src="https://img.shields.io/badge/Manifest-V3-blue?style=flat" alt="Manifest V3"></a>
  <a href="#claude-code-integration"><img src="https://img.shields.io/badge/Claude_Code-integrated-cc8833?style=flat" alt="Claude Code"></a>
  <a href="#installation"><img src="https://img.shields.io/badge/platform-macOS%20%7C%20Linux%20%7C%20Windows-999?style=flat" alt="Cross-platform"></a>
</p>

---

## What it does

Claude for Firefox lets Claude work directly in your browser. Open the sidebar, describe what you need, and Claude navigates websites, clicks buttons, fills forms, and runs multi-step workflows — all through natural conversation.

| Capability | Description |
|---|---|
| **Sidebar chat** | Talk to Claude while browsing any website |
| **Browser automation** | Navigate, click, type, and fill forms |
| **Claude Code integration** | Build in terminal, test in browser — seamless loop |
| **Claude Desktop / Cowork** | Start a task in Desktop, let it handle work in the browser |
| **Scheduled tasks** | Set recurring browser workflows that run automatically |
| **Multi-tab workflows** | Claude works across multiple tabs simultaneously |
| **Page reading** | Accessibility tree extraction for understanding page content |
| **Visual indicators** | Glowing border, phantom cursor, and stop button during agent actions |

---

## Installation

### Prerequisites

- **Firefox 128** or later, or a Gecko fork such as [Zen](https://zen-browser.app) or its Twilight preview builds (the installer looks for Firefox first, then Zen, then Twilight; set `FIREFOX_BIN` to pick a specific browser)
- **Claude Code** installed and signed in — `claude --version` to verify
- **Node.js 18+** — runs the sign-in helper and provides `npx` for the [web-ext](https://github.com/nichochar/web-ext) launcher

### macOS / Linux

```bash
git clone https://github.com/VoidChecksum/claude-for-firefox.git
cd claude-for-firefox
./install.sh
```

### Windows

```powershell
git clone https://github.com/VoidChecksum/claude-for-firefox.git
cd claude-for-firefox
powershell -ExecutionPolicy Bypass -File install.ps1
```

The installer handles everything:

1. Copies extension files to `~/.claude/firefox/extension/`
2. Registers native messaging hosts for Claude Code and Claude Desktop
3. Installs the sign-in helper, so the extension signs in with your Claude Code account
4. Builds `~/.claude/firefox/claude-for-firefox.xpi` for [permanent install](#permanent-install-zen-twilight-developer-edition-nightly)
5. Creates a launcher script (and a macOS app / Linux .desktop entry)

### After installing

1. **Load the extension in your browser.**
   - Zen, Twilight, Developer Edition, Nightly: [install the `.xpi` permanently](#permanent-install-zen-twilight-developer-edition-nightly).
   - Firefox release (or to skip changing `about:config`): load it temporarily from `about:debugging` ([Launch](#launch)). Repeat after each browser restart.
2. **Open the sidebar** with **Cmd+E** / **Ctrl+E**. It signs in with your Claude Code account within a second or two. If it shows **Log in**, click it: a sign-in page opens, says "Signed in", and closes itself.
3. **Check Claude Code can see it.** In Claude Code, ask for something in the browser, such as "open example.com and read the page title". See [Using it from Claude Code](#using-it-from-claude-code).

If sign-in fails, the sign-in page says why; see [Signing in](#signing-in), or check `~/.claude/firefox/auth-host.log`.

---

## Usage

### Launch

```bash
# macOS / Linux
~/.claude/firefox/launch.sh

# Windows
%USERPROFILE%\.claude\firefox\launch.bat

# Or use the macOS app
open ~/Applications/Claude\ Firefox.app
```

Alternatively, load manually: navigate to `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on**, and select `manifest.json` from `~/.claude/firefox/extension/`.

> **The launcher opens a separate browser window.** `launch.sh` uses `web-ext run`, which starts a new instance of your browser (Firefox, Zen, or Twilight) with a fresh, temporary profile: no tabs, logins, or bookmarks, and it is discarded when you press Ctrl-C. To use Claude in your everyday profile instead, stop the launcher and load the extension manually (above) in your normal browser window. Temporary add-ons are removed when the browser restarts, so repeat this after each restart.

### Permanent install (Zen, Twilight, Developer Edition, Nightly)

Browsers that allow unsigned add-ons can install the extension permanently, so it survives restarts and runs in your everyday profile. Firefox release and ESR always require signed add-ons, so this does not work there.

1. Open `about:config` and set `xpinstall.signatures.required` to `false`.
2. Open `about:addons`, click the gear icon, and choose **Install Add-on From File…**
3. Select `~/.claude/firefox/claude-for-firefox.xpi` (built by the installer).

The `.xpi` contains no tokens; the extension signs in through the [sign-in helper](#signing-in), so there's nothing to rebuild when tokens expire.

### Using it from Claude Code

Once the extension is loaded and the browser is running, ask Claude Code to do things in the browser, in any session:

- "Open localhost:3000 and check the console for errors"
- "Fill out the signup form on my dev site with test data"
- "Summarise the open issues on this repo's GitHub page"

Claude works in its own group of tabs and leaves your other tabs alone. If Claude for Chrome is also connected, Claude asks which browser to use.

### Keyboard shortcut

**Cmd+E** (macOS) or **Ctrl+E** (Linux / Windows) toggles the Claude sidebar.

Or open it via the menu: **View > Sidebar > Claude**.

---

## Claude Code Integration

Claude Code discovers the extension automatically through native messaging — no extra configuration needed.

The installer registers three native messaging hosts:

| Host | Purpose |
|---|---|
| `com.anthropic.claude_code_browser_extension` | Claude Code build-test-fix loop |
| `com.anthropic.claude_browser_extension` | Claude Desktop / Cowork browser control |
| `claude_for_firefox.auth` | Sign-in helper: hands the extension Claude Code's current tokens ([Signing in](#signing-in)) |

The first two point to the same wrapper script that runs `claude --chrome-native-host`. The flag name says "chrome" but the protocol is browser-agnostic — it works identically for Firefox.

### How discovery works

```
Firefox extension                              Claude Code
      |                                             |
      |-- connectNative("com.anthropic              |
      |     .claude_code_browser_extension") ------->|
      |                                             |
      |<-- ping/pong --------------------------------|
      |                                             |
      |<-- tool_request (navigate, click, ...) ------|
      |                                             |
      |-- tool_response ---------------------------->|
```

The native host creates a Unix socket at `/tmp/claude-mcp-browser-bridge-{user}/` for MCP communication. Claude Code connects to this socket to execute browser tools — navigation, screenshots, form filling, console log reading, and more.

---

## How it works

Firefox does not support all Chrome extension APIs. This port includes a compatibility layer that bridges the gaps transparently:

| Chrome API | Firefox replacement | Implementation |
|---|---|---|
| `chrome.sidePanel` | `browser.sidebarAction` | `firefox-compat.js` |
| `chrome.tabGroups` | Storage-backed virtual groups | `firefox-compat.js` |
| `chrome.offscreen` | Background page (no-op shim) | `firefox-offscreen-shim.js` |
| `chrome.debugger` | `scripting.executeScript` fallback | `firefox-compat.js` |
| `chrome.identity` | Sign-in via Claude Code's session | `firefox-token-injector.js`, `firefox-login.html` |
| `externally_connectable` | Content script message relay | `firefox-claude-ai-bridge.js` |
| Service Worker | Background event page (module) | `firefox-bg-loader.js` |

### OAuth

Anthropic's OAuth server only accepts `chrome-extension://` redirect URIs, which Firefox cannot produce. Instead of the browser OAuth flow, the extension signs in with Claude Code's existing session (stored in the OS keychain) through a small native messaging host, `claude_for_firefox.auth` (`native/firefox-auth-host.mjs`). Only this extension's ID is allowed to call it. The extension asks it for tokens on startup, every few minutes when they are close to expiring, and when you click **Log in**.

---

## Signing in

The extension signs in with your Claude Code account automatically. If it isn't signed in, click **Log in** in the sidebar: a sign-in page opens, fetches your current Claude Code session, and closes itself.

If the sign-in page reports a problem:

| Message | Fix |
|---|---|
| Claude Code isn't signed in | Run `claude` in a terminal, sign in with `/login`, then click **Try again**. |
| Your Claude Code sign-in has expired | Run `claude` so it renews its session, then click **Try again**. |
| The sign-in helper isn't installed | Re-run the installer (it needs Node.js). |

### Where your tokens live

Tokens stay in Claude Code's own credential store; this project doesn't keep its own copy on disk:

| OS | Store |
|---|---|
| macOS | Keychain (`Claude Code-credentials`) |
| Linux | Secret Service via `secret-tool`, or `~/.claude/.credentials.json` if Claude Code uses that |
| Windows | Credential Manager (`Claude Code-credentials`), or `%USERPROFILE%\.claude\.credentials.json` |

The helper reads them each time the extension asks, and only this extension's ID can call it. While you're signed in, the extension also holds the current access token in its own storage inside your browser profile, as any signed-in extension does.

Earlier versions wrote a plaintext `firefox-injected-tokens.json` into the extension and the `.xpi`. Re-running the installer deletes that file and the old `refresh-tokens` script. If you installed an older `.xpi` permanently, install the new one from `about:addons` so the old copy in your profile is replaced.

---

## Known limitations

- **Tab groups are virtual.** Firefox has no tab group API. Groups are tracked internally for the extension's logic but do not appear as visual groupings in the tab bar.
- **Debugger API is limited.** Actions that rely on Chrome DevTools Protocol use `scripting.executeScript` as a fallback, which covers most use cases but may behave differently for advanced DOM inspection.
- **Temporary extension on Firefox release.** Firefox release builds require signed extensions, so the extension loads as a temporary add-on and needs to be reloaded on restart. Zen, Twilight, Developer Edition, and Nightly can [install it permanently](#permanent-install-zen-twilight-developer-edition-nightly).
- **OAuth is indirect.** Tokens come from Claude Code's session rather than a direct browser OAuth flow. You must have Claude Code installed and signed in.

---

## Troubleshooting

| Problem | Solution |
|---|---|
| Sidebar doesn't appear | Check Firefox 128+. Open `about:debugging` for load errors. Verify `manifest.json` exists. |
| "Native messaging host not found" | Re-run the installer. Check the NMH directory for your OS (see table below). |
| Authentication errors | Click **Log in** in the sidebar. Make sure Claude Code is signed in (`claude` in terminal). See [Signing in](#signing-in). |
| Agent actions fail | Some sites block content script injection. Check browser console (Ctrl+Shift+J). |
| `web-ext` errors | Ensure Node.js 18+ is installed. Run `npx web-ext lint` to check for manifest issues. |
| Sign-in page keeps failing | Check `~/.claude/firefox/auth-host.log`, and the extension console (`about:debugging` → **Inspect**, filter `[Claude Firefox Token]`). |
| "The connected browser is more recent … than your Zen" in `about:debugging` | Harmless on Zen and Twilight: they report their own version (e.g. 1.26t) next to the Firefox engine version (e.g. 161.0). If the build IDs match, it's the same browser. |

**Native messaging host directories:**

| OS | Path |
|---|---|
| macOS | `~/Library/Application Support/Mozilla/NativeMessagingHosts/` |
| Linux | `~/.mozilla/native-messaging-hosts/` |
| Windows | Registry: `HKCU\Software\Mozilla\NativeMessagingHosts\{name}` |

---

## Project structure

```
claude-for-firefox/
  manifest.json                  Firefox MV3 manifest
  install.sh                     macOS/Linux installer
  install.ps1                    Windows installer
  firefox-bg-loader.js           Background script entry point
  firefox-compat.js              Chrome -> Firefox API shim layer
  firefox-compat-content.js      Content script shim (minimal)
  firefox-token-injector.js      Token lifecycle manager and sign-in
  firefox-login.html / .js       Sign-in page opened by the sidebar's Log in button
  firefox-oauth-interceptor.js   chrome-extension:// URL interceptor
  firefox-action-handler.js      Toolbar button -> sidebar toggle
  firefox-offscreen-shim.js      Audio playback shim
  firefox-claude-ai-bridge.js    claude.ai message relay
  oauth_callback.html            OAuth callback page
  sidepanel.html                 Sidebar UI
  options.html                   Extension options
  pairing.html                   Claude Desktop pairing
  native/firefox-auth-host.mjs   Sign-in helper (native messaging host)
  native/firefox-host.mjs        Bundled native host (Windows)
  native/firefox-mcp.mjs         MCP server registered as `firefox` (Windows)
  assets/                        JS, CSS, fonts (from Chrome v1.0.70)
  i18n/                          11 languages
  sounds/                        Notification audio
```

---

## Contributing

Contributions welcome. Open an issue before large changes to discuss the approach.

When submitting a pull request:

1. Run `npx web-ext lint` — no errors.
2. Test on at least one platform (macOS, Linux, or Windows).
3. Do not commit credentials, tokens, or personal paths.
4. Never commit `firefox-injected-tokens.json` (from older installs); it's gitignored.

---

## License

Extension assets are from Anthropic's [Claude browser extension](https://claude.com/claude-for-chrome) (v1.0.70). The Firefox compatibility layer, installers, and native messaging host setup are community-contributed under the MIT license.

This is an unofficial community project and is not affiliated with or endorsed by Anthropic.

---

## Running alongside Claude for Chrome

Claude Code's built-in `claude --chrome-native-host` listens on one fixed pipe per user, so a second browser cannot share it, and the claude.ai bridge rejects the `moz-extension://` origin. On Windows, the installer therefore bundles its own native host (`native/firefox-host.mjs`, own pipe `claude-firefox-bridge-<user>`) and an MCP server (`native/firefox-mcp.mjs`) that it registers with Claude Code as `firefox`.

On macOS and Linux the extension uses Claude Code's built-in host, so Firefox shows up in the same `claude-in-chrome` tools as Chrome. On Windows, Chrome keeps using the `claude-in-chrome` tools; Firefox is driven with `mcp__firefox__*` tools (`tabs_context_mcp`, `navigate`, `computer`, `read_page`, `find`, `get_page_text`, `javascript_tool`, ...) which take the same arguments. Both can be used in the same session.

The Firefox host logs to `~/.claude/firefox/host.log`.
