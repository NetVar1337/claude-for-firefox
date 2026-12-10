/**
 * Firefox Token Lifecycle Manager
 *
 * Solves the OAuth incompatibility where Anthropic's server only accepts
 * chrome-extension:// redirect URIs. Signs in with Claude Code's existing
 * session instead, fetched on demand from the "claude_for_firefox.auth"
 * native host (native/firefox-auth-host.mjs).
 *
 * Token storage keys in chrome.storage.local:
 *   accessToken, refreshToken, tokenExpiry
 *
 * Token sources, in order:
 *   1. claude_for_firefox.auth native host (always current)
 *   2. firefox-injected-tokens.json bundled by the installer (older installs)
 *
 * The sidebar's "Log in" button opens claude.ai's OAuth page, which can't
 * redirect back to Firefox; that tab is sent to firefox-login.html instead.
 */
(function () {
  'use strict';

  // Guard: only activate in Firefox
  if (typeof browser === 'undefined') return;

  const LOG_PREFIX = '[Claude Firefox Token]';
  const AUTH_HOST = 'claude_for_firefox.auth';
  const TOKEN_FILE = chrome.runtime.getURL('firefox-injected-tokens.json');
  const LOGIN_PAGE = chrome.runtime.getURL('firefox-login.html');
  const AUTHORIZE_URL = 'https://claude.ai/oauth/authorize';
  const REFRESH_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes
  const EXPIRY_BUFFER_MS = 10 * 60 * 1000;   // 10 minutes
  const INITIAL_DELAY_MS = 500;

  function log(...args) {
    console.log(LOG_PREFIX, ...args);
  }

  function warn(...args) {
    console.warn(LOG_PREFIX, ...args);
  }

  function error(...args) {
    console.error(LOG_PREFIX, ...args);
  }

  function normalize(data) {
    return {
      accessToken: data.accessToken,
      refreshToken: data.refreshToken || '',
      tokenExpiry: typeof data.expiresAt === 'number'
        ? data.expiresAt
        : (typeof data.tokenExpiry === 'number' ? data.tokenExpiry : 0),
    };
  }

  /**
   * Ask the native host for Claude Code's current tokens.
   * Returns { tokens } or { error } where error is a short reason code.
   */
  async function readHostTokens() {
    try {
      const resp = await browser.runtime.sendNativeMessage(AUTH_HOST, { type: 'get_tokens' });
      if (resp && resp.type === 'tokens' && resp.accessToken) return { tokens: normalize(resp) };
      return { error: (resp && resp.error) || 'not_signed_in' };
    } catch (e) {
      warn('Auth host unavailable:', e.message);
      return { error: 'host_unavailable' };
    }
  }

  /**
   * Read tokens from the bundled JSON file written by the installer.
   * Returns { accessToken, refreshToken, tokenExpiry } or null.
   */
  async function readTokenFile() {
    try {
      const resp = await fetch(TOKEN_FILE);
      if (!resp.ok) return null;
      const data = await resp.json();
      if (!data.accessToken) {
        warn('Token file present but missing accessToken');
        return null;
      }
      return normalize(data);
    } catch (e) {
      return null;
    }
  }

  /**
   * Returns true if the token is missing or expires within the buffer window.
   */
  function isExpiredOrMissing(stored) {
    if (!stored || !stored.accessToken) return true;
    if (!stored.tokenExpiry) return false; // no expiry info, assume valid
    return Date.now() >= stored.tokenExpiry - EXPIRY_BUFFER_MS;
  }

  /**
   * Find usable tokens: native host first, then the bundled file.
   * Returns { tokens } or { error }; expired tokens count as an error.
   */
  async function loadTokens() {
    const host = await readHostTokens();
    if (host.tokens) {
      return isExpiredOrMissing(host.tokens) ? { error: 'expired' } : host;
    }
    const fileTokens = await readTokenFile();
    if (fileTokens && !isExpiredOrMissing(fileTokens)) return { tokens: fileTokens };
    return { error: host.error };
  }

  /**
   * Retrieve current tokens from extension storage.
   */
  function getStoredTokens() {
    return new Promise((resolve) => {
      chrome.storage.local.get(
        ['accessToken', 'refreshToken', 'tokenExpiry'],
        (result) => resolve(result || {})
      );
    });
  }

  /**
   * Persist tokens into extension storage.
   */
  function storeTokens(tokens) {
    return new Promise((resolve) => {
      chrome.storage.local.set(
        {
          accessToken: tokens.accessToken,
          refreshToken: tokens.refreshToken,
          tokenExpiry: tokens.tokenExpiry,
        },
        () => {
          log('Tokens written to storage');
          resolve();
        }
      );
    });
  }

  /**
   * Load fresh tokens and store them. Returns { success } or { success: false, error }.
   */
  async function signIn() {
    const result = await loadTokens();
    if (!result.tokens) return { success: false, error: result.error };
    await storeTokens(result.tokens);
    return { success: true };
  }

  /**
   * Sign in silently if storage is empty or stale.
   */
  async function ensureTokens() {
    const stored = await getStoredTokens();
    if (!isExpiredOrMissing(stored)) return;

    log(stored.accessToken ? 'Token expiring soon, refreshing from Claude Code' : 'No valid token in storage, signing in from Claude Code');

    const result = await signIn();
    if (result.success) log('Tokens loaded from Claude Code');
    else warn('Cannot sign in silently:', result.error);
  }

  // --- Patch chrome.identity.launchWebAuthFlow ---

  if (chrome.identity && typeof chrome.identity.launchWebAuthFlow === 'function') {
    const _originalLaunchWebAuthFlow = chrome.identity.launchWebAuthFlow.bind(chrome.identity);

    chrome.identity.launchWebAuthFlow = function (details, callback) {
      // Support both callback and promise styles
      const isPromise = typeof callback !== 'function';

      const handleResult = async (err) => {
        // Real flow failed -- fall back to Claude Code's session
        warn('launchWebAuthFlow failed, falling back to Claude Code tokens:', err && err.message);

        const result = await signIn();

        if (result.success) {
          log('Tokens refreshed from Claude Code after auth flow failure');
          // Callers re-check storage; we can't synthesize a redirect URL.
          if (!isPromise) callback(undefined);
          return undefined;
        }

        if (details && details.interactive) {
          const msg = 'Firefox OAuth redirect not supported by Anthropic. Sign in to Claude Code, then try again.';
          if (!isPromise) {
            chrome.runtime.lastError = { message: msg };
            callback(undefined);
          } else {
            throw new Error(msg);
          }
          return undefined;
        }

        // Non-interactive: silent fail
        if (!isPromise) callback(undefined);
        return undefined;
      };

      // Try the real flow first
      try {
        if (isPromise) {
          return _originalLaunchWebAuthFlow(details)
            .then((redirectUrl) => redirectUrl)
            .catch((err) => handleResult(err));
        }

        _originalLaunchWebAuthFlow(details, (redirectUrl) => {
          if (chrome.runtime.lastError || !redirectUrl) {
            handleResult(chrome.runtime.lastError || new Error('No redirect URL'));
          } else {
            callback(redirectUrl);
          }
        });
      } catch (e) {
        return handleResult(e);
      }
    };

    log('Patched chrome.identity.launchWebAuthFlow');
  }

  // --- Send the sidebar's "Log in" tab to our login page ---

  if (chrome.webNavigation && chrome.webNavigation.onBeforeNavigate) {
    chrome.webNavigation.onBeforeNavigate.addListener((details) => {
      if (details.frameId !== 0 || !details.url.startsWith(AUTHORIZE_URL)) return;
      const redirect = new URL(details.url).searchParams.get('redirect_uri') || '';
      if (!redirect.startsWith('chrome-extension://')) return;
      chrome.tabs.update(details.tabId, { url: LOGIN_PAGE }).catch((e) => warn('Login redirect failed:', e.message));
    });
  }

  // --- Login page asks us to sign in ---

  // A named port keeps the bundled onMessage handlers from answering first.
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== 'claude_firefox_sign_in') return;
    port.onMessage.addListener(() => {
      signIn().then(
        (result) => port.postMessage(result),
        (e) => port.postMessage({ success: false, error: e.message })
      );
    });
  });

  // --- Initial sign-in (delayed) ---

  setTimeout(() => {
    ensureTokens().catch((e) => error('Initial sign-in failed:', e.message));
  }, INITIAL_DELAY_MS);

  // --- Periodic refresh ---

  setInterval(() => {
    ensureTokens().catch((e) => error('Periodic token check failed:', e.message));
  }, REFRESH_INTERVAL_MS);

  log('Token lifecycle manager initialized');
})();
