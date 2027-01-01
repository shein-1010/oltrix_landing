/* ============================================================================
   Oltrix Education LMS - admin: certificate applications
   Lists every end-of-course certificate application, lets admins update its
   status / internal note and email the student. Requires admin-core.js.
   ========================================================================== */
(function () {
  'use strict';

  var A = window.LMS_ADMIN;
  if (!A) return;

  var certRows = [];
  var certCourses = [];
  var certProfiles = {};
  var certStatus = '';
  var certCourse = '';
  var certSearch = '';

  var STATUS_OPTIONS = [
    { value: 'pending', label: 'Pending' },
    { value: 'processing', label: 'Processing' },
    { value: 'sent', label: 'Sent' },
    { value: 'rejected', label: 'Rejected' }
  ];

  function esc(v) { return A.esc(v); }

  function fmtDate(value) {
    if (!value) return '-';
    var d = new Date(value);
    if (isNaN(d.getTime())) return '-';
    return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  }

  function statusOptionLabel(value) {
    for (var i = 0; i < STATUS_OPTIONS.length; i++) if (STATUS_OPTIONS[i].value === value) return STATUS_OPTIONS[i].label;
    return value || 'pending';
  }

  function statusBadgeClass(status) {
    if (status === 'sent') return 'is-success';
    if (status === 'rejected') return 'is-danger';
    if (status === 'processing') return 'is-warn';
    return 'is-neutral';
  }

  function courseTitle(id) {
    for (var i = 0; i < certCourses.length; i++) if (certCourses[i].id === id) return certCourses[i].title;
    return 'Unknown course';
  }

  function accountEmail(row) {
    var p = certProfiles[row.user_id];
    return p ? (p.email || '') : '';
  }

  function emailAlertHtml(row) {
    if (row.email_sent) return '<span class="lms-badge is-success">Admin notified</span>';
    if (row.email_error === 'email_not_configured') {
      return '<span class="lms-badge is-warn">Email not configured</span>' +
        '<div class="lms-small lms-muted" style="margin-top:.25rem">Check this page manually.</div>';
    }
    if (row.email_error) {
      return '<span class="lms-badge is-danger">Email failed</span>' +
        '<div class="lms-small lms-muted" style="margin-top:.25rem;overflow-wrap:anywhere">' + esc(row.email_error) + '</div>';
    }
    return '<span class="lms-badge is-neutral">Not sent</span>';
  }

  function updateSummary() {
    var host = A.view().querySelector('[data-cert-summary]');
    if (!host) return;
    var pending = 0, sent = 0;
    certRows.forEach(function (r) {
      if (r.status === 'pending' || r.status === 'processing') pending++;
      if (r.status === 'sent') sent++;
    });
    host.innerHTML =
      A.statCard('Applications', String(certRows.length), 'All certificate requests') +
      A.statCard('To do', String(pending), 'Pending or processing') +
      A.statCard('Sent', String(sent), 'Certificate marked as sent');
  }

  function renderList() {
    var body = A.view().querySelector('[data-cert-list]');
    if (!body) return;
    var q = certSearch.trim().toLowerCase();
    var rows = certRows.filter(function (r) {
      if (certStatus && r.status !== certStatus) return false;
      if (certCourse && r.course_id !== certCourse) return false;
      if (q) {
        var hay = [r.full_name, r.email, r.mobile, accountEmail(r), courseTitle(r.course_id)].join(' ').toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });

    if (!rows.length) {
      body.innerHTML = certRows.length
        ? LMS.emptyState({ title: 'No matching applications', text: 'Try clearing the filters or search.' })
        : LMS.emptyState({
            title: 'No certificate applications yet',
            text: 'When a student completes every chapter of a course and applies for a certificate, the application appears here.'
          });
      return;
    }

    body.innerHTML = '<div class="lms-table-wrap"><table class="lms-table" style="min-width:1180px">' +
      '<thead><tr><th>Applied</th><th>Student</th><th>Certificate details</th><th>Course</th><th>Status</th><th>Admin email</th><th>Actions</th></tr></thead>' +
      '<tbody>' + rows.map(function (r) {
        var account = accountEmail(r);
        var mailto = 'mailto:' + encodeURIComponent(r.email) +
          '?subject=' + encodeURIComponent('Your ' + courseTitle(r.course_id) + ' certificate - Oltrix Education') +
          '&body=' + encodeURIComponent('Hello ' + r.full_name + ',\n\nCongratulations on completing ' + courseTitle(r.course_id) + '!\n\nPlease find your certificate attached.\n\nRegards,\nOltrix Education');
        return '<tr>' +
          '<td class="lms-nowrap">' + esc(fmtDate(r.created_at)) + '</td>' +
          '<td><div class="lms-two-line"><strong>' + esc(r.full_name) + '</strong><span>' + esc(account || 'Account email unavailable') + '</span></div></td>' +
          '<td><div class="lms-two-line"><strong>' + esc(r.email) + '</strong><span>' + esc(r.mobile) + '</span></div></td>' +
          '<td>' + esc(courseTitle(r.course_id)) + '</td>' +
          '<td><span class="lms-badge ' + statusBadgeClass(r.status) + '">' + esc(statusOptionLabel(r.status)) + '</span></td>' +
          '<td>' + emailAlertHtml(r) + '</td>' +
          '<td><div class="lms-table-actions">' +
            '<select class="select lms-select-inline" data-cert-status="' + esc(r.id) + '" aria-label="Certificate status for ' + esc(r.full_name) + '">' +
              STATUS_OPTIONS.map(function (o) {
                return '<option value="' + o.value + '"' + (o.value === r.status ? ' selected' : '') + '>' + o.label + '</option>';
              }).join('') +
            '</select>' +
            '<button type="button" class="btn btn-ghost btn-sm" data-cert-note="' + esc(r.id) + '">Details / note</button>' +
            '<a class="btn btn-ghost btn-sm" href="' + esc(mailto) + '">Email student</a>' +
          '</div></td>' +
          '</tr>';
      }).join('') + '</tbody></table></div>';
  }

  function findRow(id) {
    for (var i = 0; i < certRows.length; i++) if (certRows[i].id === id) return certRows[i];
    return null;
  }

  async function changeStatus(id, status) {
    var row = findRow(id);
    if (!row || !status || row.status === status) return;
    var upd = await A.sb().from('certificate_applications').update({ status: status }).eq('id', id);
    if (upd.error) {
      LMS.toast('Could not update the status: ' + upd.error.message, 'error');
      renderList();
      return;
    }
    row.status = status;
    LMS.toast('Status updated to ' + statusOptionLabel(status) + '.', 'success');
    updateSummary();
    renderList();
  }

  function openDetailsModal(row) {
    var account = accountEmail(row);
    var mailto = 'mailto:' + encodeURIComponent(row.email) +
      '?subject=' + encodeURIComponent('Your ' + courseTitle(row.course_id) + ' certificate - Oltrix Education');
    var modal = LMS.openModal({
      title: 'Certificate application',
      bodyHtml:
        '<div data-modal-alert></div>' +
        '<dl class="lms-kv">' +
          '<dt>Student</dt><dd>' + esc(row.full_name) + '</dd>' +
          '<dt>Account email</dt><dd>' + esc(account || '-') + '</dd>' +
          '<dt>Certificate email</dt><dd>' + esc(row.email) + '</dd>' +
          '<dt>Mobile</dt><dd>' + esc(row.mobile) + '</dd>' +
          '<dt>Course</dt><dd>' + esc(courseTitle(row.course_id)) + '</dd>' +
          '<dt>Applied on</dt><dd>' + esc(fmtDate(row.created_at)) + '</dd>' +
          '<dt>Admin email</dt><dd>' + (row.email_sent ? 'Sent to admin@oltrix.in' : esc(row.email_error || 'Not sent')) + '</dd>' +
        '</dl>' +
        '<form id="cert-note-form" class="lms-form-section" novalidate>' +
          '<h3>Update application</h3>' +
          '<div class="form-grid">' +
            '<div class="field">' +
              '<label for="cert-modal-status">Status</label>' +
              '<select class="select" id="cert-modal-status" name="status">' +
                STATUS_OPTIONS.map(function (o) {
                  return '<option value="' + o.value + '"' + (o.value === row.status ? ' selected' : '') + '>' + o.label + '</option>';
                }).join('') +
              '</select>' +
            '</div>' +
            '<div class="field field-full">' +
              '<label for="cert-modal-note">Internal note</label>' +
              '<textarea class="textarea" id="cert-modal-note" name="admin_note" rows="3" maxlength="1000" placeholder="Visible to admins only.">' + esc(row.admin_note || '') + '</textarea>' +
            '</div>' +
          '</div>' +
          '<div class="lms-modal-actions">' +
            '<a class="btn btn-ghost" href="' + esc(mailto) + '">Email student</a>' +
            '<button type="button" class="btn btn-ghost" data-modal-close>Cancel</button>' +
            '<button type="submit" class="btn btn-primary" id="cert-note-save">Save</button>' +
          '</div>' +
        '</form>'
    });

    var form = modal.el.querySelector('#cert-note-form');
    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      A.modalAlert(modal, '', '');
      var payload = {
        status: form.querySelector('#cert-modal-status').value,
        admin_note: form.querySelector('#cert-modal-note').value.trim().slice(0, 1000)
      };
      var saveBtn = form.querySelector('#cert-note-save');
      var restore = LMS.setBusy(saveBtn, true, 'Saving\u2026');
      var upd = await A.sb().from('certificate_applications').update(payload).eq('id', row.id);
      if (upd.error) {
        restore();
        A.modalAlert(modal, 'error', A.parseError(upd.error));
        return;
      }
      row.status = payload.status;
      row.admin_note = payload.admin_note;
      modal.close();
      LMS.toast('Application updated.', 'success');
      updateSummary();
      renderList();
    });
  }

  A.register('admin-certificates', async function initCertificates() {
    var view = A.view();
    view.innerHTML = A.loading('Loading certificate applications\u2026');

    try {
      var results = await Promise.all([
        A.sb().from('certificate_applications').select('*').order('created_at', { ascending: false }).limit(2000),
        A.fetchCourses(),
        A.sb().from('profiles').select('id, full_name, email')
      ]);
      if (results[0].error) throw results[0].error;
      if (results[1].error) throw results[1].error;
      if (results[2].error) throw results[2].error;
      certRows = results[0].data || [];
      certCourses = results[1] || [];
      certProfiles = {};
      (results[2].data || []).forEach(function (p) { certProfiles[p.id] = p; });
    } catch (err) {
      view.innerHTML = A.pageHead('Admin', 'Certificates', 'Certificate applications from students who completed a course.') +
        '<div class="lms-alert lms-alert-error" role="alert">Could not load certificate applications: ' + esc(A.parseError(err)) + '</div>';
      return;
    }

    view.innerHTML = A.pageHead('Admin', 'Certificates', 'Students who completed a course and applied for a certificate. Email each certificate within 3 days of the application.') +
      '<div class="lms-stats" data-cert-summary style="margin-bottom:1.25rem"></div>' +
      '<div class="lms-card">' +
        '<div class="lms-toolbar">' +
          '<div class="field">' +
            '<label for="cert-search">Search applications</label>' +
            '<input class="input" id="cert-search" type="search" placeholder="Name, email, mobile or course" autocomplete="off">' +
          '</div>' +
          '<div class="field">' +
            '<label for="cert-filter-status">Status</label>' +
            '<select class="select" id="cert-filter-status">' +
              '<option value="">All statuses</option>' +
              STATUS_OPTIONS.map(function (o) { return '<option value="' + o.value + '">' + o.label + '</option>'; }).join('') +
            '</select>' +
          '</div>' +
          '<div class="field">' +
            '<label for="cert-filter-course">Course</label>' +
            '<select class="select" id="cert-filter-course"><option value="">All courses</option>' +
              certCourses.map(function (c) { return '<option value="' + esc(c.id) + '">' + esc(c.title) + '</option>'; }).join('') +
            '</select>' +
          '</div>' +
        '</div>' +
        '<div data-cert-list></div>' +
      '</div>';

    updateSummary();
    renderList();

    view.querySelector('#cert-search').addEventListener('input', function (e) { certSearch = e.target.value; renderList(); });
    view.querySelector('#cert-filter-status').addEventListener('change', function (e) { certStatus = e.target.value; renderList(); });
    view.querySelector('#cert-filter-course').addEventListener('change', function (e) { certCourse = e.target.value; renderList(); });

    if (!view.dataset.adminBound) {
      view.dataset.adminBound = '1';
      view.addEventListener('change', function (e) {
        var sel = e.target.closest && e.target.closest('[data-cert-status]');
        if (!sel) return;
        sel.disabled = true;
        changeStatus(sel.getAttribute('data-cert-status'), sel.value).catch(function (err) {
          sel.disabled = false;
          LMS.toast('Could not update the status: ' + A.parseError(err), 'error');
        });
      });
      view.addEventListener('click', function (e) {
        var t = e.target;
        if (!t || !t.closest) return;
        var btn = t.closest('[data-cert-note]');
        if (!btn) return;
        var row = findRow(btn.getAttribute('data-cert-note'));
        if (row) openDetailsModal(row);
      });
    }
  });
})();
