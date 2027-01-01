/* ============================================================================
   Oltrix Education - public pages header auth
   ----------------------------------------------------------------------------
   Static marketing pages carry a plain "Sign in" link in the header (inside
   #lms-auth-slot). When this browser already has a Supabase session stored,
   load the LMS auth helpers and let lms.js upgrade the slot to
   Dashboard / My courses / Sign out. Signed-out visitors download nothing
   extra and simply keep the Sign in link.
   ========================================================================== */
(function () {
  'use strict';

  function hasStoredSession() {
    try {
      var cfg = window.LMS_CONFIG || {};
      var url = String(cfg.SUPABASE_URL || '');
      if (!url) return false;
      var ref = new URL(url).hostname.split('.')[0];
      if (!ref) return false;
      var prefix = 'sb-' + ref + '-auth-token';
      var ls = window.localStorage;
      for (var i = 0; i < ls.length; i++) {
        var key = ls.key(i);
        if (key && key.indexOf(prefix) === 0) return true;
      }
    } catch (e) { /* private mode / blocked storage: stay signed out */ }
    return false;
  }

  function load(src, done) {
    var s = document.createElement('script');
    s.src = src;
    s.async = false;
    s.onload = done;
    s.onerror = function () { /* keep the default Sign in link */ };
    document.head.appendChild(s);
  }

  function boot() {
    if (!document.getElementById('lms-auth-slot')) return;
    if (window.LMS) {
      if (typeof window.LMS.initChrome === 'function') window.LMS.initChrome();
      return;
    }
    if (!hasStoredSession()) return;
    load('/lms/assets/vendor/supabase.min.js', function () {
      load('/lms/assets/js/lms.js?v=3', function () {
        if (window.LMS && typeof window.LMS.initChrome === 'function') window.LMS.initChrome();
      });
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
