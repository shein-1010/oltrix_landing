/* ============================================================================
   Oltrix Education LMS - authentication pages
   Handles: /login/  /register/  /forgot-password/  /reset-password/
            /auth/callback/
   The page is chosen with <body data-lms-page="login|register|forgot|reset|callback">.
   ========================================================================== */
(function () {
  'use strict';

  if (window.OltrixLayout) OltrixLayout.mount({ active: '' });

  var PAGE = document.body.getAttribute('data-lms-page') || '';
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  var MIN_PASSWORD = 8;

  /* ---- small helpers ------------------------------------------------------ */
  function $(sel, root) { return (root || document).querySelector(sel); }
  function param(name) { return LMS.param(name); }
  function nextTarget() { return LMS.safeNext(param('next'), '/dashboard'); }

  function alertBox(type, html) {
    return '<div class="lms-alert lms-alert-' + type + '" role="' + (type === 'error' ? 'alert' : 'status') + '">' + html + '</div>';
  }

  function friendlyError(err) {
    var msg = (err && err.message) ? String(err.message) : 'Something went wrong. Please try again.';
    var low = msg.toLowerCase();
    if (low.indexOf('invalid login credentials') !== -1) return 'Incorrect email or password. Please try again.';
    if (low.indexOf('email not confirmed') !== -1) return 'Please verify your email address before signing in.';
    if (low.indexOf('user already registered') !== -1 || low.indexOf('already been registered') !== -1) return 'An account with this email already exists. Try signing in instead.';
    if (low.indexOf('password should be at least') !== -1) return 'Password must be at least ' + MIN_PASSWORD + ' characters long.';
    if (low.indexOf('rate limit') !== -1 || low.indexOf('too many') !== -1) return 'Too many attempts. Please wait a minute and try again.';
    if (low.indexOf('security purposes') !== -1 || low.indexOf('only request this') !== -1) return 'Please wait a moment before trying again.';
    if (low.indexOf('not authorized') !== -1 && low.indexOf('email') !== -1) return 'We couldn\u2019t send the email to this address right now. Please contact contact@oltrix.in for help.';
    if (low.indexOf('failed to fetch') !== -1 || low.indexOf('networkerror') !== -1) return 'Network error. Please check your connection and try again.';
    if (low.indexOf('invalid email') !== -1) return 'Please enter a valid email address.';
    if (low.indexOf('weak') !== -1 && low.indexOf('password') !== -1) return 'Please choose a stronger password (at least 8 characters).';
    if (low.indexOf('expired') !== -1) return 'This link has expired. Please request a new one.';
    return msg;
  }

  function origin() { return window.location.origin; }

  function setBusyForm(form, busy, label) {
    var btn = form.querySelector('button[type="submit"]');
    if (btn) LMS.setBusy(btn, busy, label || 'Please wait\u2026');
    Array.prototype.forEach.call(form.elements, function (el) {
      if (el !== btn && el.tagName !== 'BUTTON') el.disabled = !!busy;
    });
  }

  /* Password show / hide */
  document.addEventListener('click', function (e) {
    var btn = e.target.closest && e.target.closest('[data-pw-toggle]');
    if (!btn) return;
    var input = document.getElementById(btn.getAttribute('data-pw-toggle'));
    if (!input) return;
    var show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    btn.textContent = show ? 'Hide' : 'Show';
    btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    btn.setAttribute('aria-pressed', String(show));
  });

  function validateEmail(input, showError) {
    var value = String(input.value || '').trim();
    if (!value) { if (showError) LMS.setFieldError(input, 'Email address is required.'); return false; }
    if (!EMAIL_RE.test(value)) { if (showError) LMS.setFieldError(input, 'Enter a valid email address, like name@example.com.'); return false; }
    LMS.setFieldError(input, '');
    return true;
  }

  // Clear a field error as soon as the student edits the field.
  document.addEventListener('input', function (e) {
    var input = e.target;
    if (input && input.classList && (input.classList.contains('input') || input.classList.contains('textarea') || input.classList.contains('select'))) {
      if (input.getAttribute('aria-invalid') === 'true') LMS.setFieldError(input, '');
    }
  });

  function requireConfigured() {
    if (LMS.isConfigured() && LMS.sb()) return true;
    if (LMS.isConfigured()) {
      // Config looks fine but the Supabase library did not load (blocked file,
      // old cached page, offline). Say so instead of throwing downstream.
      var msg = 'We couldn\u2019t load the sign-in library. Please refresh the page and try again.';
      var alertEl = $('[data-auth-alert]');
      if (alertEl) alertEl.innerHTML = alertBox('error', msg);
      else if (LMS.toast) LMS.toast(msg, 'error');
      return false;
    }
    var host = $('[data-auth-app]');
    if (host) host.innerHTML = LMS.setupBanner();
    return false;
  }

  async function getSessionWithWait(timeoutMs) {
    var deadline = Date.now() + (timeoutMs || 5000);
    while (Date.now() < deadline) {
      var session = await LMS.getSession();
      if (session) return session;
      await new Promise(function (r) { window.setTimeout(r, 200); });
    }
    return null;
  }

  function hashParams() {
    var out = {};
    var raw = String(window.location.hash || '').replace(/^#/, '');
    if (!raw) return out;
    raw.split('&').forEach(function (pair) {
      var bits = pair.split('=');
      try { out[decodeURIComponent(bits[0])] = decodeURIComponent((bits[1] || '').replace(/\+/g, ' ')); } catch (e) { /* ignore */ }
    });
    return out;
  }

  function wireNextLinks() {
    var next = param('next');
    if (!next) return;
    document.querySelectorAll('a[data-keep-next]').forEach(function (a) {
      var href = a.getAttribute('href');
      a.setAttribute('href', href + (href.indexOf('?') === -1 ? '?' : '&') + 'next=' + encodeURIComponent(next));
    });
  }

  /* ====================================================================== */
  /* LOGIN                                                                  */
  /* ====================================================================== */
  async function initLogin() {
    wireNextLinks();
    var form = $('#login-form');
    var alertEl = $('[data-auth-alert]');
    if (!requireConfigured() || !form) return;

    if (param('reset') === '1' && alertEl) {
      alertEl.innerHTML = alertBox('success', 'Your password has been updated. Sign in with your new password.');
    } else if (param('registered') === '1' && alertEl) {
      alertEl.innerHTML = alertBox('success', 'Your account is ready. Sign in to continue.');
    }

    if (await LMS.getSession()) { window.location.replace(nextTarget()); return; }

    var email = $('#login-email');
    var password = $('#login-password');

    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      if (alertEl) alertEl.innerHTML = '';
      var okEmail = validateEmail(email, true);
      if (!password.value) { LMS.setFieldError(password, 'Password is required.'); }
      if (!okEmail || !password.value) {
        (password.value ? email : password).focus();
        return;
      }
      LMS.setFieldError(password, '');
      setBusyForm(form, true, 'Signing in\u2026');
      try {
        var res = await LMS.sb().auth.signInWithPassword({ email: email.value.trim(), password: password.value });
        if (res.error) throw res.error;
        window.location.replace(nextTarget());
      } catch (err) {
        setBusyForm(form, false);
        var msg = friendlyError(err);
        var low = String(err && err.message || '').toLowerCase();
        if (alertEl) {
          if (low.indexOf('email not confirmed') !== -1) {
            alertEl.innerHTML = alertBox('warn',
              'Please verify your email address before signing in. Check your inbox for the verification link. ' +
              '<button type="button" class="btn-link" data-resend-email="' + LMS.esc(email.value.trim()) + '">Resend verification email</button>');
          } else {
            alertEl.innerHTML = alertBox('error', LMS.esc(msg));
          }
        }
        password.value = '';
        password.focus();
      }
    });

    // Resend verification from the "email not confirmed" alert.
    document.addEventListener('click', async function (e) {
      var btn = e.target.closest && e.target.closest('[data-resend-email]');
      if (!btn) return;
      var address = btn.getAttribute('data-resend-email');
      if (!address) return;
      var restore = LMS.setBusy(btn, true, 'Sending\u2026');
      try {
        var r = await LMS.sb().auth.resend({
          type: 'signup', email: address,
          options: { emailRedirectTo: origin() + '/auth/callback/?next=' + encodeURIComponent(nextTarget()) }
        });
        if (r.error) throw r.error;
        LMS.toast('Verification email sent. Please check your inbox.', 'success');
      } catch (err2) {
        LMS.toast(friendlyError(err2), 'error');
      } finally { restore(); }
    });
  }

  /* ====================================================================== */
  /* REGISTER                                                               */
  /* ====================================================================== */
  async function initRegister() {
    wireNextLinks();
    var form = $('#register-form');
    var alertEl = $('[data-auth-alert]');
    var card = $('[data-auth-card]');
    if (!requireConfigured() || !form) return;

    if (await LMS.getSession()) { window.location.replace(nextTarget()); return; }

    // Buyers sent here from "Buy now" see what happens next, with a sign-in
    // shortcut underneath if they already have an account.
    if (alertEl && nextTarget().indexOf('buy=') !== -1) {
      alertEl.innerHTML = alertBox('info',
        'Create your free account to continue to checkout. Already have an account? ' +
        '<a href="/login/?next=' + encodeURIComponent(nextTarget()) + '"><strong>Sign in</strong></a>.');
    }

    var name = $('#register-name');
    var email = $('#register-email');
    var password = $('#register-password');
    var confirm = $('#register-confirm');

    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      if (alertEl) alertEl.innerHTML = '';

      var valid = true;
      var fullName = name.value.trim().replace(/\s+/g, ' ');
      if (fullName.length < 2) { LMS.setFieldError(name, 'Please enter your full name.'); valid = false; }
      else if (fullName.length > 120) { LMS.setFieldError(name, 'Name is too long (maximum 120 characters).'); valid = false; }
      else LMS.setFieldError(name, '');

      if (!validateEmail(email, true)) valid = false;

      if (password.value.length < MIN_PASSWORD) {
        LMS.setFieldError(password, 'Use at least ' + MIN_PASSWORD + ' characters.');
        valid = false;
      } else { LMS.setFieldError(password, ''); }

      if (confirm.value !== password.value || !confirm.value) {
        LMS.setFieldError(confirm, 'Passwords do not match.');
        valid = false;
      } else { LMS.setFieldError(confirm, ''); }

      if (!valid) return;

      setBusyForm(form, true, 'Creating account\u2026');
      try {
        var res = await LMS.sb().auth.signUp({
          email: email.value.trim().toLowerCase(),
          password: password.value,
          options: {
            data: { full_name: fullName },
            emailRedirectTo: origin() + '/auth/callback/?next=' + encodeURIComponent(nextTarget())
          }
        });
        if (res.error) throw res.error;

        // Supabase returns a user with an empty identities array when the email
        // is already registered (so the API does not leak which emails exist).
        if (res.user && Array.isArray(res.user.identities) && res.user.identities.length === 0) {
          setBusyForm(form, false);
          if (alertEl) {
            alertEl.innerHTML = alertBox('warn',
              'An account with this email already exists. <a href="/login/?next=' + encodeURIComponent(nextTarget()) + '">Sign in instead</a> or reset your password.');
          }
          return;
        }

        if (res.data && res.data.session) {
          // Email confirmation is disabled in this project: the student is in.
          window.location.replace(nextTarget());
          return;
        }

        // Confirmation email sent.
        if (card) {
          card.innerHTML = '' +
            '<div class="auth-notice" data-auth-app>' +
              '<div class="auth-notice-icon" aria-hidden="true">' +
                '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-10 6L2 7"/></svg>' +
              '</div>' +
              '<h2>Check your email</h2>' +
              '<p>We sent a verification link to <strong>' + LMS.esc(email.value.trim()) + '</strong>. Click the link in that email to activate your account, then sign in.</p>' +
              '<div class="lms-alert lms-alert-info" style="margin-top:1rem;text-align:left">Can\u2019t find it? Check your Spam or Promotions folder, and make sure the email address is correct.</div>' +
              '<div class="btn-row" style="justify-content:center;margin-top:1.25rem">' +
                '<button type="button" class="btn btn-primary" data-resend-verify>' + 'Resend email' + '</button>' +
                '<a class="btn btn-ghost" href="/login/?next=' + encodeURIComponent(nextTarget()) + '">Go to sign in</a>' +
              '</div>' +
            '</div>';

          var resendBtn = card.querySelector('[data-resend-verify]');
          resendBtn.addEventListener('click', async function () {
            var restore = LMS.setBusy(resendBtn, true, 'Sending\u2026');
            try {
              var r = await LMS.sb().auth.resend({
                type: 'signup', email: email.value.trim().toLowerCase(),
                options: { emailRedirectTo: origin() + '/auth/callback/?next=' + encodeURIComponent(nextTarget()) }
              });
              if (r.error) throw r.error;
              LMS.toast('Verification email sent again. Please check your inbox.', 'success');
            } catch (err2) {
              LMS.toast(friendlyError(err2), 'error');
            } finally { restore(); }
          });
        }
      } catch (err) {
        setBusyForm(form, false);
        var low = String(err && err.message || '').toLowerCase();
        if (low.indexOf('already') !== -1) {
          LMS.setFieldError(email, 'An account with this email already exists. Try signing in instead.');
        } else if (alertEl) {
          alertEl.innerHTML = alertBox('error', LMS.esc(friendlyError(err)));
        }
      }
    });
  }

  /* ====================================================================== */
  /* FORGOT PASSWORD                                                        */
  /* ====================================================================== */
  async function initForgot() {
    var form = $('#forgot-form');
    var alertEl = $('[data-auth-alert]');
    var card = $('[data-auth-card]');
    if (!requireConfigured() || !form) return;

    var email = $('#forgot-email');
    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      if (alertEl) alertEl.innerHTML = '';
      if (!validateEmail(email, true)) return;

      setBusyForm(form, true, 'Sending link\u2026');
      try {
        var res = await LMS.sb().auth.resetPasswordForEmail(email.value.trim().toLowerCase(), {
          redirectTo: origin() + '/reset-password/'
        });
        if (res.error) throw res.error;
        if (card) {
          card.innerHTML = '' +
            '<div class="auth-notice" data-auth-app>' +
              '<div class="auth-notice-icon" aria-hidden="true">' +
                '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-10 6L2 7"/></svg>' +
              '</div>' +
              '<h2>Check your email</h2>' +
              '<p>If an account exists for <strong>' + LMS.esc(email.value.trim()) + '</strong>, we sent a password reset link to it. The link expires after a short time.</p>' +
              '<div class="btn-row" style="justify-content:center;margin-top:1.25rem">' +
                '<a class="btn btn-primary" href="/login/">Back to sign in</a>' +
                '<button type="button" class="btn btn-ghost" data-retry-forgot>Use a different email</button>' +
              '</div>' +
            '</div>';
          var retry = card.querySelector('[data-retry-forgot]');
          if (retry) retry.addEventListener('click', function () { window.location.reload(); });
        }
      } catch (err) {
        setBusyForm(form, false);
        if (alertEl) alertEl.innerHTML = alertBox('error', LMS.esc(friendlyError(err)));
      }
    });
  }

  /* ====================================================================== */
  /* RESET PASSWORD                                                         */
  /* ====================================================================== */
  async function initReset() {
    var host = $('[data-auth-app]');
    if (!requireConfigured()) return;
    var hash = hashParams();

    if (hash.error_description || param('error_description')) {
      showResetInvalid(hash.error_description || param('error_description'));
      return;
    }

    host.innerHTML = LMS.loadingBlock('Checking your reset link\u2026');
    var session = await getSessionWithWait(5000);
    if (!session) {
      showResetInvalid('This password reset link is invalid or has expired.');
      return;
    }

    // Signed-in recovery session is present: render the form.
    host.innerHTML = '' +
      '<div class="auth-head">' +
        '<h1>Choose a new password</h1>' +
        '<p>Enter a new password for <strong>' + LMS.esc(session.user && session.user.email || 'your account') + '</strong>.</p>' +
      '</div>' +
      '<form id="reset-form" class="auth-form" novalidate>' +
        '<div data-auth-alert></div>' +
        '<div class="field">' +
          '<label for="reset-password">New password</label>' +
          '<div class="lms-pw-wrap">' +
            '<input class="input" id="reset-password" name="password" type="password" autocomplete="new-password" required minlength="' + MIN_PASSWORD + '" placeholder="At least ' + MIN_PASSWORD + ' characters">' +
            '<button type="button" class="lms-pw-toggle" data-pw-toggle="reset-password" aria-label="Show password" aria-pressed="false">Show</button>' +
          '</div>' +
          '<span class="hint">Use at least ' + MIN_PASSWORD + ' characters. A mix of letters and numbers is safer.</span>' +
        '</div>' +
        '<div class="field">' +
          '<label for="reset-confirm">Confirm new password</label>' +
          '<div class="lms-pw-wrap">' +
            '<input class="input" id="reset-confirm" name="confirm" type="password" autocomplete="new-password" required>' +
            '<button type="button" class="lms-pw-toggle" data-pw-toggle="reset-confirm" aria-label="Show password" aria-pressed="false">Show</button>' +
          '</div>' +
        '</div>' +
        '<button class="btn btn-primary btn-block" type="submit">Update password</button>' +
      '</form>';

    var form = $('#reset-form');
    var alertEl = form.querySelector('[data-auth-alert]');
    var pw = $('#reset-password');
    var confirm = $('#reset-confirm');

    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      if (alertEl) alertEl.innerHTML = '';
      if (pw.value.length < MIN_PASSWORD) { LMS.setFieldError(pw, 'Use at least ' + MIN_PASSWORD + ' characters.'); pw.focus(); return; }
      LMS.setFieldError(pw, '');
      if (confirm.value !== pw.value) { LMS.setFieldError(confirm, 'Passwords do not match.'); confirm.focus(); return; }
      LMS.setFieldError(confirm, '');

      setBusyForm(form, true, 'Updating password\u2026');
      try {
        var res = await LMS.sb().auth.updateUser({ password: pw.value });
        if (res.error) throw res.error;
        if (alertEl) alertEl.innerHTML = alertBox('success', 'Password updated. Redirecting you to sign in\u2026');
        try { await LMS.sb().auth.signOut(); } catch (e2) { /* ignore */ }
        window.setTimeout(function () { window.location.replace('/login/?reset=1'); }, 900);
      } catch (err) {
        setBusyForm(form, false);
        var msg = friendlyError(err);
        if (alertEl) alertEl.innerHTML = alertBox('error', LMS.esc(msg));
      }
    });
  }

  function showResetInvalid(reason) {
    var host = $('[data-auth-app]');
    if (!host) return;
    host.innerHTML = '' +
      '<div class="auth-notice">' +
        '<div class="auth-notice-icon" aria-hidden="true">' +
          '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/></svg>' +
        '</div>' +
        '<h2>This reset link can\u2019t be used</h2>' +
        '<p>' + LMS.esc(reason || 'This password reset link is invalid or has expired.') + ' Request a fresh link and try again.</p>' +
        '<div class="btn-row" style="justify-content:center;margin-top:1.25rem">' +
          '<a class="btn btn-primary" href="/forgot-password/">Request a new link</a>' +
          '<a class="btn btn-ghost" href="/login/">Back to sign in</a>' +
        '</div>' +
      '</div>';
  }

  /* ====================================================================== */
  /* AUTH CALLBACK (email verification / magic link landing)                */
  /* ====================================================================== */
  async function initCallback() {
    var host = $('[data-auth-app]');
    if (!requireConfigured() || !host) return;

    var hash = hashParams();
    var next = LMS.safeNext(param('next'), '/dashboard');

    if (hash.error_description || param('error_description')) {
      showCallbackError(host, hash.error_description || param('error_description'));
      return;
    }

    host.innerHTML = LMS.loadingBlock('Verifying your email\u2026');
    var session = await getSessionWithWait(6000);

    if (!session) {
      showCallbackError(host, 'This verification link is invalid or has expired, or it was already used.');
      return;
    }

    host.innerHTML = '' +
      '<div class="auth-notice">' +
        '<div class="auth-notice-icon" aria-hidden="true">' +
          '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>' +
        '</div>' +
        '<h2>Email verified</h2>' +
        '<p>You are signed in as <strong>' + LMS.esc(session.user && session.user.email || '') + '</strong>. Taking you to your dashboard\u2026</p>' +
      '</div>';
    window.setTimeout(function () { window.location.replace(next); }, 700);
  }

  function showCallbackError(host, reason) {
    host.innerHTML = '' +
      '<div class="auth-notice">' +
        '<div class="auth-notice-icon" aria-hidden="true">' +
          '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/></svg>' +
        '</div>' +
        '<h2>We couldn\u2019t verify this link</h2>' +
        '<p>' + LMS.esc(reason) + '</p>' +
        '<div class="field" style="text-align:left;margin-top:1.25rem">' +
          '<label for="callback-email">Your email address</label>' +
          '<input class="input" id="callback-email" type="email" autocomplete="email" placeholder="name@example.com">' +
        '</div>' +
        '<div class="btn-row" style="justify-content:center;margin-top:1rem">' +
          '<button type="button" class="btn btn-primary" data-resend-verify>Send a new verification email</button>' +
          '<a class="btn btn-ghost" href="/login/">Go to sign in</a>' +
        '</div>' +
        '<p class="lms-form-note" style="margin-top:1rem">If you already verified your email, just sign in.</p>' +
      '</div>';

    var btn = host.querySelector('[data-resend-verify]');
    var emailInput = host.querySelector('#callback-email');
    if (btn) {
      btn.addEventListener('click', async function () {
        var address = String(emailInput.value || '').trim().toLowerCase();
        if (!EMAIL_RE.test(address)) {
          LMS.setFieldError(emailInput, 'Enter a valid email address.');
          emailInput.focus();
          return;
        }
        LMS.setFieldError(emailInput, '');
        var restore = LMS.setBusy(btn, true, 'Sending\u2026');
        try {
          var r = await LMS.sb().auth.resend({
            type: 'signup', email: address,
            options: { emailRedirectTo: origin() + '/auth/callback/?next=' + encodeURIComponent(next) }
          });
          if (r.error) throw r.error;
          LMS.toast('Verification email sent. Please check your inbox.', 'success');
        } catch (err) {
          LMS.toast(friendlyError(err), 'error');
        } finally { restore(); }
      });
    }
  }

  /* ---- boot ---------------------------------------------------------------- */
  function boot() {
    if (PAGE === 'login') initLogin();
    else if (PAGE === 'register') initRegister();
    else if (PAGE === 'forgot') initForgot();
    else if (PAGE === 'reset') initReset();
    else if (PAGE === 'callback') initCallback();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
