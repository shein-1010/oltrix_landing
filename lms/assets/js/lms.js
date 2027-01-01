/* ============================================================================
   Oltrix Education LMS - core client helpers
   Loaded on every LMS page AFTER /lms/config.js and the supabase-js CDN script.
   Exposes `window.LMS`.
   ========================================================================== */
(function () {
  'use strict';

  var cfg = window.LMS_CONFIG || {};
  var client = null;
  var adminCache = {};

  /* ---- configuration ---------------------------------------------------- */
  function trimUrl(value) { return String(value || '').trim().replace(/\/+$/, ''); }

  function isConfigured() {
    var url = trimUrl(cfg.SUPABASE_URL);
    var key = String(cfg.SUPABASE_ANON_KEY || '').trim();
    return !!(url && key && /^https?:\/\//i.test(url) && key.length > 20 && !/YOUR_/i.test(url + key));
  }

  function supabaseUrl() { return trimUrl(cfg.SUPABASE_URL); }

  function functionsUrl() {
    return trimUrl(cfg.FUNCTIONS_URL) || (supabaseUrl() + '/functions/v1');
  }

  function sb() {
    if (!isConfigured() || !window.supabase || typeof window.supabase.createClient !== 'function') return null;
    if (!client) {
      client = window.supabase.createClient(supabaseUrl(), String(cfg.SUPABASE_ANON_KEY).trim(), {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
          // Implicit flow puts the session tokens in the URL hash for email
          // confirmation and recovery links, so links opened in a different
          // browser from sign-up still work.
          flowType: 'implicit'
        }
      });
    }
    return client;
  }

  /* ---- errors ------------------------------------------------------------ */
  function LmsError(code, message, status, data) {
    this.name = 'LmsError';
    this.code = code || 'error';
    this.message = message || 'Something went wrong.';
    this.status = status || 0;
    this.data = data || null;
  }
  LmsError.prototype = Object.create(Error.prototype);
  LmsError.prototype.constructor = LmsError;

  function messageOf(err) {
    if (!err) return 'Something went wrong.';
    if (typeof err === 'string') return err;
    if (err.message) return err.message;
    return 'Something went wrong.';
  }

  /* ---- auth -------------------------------------------------------------- */
  async function getSession() {
    var c = sb();
    if (!c) return null;
    try {
      var res = await c.auth.getSession();
      return (res && res.data && res.data.session) || null;
    } catch (e) {
      return null;
    }
  }

  async function getUser() {
    var session = await getSession();
    return (session && session.user) || null;
  }

  async function isAdmin(userId) {
    var c = sb();
    if (!c || !userId) return false;
    if (Object.prototype.hasOwnProperty.call(adminCache, userId)) return adminCache[userId];
    try {
      var res = await c.from('admin_roles').select('user_id').eq('user_id', userId).maybeSingle();
      adminCache[userId] = !!(res && !res.error && res.data);
    } catch (e) {
      adminCache[userId] = false;
    }
    return adminCache[userId];
  }

  async function signOut() {
    var c = sb();
    if (c) {
      try { await c.auth.signOut(); } catch (e) { /* ignore */ }
    }
    window.location.replace('/');
  }

  /**
   * Call a Supabase Edge Function with the student's access token.
   * Throws LmsError with the server-provided code + message on failure.
   */
  async function callFn(name, body, options) {
    options = options || {};
    if (!isConfigured()) {
      throw new LmsError('not_configured', 'The online learning platform is not connected yet. Please try again later.');
    }
    var c = sb();
    if (!c) throw new LmsError('not_configured', 'Could not load the secure client. Please refresh the page.');

    var token = String(cfg.SUPABASE_ANON_KEY).trim();
    if (options.auth !== false) {
      var session = await getSession();
      if (!session || !session.access_token) {
        throw new LmsError('not_authenticated', 'Please sign in to continue.', 401);
      }
      token = session.access_token;
    }

    var res;
    try {
      res = await fetch(functionsUrl() + '/' + name, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: String(cfg.SUPABASE_ANON_KEY).trim(),
          Authorization: 'Bearer ' + token
        },
        body: JSON.stringify(body || {})
      });
    } catch (e) {
      throw new LmsError('network_error', 'Network error. Please check your connection and try again.');
    }

    var data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (!res.ok) {
      var code = (data && data.code) || 'request_failed';
      var msg = (data && data.error) || (res.status === 401 ? 'Please sign in again.' : 'Something went wrong. Please try again.');
      throw new LmsError(code, msg, res.status, data);
    }
    return data || {};
  }

  /** Supabase RPC wrapper that throws LmsError instead of returning {error}. */
  async function rpc(name, params) {
    var c = sb();
    if (!c) throw new LmsError('not_configured', 'The online learning platform is not connected yet.');
    var res = await c.rpc(name, params || {});
    if (res.error) throw new LmsError(res.error.code || 'rpc_failed', res.error.message || 'Request failed.', 0, res.error);
    return res.data;
  }

  /* ---- guards & redirects ------------------------------------------------ */
  /** Only allow same-origin relative paths as post-login redirect targets. */
  function safeNext(raw, fallback) {
    var fb = fallback || '/dashboard';
    if (!raw || typeof raw !== 'string') return fb;
    if (raw.length > 500 || /[\u0000-\u001f\\]/.test(raw)) return fb;
    if (raw.charAt(0) !== '/' || raw.charAt(1) === '/') return fb;
    return raw;
  }

  async function requireAuth(next) {
    if (!isConfigured()) return null;
    var session = await getSession();
    if (!session) {
      var target = next || (window.location.pathname + window.location.search);
      window.location.replace('/login?next=' + encodeURIComponent(safeNext(target)));
      return null;
    }
    return session;
  }

  /** Redirects to /login when signed out. Resolves {session, admin}. */
  async function requireAdmin(next) {
    if (!isConfigured()) return null;
    var session = await requireAuth(next || '/admin');
    if (!session) return null;
    var admin = await isAdmin(session.user.id);
    return { session: session, admin: admin };
  }

  function currentPathWithQuery() {
    return window.location.pathname + window.location.search;
  }

  /* ---- formatting & escaping -------------------------------------------- */
  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  /** paise -> "₹99" / "₹1,299.50" (Indian digit grouping). */
  function money(paise) {
    var n = Number(paise || 0) / 100;
    var hasPaise = Math.round(n * 100) % 100 !== 0;
    return '\u20B9' + n.toLocaleString('en-IN', {
      minimumFractionDigits: hasPaise ? 2 : 0,
      maximumFractionDigits: hasPaise ? 2 : 0
    });
  }

  function formatDate(iso, withTime) {
    if (!iso) return '\u2014';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '\u2014';
    var opts = { day: 'numeric', month: 'short', year: 'numeric' };
    if (withTime) { opts.hour = 'numeric'; opts.minute = '2-digit'; }
    return d.toLocaleDateString('en-IN', opts);
  }

  function duration(seconds) {
    var s = Math.max(0, Math.round(Number(seconds) || 0));
    if (s === 0) return '';
    if (s < 60) return s + ' sec';
    if (s < 3600) return Math.round(s / 60) + ' min';
    var h = Math.floor(s / 3600);
    var m = Math.round((s % 3600) / 60);
    return h + 'h' + (m ? ' ' + m + 'm' : '');
  }

  function clock(seconds) {
    var s = Math.max(0, Math.floor(Number(seconds) || 0));
    var h = Math.floor(s / 3600);
    var m = Math.floor((s % 3600) / 60);
    var sec = s % 60;
    var mm = (h > 0 ? String(m).padStart(2, '0') : String(m));
    return (h > 0 ? h + ':' : '') + mm + ':' + String(sec).padStart(2, '0');
  }

  function fileSize(bytes) {
    var b = Number(bytes) || 0;
    if (b <= 0) return '';
    if (b < 1024) return b + ' B';
    if (b < 1024 * 1024) return Math.round(b / 1024) + ' KB';
    return (b / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function initials(name) {
    var parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '?';
    var first = parts[0].charAt(0);
    var second = parts.length > 1 ? parts[parts.length - 1].charAt(0) : '';
    return (first + second).toUpperCase();
  }

  function displayName(user) {
    if (!user) return 'Student';
    var meta = user.user_metadata || {};
    if (meta.full_name && String(meta.full_name).trim()) return String(meta.full_name).trim();
    if (user.email) return String(user.email).split('@')[0];
    return 'Student';
  }

  function safeImageUrl(url) {
    if (!url || typeof url !== 'string') return '';
    if (/^https:\/\//i.test(url) || /^\/(?!\/)/.test(url)) return url;
    return '';
  }

  function slugify(text) {
    return String(text || '').toLowerCase().trim()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
  }

  /* ---- UI helpers -------------------------------------------------------- */
  function toast(message, type) {
    var stack = document.getElementById('lms-toasts');
    if (!stack) {
      stack = document.createElement('div');
      stack.id = 'lms-toasts';
      stack.className = 'lms-toast-stack';
      stack.setAttribute('aria-live', 'polite');
      document.body.appendChild(stack);
    }
    var el = document.createElement('div');
    el.className = 'lms-toast lms-toast-' + (type || 'info');
    el.textContent = message;
    stack.appendChild(el);
    window.setTimeout(function () { el.classList.add('is-leaving'); }, 4200);
    window.setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 4700);
  }

  function alertHtml(type, message) {
    if (!message) return '';
    var role = type === 'error' ? 'alert' : 'status';
    return '<div class="lms-alert lms-alert-' + esc(type || 'info') + '" role="' + role + '">' + esc(message) + '</div>';
  }

  function spinnerHtml(label) {
    return '<span class="lms-spinner" aria-hidden="true"></span><span>' + esc(label || 'Loading') + '</span>';
  }

  function loadingBlock(label) {
    return '<div class="lms-loading" role="status">' + spinnerHtml(label || 'Loading') + '</div>';
  }

  function emptyState(opts) {
    opts = opts || {};
    return '' +
      '<div class="lms-empty">' +
        '<div class="lms-empty-icon" aria-hidden="true">' +
          '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>' +
        '</div>' +
        '<h2>' + esc(opts.title || 'Nothing here yet') + '</h2>' +
        '<p>' + esc(opts.text || '') + '</p>' +
        (opts.actionHtml ? '<div class="lms-empty-action">' + opts.actionHtml + '</div>' : '') +
      '</div>';
  }

  function setupBanner() {
    return '' +
      '<div class="lms-setup" role="status">' +
        '<strong>Online learning is almost ready.</strong>' +
        '<p>This page needs the LMS backend to be connected. Add your Supabase project URL and anon key to <code>/lms/config.js</code>, then run the migrations and deploy the edge functions (see <code>SETUP.md</code>).</p>' +
      '</div>';
  }

  /** Toggle a button into a loading state; returns a restore function. */
  function setBusy(btn, busy, busyLabel) {
    if (!btn) return function () {};
    if (busy) {
      if (!btn.dataset.originalHtml) btn.dataset.originalHtml = btn.innerHTML;
      btn.disabled = true;
      btn.setAttribute('aria-busy', 'true');
      btn.innerHTML = '<span class="lms-spinner" aria-hidden="true"></span><span>' + esc(busyLabel || 'Please wait\u2026') + '</span>';
      return function () {
        btn.disabled = false;
        btn.removeAttribute('aria-busy');
        if (btn.dataset.originalHtml) {
          btn.innerHTML = btn.dataset.originalHtml;
          delete btn.dataset.originalHtml;
        }
      };
    }
    btn.disabled = false;
    btn.removeAttribute('aria-busy');
    if (btn.dataset.originalHtml) {
      btn.innerHTML = btn.dataset.originalHtml;
      delete btn.dataset.originalHtml;
    }
    return function () {};
  }

  function setFieldError(input, message) {
    if (!input) return;
    var field = input.closest('.field') || input.parentNode;
    var existing = field.querySelector('.field-error');
    if (message) {
      input.setAttribute('aria-invalid', 'true');
      if (!existing) {
        existing = document.createElement('span');
        existing.className = 'field-error';
        field.appendChild(existing);
      }
      existing.textContent = message;
    } else {
      input.removeAttribute('aria-invalid');
      if (existing) existing.remove();
    }
  }

  /* ---- simple modal ------------------------------------------------------ */
  function openModal(opts) {
    opts = opts || {};
    var overlay = document.createElement('div');
    overlay.className = 'lms-modal-backdrop';
    overlay.innerHTML = '' +
      '<div class="lms-modal" role="dialog" aria-modal="true" aria-label="' + esc(opts.title || 'Dialog') + '" tabindex="-1">' +
        '<div class="lms-modal-head">' +
          '<h2>' + esc(opts.title || '') + '</h2>' +
          '<button type="button" class="lms-modal-close" aria-label="Close" data-modal-close>&times;</button>' +
        '</div>' +
        '<div class="lms-modal-body">' + (opts.bodyHtml || '') + '</div>' +
      '</div>';
    function close() {
      document.removeEventListener('keydown', onKey);
      if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
      document.documentElement.classList.remove('lms-modal-open');
    }
    function onKey(e) { if (e.key === 'Escape') close(); }
    overlay.addEventListener('mousedown', function (e) {
      if (e.target === overlay) close();
      if (e.target.closest && e.target.closest('[data-modal-close]')) close();
    });
    document.addEventListener('keydown', onKey);
    document.body.appendChild(overlay);
    document.documentElement.classList.add('lms-modal-open');
    var focusable = overlay.querySelector('input, select, textarea, button:not([data-modal-close])');
    if (focusable) focusable.focus();
    return { el: overlay, close: close };
  }

  function confirmDialog(opts) {
    return new Promise(function (resolve) {
      var modal = openModal({
        title: opts.title || 'Are you sure?',
        bodyHtml: '<p class="lms-modal-text">' + esc(opts.message || '') + '</p>' +
          '<div class="lms-modal-actions">' +
            '<button type="button" class="btn btn-ghost" data-confirm-no>' + esc(opts.cancelText || 'Cancel') + '</button>' +
            '<button type="button" class="btn ' + (opts.danger ? 'btn-danger' : 'btn-primary') + '" data-confirm-yes>' + esc(opts.confirmText || 'Confirm') + '</button>' +
          '</div>'
      });
      modal.el.addEventListener('click', function (e) {
        if (e.target.closest('[data-confirm-yes]')) { modal.close(); resolve(true); }
        else if (e.target.closest('[data-confirm-no]') || e.target === modal.el || e.target.closest('[data-modal-close]')) { modal.close(); resolve(false); }
      });
    });
  }

  /* ---- lazy third-party script loading ----------------------------------- */
  var scriptCache = {};
  function loadScript(src) {
    if (scriptCache[src]) return scriptCache[src];
    scriptCache[src] = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = function () { resolve(); };
      s.onerror = function () {
        delete scriptCache[src];
        reject(new Error('Could not load ' + src));
      };
      document.head.appendChild(s);
    });
    return scriptCache[src];
  }

  /** Read a query-string parameter from the current URL ('' when absent). */
  function param(name) {
    try {
      return new URLSearchParams(window.location.search).get(name) || '';
    } catch (e) {
      return '';
    }
  }

  /* ---- chrome (header auth slot, sidebar user) --------------------------- */
  function bindHeader() {
    // Only manage headers injected by layout.js. Pages that already have the
    // static site header (e.g. /courses) load main.js, which handles the menu.
    var header = document.querySelector('#lms-header [data-header]');
    if (!header || header.dataset.lmsBound) return;
    header.dataset.lmsBound = '1';

    var onScroll = function () { header.classList.toggle('is-scrolled', window.scrollY > 8); };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });

    var toggle = header.querySelector('.nav-toggle');
    var nav = header.querySelector('#site-nav');
    if (!toggle || !nav) return;
    var setNav = function (open) {
      toggle.setAttribute('aria-expanded', String(open));
      toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
      document.documentElement.classList.toggle('nav-open', open);
    };
    toggle.addEventListener('click', function () {
      setNav(toggle.getAttribute('aria-expanded') !== 'true');
    });
    nav.addEventListener('click', function (e) {
      if (e.target.closest('a')) setNav(false);
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') setNav(false);
    });
    document.addEventListener('click', function (e) {
      if (!e.target.closest('.site-header')) setNav(false);
    });
  }

  var chromePromise = null;

  /**
   * Bind the header + fill the auth slot / sidebar user. Can be called several
   * times (on DOMContentLoaded and again right after layout.mount injects the
   * header) - only the first meaningful run does the work.
   */
  function initChrome() {
    bindHeader();
    var c = sb();
    var slot = document.getElementById('lms-auth-slot');
    var card = document.querySelector('[data-side-user]');
    var headerReady = !!document.querySelector('#lms-header [data-header]');
    if (!slot && !card && !headerReady) return Promise.resolve();
    if (!c) return Promise.resolve();
    if (chromePromise) return chromePromise;

    chromePromise = (async function () {
      var session = await getSession();
      var user = session && session.user;
      if (slot && user) {
        var admin = await isAdmin(user.id);
        // LMS pages have no other primary CTA, so "My courses" is the button.
        // Public marketing pages keep their own "Book a free demo" CTA and get
        // plain nav links plus Sign out.
        var onLmsHeader = !!document.querySelector('#lms-header [data-header]');
        slot.innerHTML =
          '<a class="nav-link" href="/dashboard">Dashboard</a>' +
          (admin ? '<a class="nav-link" href="/admin">Admin</a>' : '') +
          '<a class="' + (onLmsHeader ? 'btn btn-primary nav-cta' : 'nav-link') + '" href="/dashboard/courses">My courses</a>' +
          '<button type="button" class="nav-link" data-logout>Sign out</button>';
      }
      if (card && user) {
        var name = displayName(user);
        var email = user.email || '';
        try {
          var res = await c.from('profiles').select('full_name, email').eq('id', user.id).maybeSingle();
          if (res && !res.error && res.data) {
            if (res.data.full_name) name = res.data.full_name;
            if (res.data.email) email = res.data.email;
          }
        } catch (e) { /* keep auth metadata */ }
        document.querySelectorAll('[data-side-name]').forEach(function (el) { el.textContent = name; });
        document.querySelectorAll('[data-side-email]').forEach(function (el) { el.textContent = email; });
        document.querySelectorAll('[data-side-avatar]').forEach(function (el) { el.textContent = initials(name); });
      }
    })().catch(function () { /* never break the page chrome */ });

    return chromePromise;
  }

  document.addEventListener('click', function (e) {
    var logoutBtn = e.target.closest && e.target.closest('[data-logout]');
    if (logoutBtn) {
      e.preventDefault();
      if (logoutBtn.disabled) return;
      logoutBtn.disabled = true;
      signOut();
    }
  });

  window.LMS = {
    isConfigured: isConfigured,
    functionsUrl: functionsUrl,
    sb: sb,
    LmsError: LmsError,
    messageOf: messageOf,
    getSession: getSession,
    getUser: getUser,
    isAdmin: isAdmin,
    signOut: signOut,
    callFn: callFn,
    rpc: rpc,
    safeNext: safeNext,
    requireAuth: requireAuth,
    requireAdmin: requireAdmin,
    currentPathWithQuery: currentPathWithQuery,
    esc: esc,
    money: money,
    formatDate: formatDate,
    duration: duration,
    clock: clock,
    fileSize: fileSize,
    initials: initials,
    displayName: displayName,
    safeImageUrl: safeImageUrl,
    slugify: slugify,
    toast: toast,
    alertHtml: alertHtml,
    spinnerHtml: spinnerHtml,
    loadingBlock: loadingBlock,
    emptyState: emptyState,
    setupBanner: setupBanner,
    setBusy: setBusy,
    setFieldError: setFieldError,
    openModal: openModal,
    confirmDialog: confirmDialog,
    loadScript: loadScript,
    param: param,
    initChrome: initChrome
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initChrome);
  } else {
    initChrome();
  }
})();
