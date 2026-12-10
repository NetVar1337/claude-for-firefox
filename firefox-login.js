// Login page for Firefox: asks the background (firefox-token-injector.js) to
// sign in with Claude Code's session and explains what to do if it can't.
(function () {
  'use strict';

  var CLOSE_DELAY_MS = 1500;

  var ERRORS = {
    not_signed_in: 'Claude Code isn\'t signed in. Run <code>claude</code> in a terminal and sign in with <code>/login</code>, then try again.',
    expired: 'Your Claude Code sign-in has expired. Run <code>claude</code> in a terminal so it renews your session, then try again.',
    unreadable_credentials: 'Claude Code\'s saved credentials couldn\'t be read. Sign in again with <code>claude</code> → <code>/login</code>, then try again.',
    host_unavailable: 'The Claude for Firefox sign-in helper isn\'t installed. Re-run <code>install.sh</code> (or <code>install.ps1</code>), then try again.',
  };

  var $ = function (id) { return document.getElementById(id); };
  var escape = function (s) {
    var el = document.createElement('span');
    el.textContent = String(s);
    return el.innerHTML;
  };

  function show(state, title, detail) {
    $('status').className = 'card ' + state;
    $('spinner').hidden = state !== 'pending';
    $('icon').hidden = state === 'pending';
    $('icon').innerHTML = state === 'success' ? '&#10003;' : '&#10007;';
    $('title').textContent = title;
    $('detail').innerHTML = detail;
    $('retry').hidden = state !== 'error';
  }

  function closeTab() {
    browser.tabs.getCurrent().then(function (tab) {
      if (tab) browser.tabs.remove(tab.id);
    });
  }

  function signIn() {
    show('pending', 'Signing in with Claude Code…', 'Claude for Firefox uses the account you\'re signed in to in Claude Code.');
    var port = browser.runtime.connect({ name: 'claude_firefox_sign_in' });
    port.onMessage.addListener(function (resp) {
      port.disconnect();
      if (resp && resp.success) {
        show('success', 'Signed in', 'You can return to the Claude sidebar.');
        setTimeout(closeTab, CLOSE_DELAY_MS);
      } else {
        var reason = resp && resp.error;
        show('error', 'Couldn\'t sign in', ERRORS[reason] || 'Unexpected error: ' + escape(reason || 'no response from the extension') + '.');
      }
    });
    port.onDisconnect.addListener(function (p) {
      if (p.error) show('error', 'Couldn\'t sign in', 'Could not reach the extension: ' + escape(p.error.message));
    });
    port.postMessage({ type: 'sign_in' });
  }

  $('retry').addEventListener('click', signIn);
  signIn();
})();
