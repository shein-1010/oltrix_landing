/* ============================================================================
   Oltrix Education LMS - admin: administrator accounts (/admin/admins/)
   Lists every administrator, lets an admin grant admin access to an existing
   registered account (matched by email in public.profiles) and revoke access
   from other administrators. Requires admin-core.js.

   Access control lives in the database (RLS policies + the
   prevent_self_admin_delete trigger on admin_roles), so these checks are only
   a friendly first line of defence.
   ========================================================================== */
(function () {
  'use strict';

  var A = window.LMS_ADMIN;
  if (!A) return;

  var adminRows = [];       // [{ user_id, created_at }] from admin_roles
  var profileMap = {};      // user_id -> { id, full_name, email }
  var addBusy = false;

  function esc(v) { return A.esc(v); }
  function sb() { return A.sb(); }
  function currentUserId() { return A.ctx && A.ctx.user ? A.ctx.user.id : ''; }

  function currentUserEmail() {
    var u = A.ctx && A.ctx.user;
    if (!u) return '';
    var p = profileMap[u.id];
    return (p && p.email) || u.email || '';
  }

  function fmtDate(value) {
    if (!value) return '-';
    var d = new Date(value);
    if (isNaN(d.getTime())) return '-';
    return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  }

  function isAdminUser(userId) {
    for (var i = 0; i < adminRows.length; i++) if (adminRows[i].user_id === userId) return true;
    return false;
  }

  function profileOf(userId) {
    return profileMap[userId] || null;
  }

  function displayName(userId) {
    var p = profileOf(userId);
    var u = A.ctx && A.ctx.user && A.ctx.user.id === userId ? A.ctx.user : null;
    var name = (p && p.full_name) || (u && u.user_metadata && (u.user_metadata.full_name || u.user_metadata.name)) || '';
    return name || 'Administrator';
  }

  function displayEmail(userId) {
    var p = profileOf(userId);
    if (p && p.email) return p.email;
    var u = A.ctx && A.ctx.user && A.ctx.user.id === userId ? A.ctx.user : null;
    return (u && u.email) || '';
  }

  function friendlyError(err) {
    var code = err && err.code;
    var msg = (err && err.message) || A.parseError(err) || 'Something went wrong.';
    if (code === '23505' || /duplicate key/i.test(msg)) return 'That account is already an administrator.';
    if (code === '42501' || /row-level security|permission denied|not authorized|administrator access/i.test(msg)) {
      return 'You do not have permission to change administrators, or you tried to remove your own access.';
    }
    if (code === '23503' || /foreign key/i.test(msg)) return 'That account no longer exists.';
    return msg;
  }

  function renderStats() {
    var host = A.view().querySelector('[data-admin-summary]');
    if (!host) return;
    host.innerHTML =
      A.statCard('Administrators', String(adminRows.length), 'Accounts with full admin access') +
      A.statCard('Signed in as', currentUserEmail() || displayName(currentUserId()), 'Your administrator account');
  }

  function renderList() {
    var host = A.view().querySelector('[data-admin-list]');
    if (!host) return;

    if (!adminRows.length) {
      host.innerHTML = LMS.emptyState({
        title: 'No administrators found',
        text: 'Add an administrator by email below.'
      });
      return;
    }

    var me = currentUserId();
    var rows = adminRows.slice().sort(function (a, b) {
      if (a.user_id === me) return -1;
      if (b.user_id === me) return 1;
      return String(a.created_at || '').localeCompare(String(b.created_at || ''));
    });

    host.innerHTML = '<div class="lms-table-wrap"><table class="lms-table" style="min-width:720px">' +
      '<thead><tr><th>Administrator</th><th>Email</th><th>Admin since</th><th>Actions</th></tr></thead>' +
      '<tbody>' + rows.map(function (row) {
        var uid = row.user_id;
        var self = uid === me;
        var name = displayName(uid);
        var email = displayEmail(uid);
        return '<tr data-admin-row="' + esc(uid) + '">' +
          '<td><div class="lms-two-line"><strong>' + esc(name) +
            (self ? ' <span class="lms-badge is-info">You</span>' : '') +
            '</strong><span class="is-mono">' + esc(uid) + '</span></div></td>' +
          '<td>' + (email ? esc(email) : '<span class="is-muted">\u2014</span>') + '</td>' +
          '<td class="lms-nowrap">' + esc(fmtDate(row.created_at)) + '</td>' +
          '<td>' + (self
            ? '<span class="lms-small lms-muted">You cannot remove your own access</span>'
            : '<button type="button" class="btn btn-ghost btn-sm" data-remove-admin="' + esc(uid) + '" style="color:#b91c1c">Remove admin</button>') +
          '</td>' +
        '</tr>';
      }).join('') + '</tbody></table></div>';
  }

  function showFormAlert(type, message) {
    var box = A.view().querySelector('[data-add-admin-alert]');
    if (box) box.innerHTML = message ? LMS.alertHtml(type, message) : '';
  }

  /** Exact, case-insensitive lookup of a registered profile by email. */
  async function lookupProfileByEmail(email) {
    var lower = email.toLowerCase();
    var res = await sb().from('profiles').select('id, full_name, email').eq('email', lower).limit(1);
    if (res.error) throw res.error;
    if (res.data && res.data.length) return res.data[0];

    // Fallback for accounts whose profile email kept mixed case. Escape LIKE
    // wildcards so an address like "a_b@example.com" only matches itself.
    var pattern = lower.replace(/[\\%_]/g, '\\$&');
    var res2 = await sb().from('profiles').select('id, full_name, email').ilike('email', pattern).limit(10);
    if (res2.error) throw res2.error;
    var rows = res2.data || [];
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i].email || '').toLowerCase() === lower) return rows[i];
    }
    return null;
  }

  async function addAdmin() {
    if (addBusy) return;
    showFormAlert('', '');
    var view = A.view();
    var input = view.querySelector('#add-admin-email');
    var btn = view.querySelector('[data-add-admin]');
    if (!input || !btn) return;

    var email = String(input.value || '').trim().toLowerCase();
    if (!email) {
      showFormAlert('error', 'Enter the email address of a registered account.');
      input.focus();
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      showFormAlert('error', 'Enter a valid email address.');
      input.focus();
      return;
    }

    addBusy = true;
    var restore = LMS.setBusy(btn, true, 'Adding\u2026');
    try {
      var profile = await lookupProfileByEmail(email);
      if (!profile) {
        showFormAlert('error', 'No registered account uses ' + email + '. Ask them to create an account first, then add them here.');
        input.focus();
        return;
      }
      profileMap[profile.id] = profile;
      if (isAdminUser(profile.id)) {
        showFormAlert('error', (profile.email || email) + ' is already an administrator.');
        return;
      }

      var ins = await sb().from('admin_roles').insert({ user_id: profile.id }).select('user_id, created_at');
      if (ins.error) throw ins.error;
      var created = ins.data && ins.data[0] ? ins.data[0] : null;
      adminRows.push({ user_id: profile.id, created_at: (created && created.created_at) || new Date().toISOString() });
      input.value = '';
      showFormAlert('success', (profile.full_name ? profile.full_name + ' (' + (profile.email || email) + ')' : (profile.email || email)) + ' is now an administrator.');
      LMS.toast('Administrator added.', 'success');
      renderStats();
      renderList();
    } catch (err) {
      showFormAlert('error', friendlyError(err));
      if (err && err.code === '23505') {
        // Row already existed server-side: refresh so the list is accurate.
        await loadAdmins().catch(function () {});
      }
    } finally {
      addBusy = false;
      restore();
    }
  }

  async function removeAdmin(userId, btn) {
    if (!userId) return;
    if (userId === currentUserId()) {
      LMS.toast('You cannot remove your own administrator access.', 'error');
      return;
    }
    var p = profileOf(userId);
    var who = p && p.email ? p.email : (displayName(userId) + ' (' + displayEmail(userId) + ')');
    var okay = await LMS.confirmDialog({
      title: 'Remove administrator?',
      message: 'Remove admin access from ' + who + '? They keep their student account and enrolments, but will no longer be able to open any admin page.',
      confirmText: 'Remove admin',
      danger: true
    });
    if (!okay) return;

    btn.disabled = true;
    var restore = LMS.setBusy(btn, true, 'Removing\u2026');
    try {
      var del = await sb().from('admin_roles').delete().eq('user_id', userId).select('user_id');
      if (del.error) throw del.error;
      if (!del.data || !del.data.length) throw new Error('The administrator could not be removed. Please refresh and try again.');
      adminRows = adminRows.filter(function (r) { return r.user_id !== userId; });
      LMS.toast('Administrator removed.', 'success');
      renderStats();
      renderList();
    } catch (err) {
      restore();
      LMS.toast('Could not remove the administrator: ' + friendlyError(err), 'error');
    }
  }

  async function loadAdmins() {
    var results = await Promise.all([
      sb().from('admin_roles').select('user_id, created_at').order('created_at', { ascending: true }),
      sb().from('profiles').select('id, full_name, email')
    ]);
    if (results[0].error) throw results[0].error;
    if (results[1].error) throw results[1].error;
    adminRows = (results[0].data || []).filter(function (r) { return r && r.user_id; });
    profileMap = {};
    (results[1].data || []).forEach(function (p) { if (p && p.id) profileMap[p.id] = p; });
    renderStats();
    renderList();
  }

  A.register('admin-admins', async function initAdmins() {
    var view = A.view();
    view.innerHTML = A.loading('Loading administrators\u2026');

    try {
      await loadAdmins();
    } catch (err) {
      view.innerHTML = A.pageHead('Admin \u00b7 Access', 'Administrators', 'Manage who can access the admin area.') +
        '<div class="lms-alert lms-alert-error" role="alert">Could not load administrators: ' + esc(A.parseError(err)) + '</div>';
      return;
    }

    view.innerHTML = A.pageHead('Admin \u00b7 Access', 'Administrators',
        'Administrators can manage courses, chapters, lessons, materials, students, payments, certificates and other administrators. New admins must already have a registered account.') +
      '<div class="lms-stats" data-admin-summary style="margin-bottom:1.25rem"></div>' +
      '<div class="lms-card" style="margin-bottom:1.25rem">' +
        '<div class="lms-card-head"><div><h2>Add an administrator</h2><p>Grant admin access to an existing account by its email address.</p></div></div>' +
        '<div data-add-admin-alert></div>' +
        '<form id="add-admin-form" class="lms-video-attach-row" novalidate>' +
          '<input class="input" id="add-admin-email" type="email" placeholder="name@example.com" autocomplete="off" spellcheck="false" aria-label="Email of registered account" style="flex:1 1 260px">' +
          '<button type="submit" class="btn btn-primary" data-add-admin>Add admin</button>' +
        '</form>' +
        '<p class="lms-form-note" style="margin-top:.7rem">The person must have signed up on Oltrix Learn already. They will see the admin area the next time they sign in (or straight away if already signed in).</p>' +
      '</div>' +
      '<div class="lms-card">' +
        '<div class="lms-card-head"><div><h2>Current administrators</h2><p>Only administrators can grant or revoke admin access. You cannot remove your own access.</p></div></div>' +
        '<div data-admin-list></div>' +
      '</div>';

    renderStats();
    renderList();

    var form = view.querySelector('#add-admin-form');
    form.addEventListener('submit', function (e) { e.preventDefault(); addAdmin(); });

    if (!view.dataset.adminsBound) {
      view.dataset.adminsBound = '1';
      view.addEventListener('click', function (e) {
        var t = e.target;
        if (!t || !t.closest) return;
        var btn = t.closest('[data-remove-admin]');
        if (!btn) return;
        removeAdmin(btn.getAttribute('data-remove-admin'), btn).catch(function (err) {
          LMS.toast('Could not remove the administrator: ' + friendlyError(err), 'error');
        });
      });
    }
  });
})();
