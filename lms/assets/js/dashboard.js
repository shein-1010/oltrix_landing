/* ============================================================================
   Oltrix Education LMS - student dashboard pages
   <body data-lms-page="dashboard|dashboard-courses|dashboard-progress|profile|payment-history">
   Every page is guarded: signed-out visitors are sent to /login?next=...
   ========================================================================== */
(function () {
  'use strict';

  var PAGE = document.body.getAttribute('data-lms-page') || '';
  var SIDE_ACTIVE = {
    'dashboard': 'overview',
    'dashboard-courses': 'courses',
    'dashboard-progress': 'progress',
    'profile': 'profile',
    'payment-history': 'payments'
  };

  if (window.OltrixLayout) {
    OltrixLayout.mount({ active: '', side: 'student', sideActive: SIDE_ACTIVE[PAGE] || 'overview' });
  }

  var view = document.getElementById('lms-view');
  var user = null;

  function esc(v) { return LMS.esc(v); }
  function sb() { return LMS.sb(); }

  function badge(status, label) {
    var map = {
      paid: ['is-success', 'Paid'],
      pending: ['is-warn', 'Confirming'],
      created: ['is-neutral', 'Payment started'],
      failed: ['is-danger', 'Failed'],
      cancelled: ['is-neutral', 'Cancelled'],
      refunded: ['is-info', 'Refunded']
    };
    var item = map[status] || ['is-neutral', status || 'Unknown'];
    return '<span class="lms-badge ' + item[0] + '">' + esc(label || item[1]) + '</span>';
  }

  function progressBar(pct, extraClass) {
    var value = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
    return '<div class="lms-progress' + (extraClass ? ' ' + extraClass : '') + '" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + value + '"><span style="width:' + value + '%"></span></div>';
  }

  function statCard(label, value, note) {
    return '' +
      '<div class="lms-stat">' +
        '<span class="lms-stat-label">' + esc(label) + '</span>' +
        '<span class="lms-stat-value">' + esc(value) + '</span>' +
        (note ? '<span class="lms-stat-note">' + esc(note) + '</span>' : '') +
      '</div>';
  }

  function pageHead(eyebrow, title, text, rightHtml) {
    return '' +
      '<div class="lms-page-head">' +
        '<div class="lms-page-head-row">' +
          '<div>' +
            '<span class="lms-eyebrow">' + esc(eyebrow) + '</span>' +
            '<h1>' + esc(title) + '</h1>' +
            '<p>' + esc(text) + '</p>' +
          '</div>' +
          (rightHtml || '') +
        '</div>' +
      '</div>';
  }

  function greetingWord() {
    var h = new Date().getHours();
    if (h < 12) return 'Good morning';
    if (h < 17) return 'Good afternoon';
    return 'Good evening';
  }

  function thumbHtml(course) {
    var img = LMS.safeImageUrl(course.thumbnail_url);
    var badge = course.enrolled ? 'Enrolled' : (course.level || '');
    return '' +
      '<div class="lms-course-thumb">' +
        '<div class="lms-thumb-fallback"><span>Oltrix Education</span><strong>' + esc(course.title || 'Course') + '</strong></div>' +
        (img ? '<img src="' + esc(img) + '" alt="" loading="lazy" onerror="this.remove()">' : '') +
        (badge ? '<span class="lms-badge">' + esc(badge) + '</span>' : '') +
      '</div>';
  }

  function learnHref(course, lessonId) {
    var href = '/learn/?course=' + encodeURIComponent(course.slug || '');
    if (lessonId) href += '&lesson=' + encodeURIComponent(lessonId);
    return href;
  }

  function lastLessonId(course) {
    return course.last_lesson_id || '';
  }

  function cleanUrl() {
    try {
      var url = new URL(window.location.href);
      ['purchase', 'course'].forEach(function (k) { url.searchParams.delete(k); });
      window.history.replaceState({}, '', url.pathname + (url.search ? url.search : '') + url.hash);
    } catch (e) { /* ignore */ }
  }

  /* ====================================================================== */
  /* OVERVIEW                                                               */
  /* ====================================================================== */
  async function loadOverview() {
    view.innerHTML = LMS.loadingBlock('Loading your dashboard\u2026');

    var sbClient = sb();
    var profilePromise = sbClient.from('profiles').select('full_name, email, created_at').eq('id', user.id).maybeSingle();
    var paymentsPromise = sbClient
      .from('payments')
      .select('id, status, amount_paise, created_at, paid_at, method, course_id')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(6);

    var results = await Promise.all([
      LMS.rpc('get_my_learning'),
      paymentsPromise,
      profilePromise,
      LMS.isAdmin(user.id)
    ]);
    var courses = Array.isArray(results[0]) ? results[0] : [];
    var paymentsRes = results[1];
    var profileRes = results[2];
    var admin = !!results[3];

    var payments = (paymentsRes && !paymentsRes.error && Array.isArray(paymentsRes.data)) ? paymentsRes.data : [];
    var profile = (profileRes && !profileRes.error && profileRes.data) ? profileRes.data : null;

    var openPayments = payments.filter(function (p) {
      if (p.status !== 'created' && p.status !== 'pending') return false;
      var age = Date.now() - new Date(p.created_at).getTime();
      return age >= 0 && age < 24 * 60 * 60 * 1000;
    });
    var recentPayments = payments.slice(0, 4);

    // Course titles for payments (the embedded join can be empty for
    // unpublished courses, so we fetch them separately and degrade gracefully).
    var courseIds = [];
    payments.forEach(function (p) { if (p.course_id && courseIds.indexOf(p.course_id) === -1) courseIds.push(p.course_id); });
    var courseMap = {};
    if (courseIds.length) {
      var cRes = await sbClient.from('courses').select('id, slug, title').in('id', courseIds);
      if (!cRes.error && Array.isArray(cRes.data)) {
        cRes.data.forEach(function (c) { courseMap[c.id] = c; });
      }
    }

    // ---- purchase result alerts -------------------------------------------
    var alerts = '';
    var buyState = LMS.param('purchase');
    var boughtSlug = LMS.param('course');
    if (buyState === 'success' || (buyState === 'pending' && courses.some(function (c) { return c.slug === boughtSlug; }))) {
      var bought = null;
      courses.forEach(function (c) { if (c.slug === boughtSlug) bought = c; });
      alerts += '<div class="lms-alert lms-alert-success" role="status">' +
        '<span><strong>Payment successful!</strong> ' + (bought ? 'You are now enrolled in ' + esc(bought.title) + '.' : 'Your course is now available in My Courses.') + '</span></div>';
    } else if (buyState === 'pending') {
      alerts += '<div class="lms-alert lms-alert-warn" role="status">' +
        '<span><strong>Payment received.</strong> Razorpay is still confirming it \u2013 this usually takes a few seconds. Refresh this page in a moment and the course will appear in My Courses.</span></div>';
    } else if (buyState === 'failed') {
      alerts += '<div class="lms-alert lms-alert-error" role="alert"><span><strong>Payment failed.</strong> No money was captured. You can try again from the course page.</span></div>';
    }
    if (buyState) cleanUrl();

    // Incomplete / pending payments
    openPayments.forEach(function (p) {
      var c = courseMap[p.course_id];
      if (!c) return;
      if (p.status === 'created') {
        alerts += '<div class="lms-alert lms-alert-info" role="status">' +
          '<span style="flex:1"><strong>Payment not finished.</strong> You started a payment for ' + esc(c.title) + ' but did not complete it.' +
          ' <button type="button" class="btn btn-primary btn-sm" data-resume-payment="' + esc(c.slug) + '" style="margin-left:.35rem">Complete payment</button></span></div>';
      } else {
        alerts += '<div class="lms-alert lms-alert-warn" role="status"><span><strong>Payment being confirmed.</strong> We are confirming your payment for ' + esc(c.title) + '. Access unlocks automatically once it is captured.</span></div>';
      }
    });

    // ---- header + stats ---------------------------------------------------
    var displayName = (profile && profile.full_name) ? profile.full_name : LMS.displayName(user);
    var firstName = String(displayName).trim().split(/\s+/)[0] || 'there';

    var totalCourses = courses.length;
    var completedCourses = courses.filter(function (c) { return Number(c.total_lessons) > 0 && Number(c.progress_pct) >= 100; }).length;
    var lessonsCompleted = 0;
    var totalLessons = 0;
    courses.forEach(function (c) {
      lessonsCompleted += Number(c.completed_lessons) || 0;
      totalLessons += Number(c.total_lessons) || 0;
    });
    var overallPct = totalLessons > 0 ? Math.round((100 * lessonsCompleted) / totalLessons) : 0;

    var html = '';
    if (admin) {
      html += '<div class="lms-impersonate"><span><strong>Administrator view</strong> \u00b7 You are viewing the student dashboard.</span><a class="btn btn-sm" href="/admin/">Open admin dashboard</a></div>';
    }
    html += pageHead('Student dashboard', greetingWord() + ', ' + firstName, 'Welcome back to Oltrix Education. Pick up where you left off or explore your progress.');
    html += alerts;

    html += '<div class="lms-stats">' +
      statCard('Courses enrolled', String(totalCourses), completedCourses ? completedCourses + ' completed' : 'Keep going at your own pace') +
      statCard('Lessons completed', String(lessonsCompleted), totalLessons ? 'of ' + totalLessons + ' lessons' : 'No lessons available yet') +
      statCard('Overall progress', overallPct + '%', 'Across all your enrolled courses') +
      '</div>';

    // ---- continue learning ------------------------------------------------
    html += '<div class="lms-card">' +
      '<div class="lms-card-head"><div><h2>Continue learning</h2><p>Jump straight back into your most recent course.</p></div></div>';
    if (!courses.length) {
      html += LMS.emptyState({
        title: 'You have not enrolled in a course yet',
        text: 'Browse our self-paced online courses and start learning today.',
        actionHtml: '<a class="btn btn-primary" href="/courses#online-courses">Browse online courses</a>'
      });
    } else {
      var latest = courses[0];
      var latestPct = Math.round(Number(latest.progress_pct) || 0);
      html += '' +
        '<div class="lms-recent-item" style="padding:1rem;gap:1.1rem;flex-wrap:wrap">' +
          '<div class="lms-recent-info" style="flex:1 1 240px">' +
            '<span class="lms-eyebrow" style="margin-bottom:.2rem">' + (latestPct >= 100 ? 'Course completed' : (latestPct > 0 ? 'In progress' : 'Not started')) + '</span>' +
            '<strong style="font-size:1.05rem;white-space:normal">' + esc(latest.title) + '</strong>' +
            '<span style="white-space:normal;margin-top:.2rem">' + (latest.last_lesson_title ? 'Last lesson: ' + esc(latest.last_lesson_title) : (Number(latest.total_lessons) || 0) + ' lessons \u00b7 ' + (latest.duration_label ? esc(latest.duration_label) : 'Self-paced')) + '</span>' +
            '<div style="margin-top:.7rem;max-width:340px">' +
              '<div class="lms-progress-row"><span>' + (Number(latest.completed_lessons) || 0) + ' of ' + (Number(latest.total_lessons) || 0) + ' lessons</span><strong>' + latestPct + '%</strong></div>' +
              progressBar(latestPct, latestPct >= 100 ? 'is-done' : '') +
            '</div>' +
          '</div>' +
          '<a class="btn btn-primary" href="' + learnHref(latest, lastLessonId(latest)) + '">' + (latestPct > 0 && latestPct < 100 ? 'Continue learning' : (latestPct >= 100 ? 'Review course' : 'Start learning')) + '</a>' +
        '</div>';

      if (courses.length > 1) {
        var others = courses.slice(1, 4).map(function (c) {
          var pct = Math.round(Number(c.progress_pct) || 0);
          return '' +
            '<div class="lms-recent-item">' +
              '<div class="lms-recent-info"><strong>' + esc(c.title) + '</strong><span>' + (Number(c.completed_lessons) || 0) + ' of ' + (Number(c.total_lessons) || 0) + ' lessons completed</span></div>' +
              '<div class="lms-recent-bar">' + progressBar(pct, pct >= 100 ? 'is-done' : '') + '</div>' +
              '<a class="btn btn-ghost btn-sm" href="' + learnHref(c, lastLessonId(c)) + '">Open</a>' +
            '</div>';
        }).join('');
        html += '<div class="lms-recent" style="margin-top:.85rem">' + others + '</div>';
      }
      html += '<div class="lms-section-cta"><p>See all your courses, progress and downloads in one place.</p><a class="btn btn-ghost btn-sm" href="/dashboard/courses/">Go to My Courses</a></div>';
    }
    html += '</div>';

    // ---- recent payments --------------------------------------------------
    html += '<div class="lms-card">' +
      '<div class="lms-card-head"><div><h2>Recent payments</h2><p>Your latest transactions and their status.</p></div><a class="btn btn-ghost btn-sm" href="/payment-history/">View all</a></div>';
    if (!recentPayments.length) {
      html += '<p class="lms-muted" style="margin:0;font-size:.9rem">No payments yet. When you buy a course, the transaction will appear here.</p>';
    } else {
      html += '<div class="lms-table-wrap"><table class="lms-table" style="min-width:520px"><thead><tr><th>Date</th><th>Course</th><th>Amount</th><th>Status</th></tr></thead><tbody>' +
        recentPayments.map(function (p) {
          var c = courseMap[p.course_id];
          return '<tr>' +
            '<td class="is-muted">' + esc(LMS.formatDate(p.created_at)) + '</td>' +
            '<td>' + (c ? esc(c.title) : '<span class="is-muted">Course</span>') + '</td>' +
            '<td class="lms-nowrap">' + esc(LMS.money(p.amount_paise)) + '</td>' +
            '<td>' + badge(p.status) + '</td>' +
            '</tr>';
        }).join('') +
        '</tbody></table></div>';
    }
    html += '</div>';

    view.innerHTML = html;

    // Sidebar name (in case the profile changed since chrome init)
    document.querySelectorAll('[data-side-name]').forEach(function (el) { el.textContent = displayName; });
  }

  /* ====================================================================== */
  /* MY COURSES                                                             */
  /* ====================================================================== */
  async function loadMyCourses() {
    view.innerHTML = LMS.loadingBlock('Loading your courses\u2026');
    var courses;
    try {
      courses = await LMS.rpc('get_my_learning');
    } catch (err) {
      view.innerHTML = pageHead('My Courses', 'My Courses', 'Courses you have purchased and can learn right now.') +
        '<div class="lms-alert lms-alert-error" role="alert">We could not load your courses right now. Please refresh the page and try again.</div>';
      return;
    }
    courses = Array.isArray(courses) ? courses : [];

    var html = pageHead('My Courses', 'My Courses', 'Every course you have purchased, with your live progress. Only enrolled courses appear here.',
      '<a class="btn btn-ghost" href="/courses#online-courses">Browse courses</a>');

    if (!courses.length) {
      html += LMS.emptyState({
        title: 'No courses yet',
        text: 'You have not enrolled in any course. Explore our online courses and start learning at your own pace.',
        actionHtml: '<a class="btn btn-primary" href="/courses#online-courses">Browse online courses</a>'
      });
      view.innerHTML = html;
      return;
    }

    html += '<div class="lms-course-grid">' + courses.map(function (c) {
      var pct = Math.max(0, Math.min(100, Math.round(Number(c.progress_pct) || 0)));
      var total = Number(c.total_lessons) || 0;
      var done = Number(c.completed_lessons) || 0;
      var inProgress = Number(c.in_progress_lessons) || 0;
      var isDone = total > 0 && pct >= 100;
      var badgeText = c.enrolled ? 'Enrolled' : 'Enrolled';
      var thumb = thumbHtml({
        title: c.title,
        thumbnail_url: c.thumbnail_url,
        enrolled: true,
        level: isDone ? 'Completed' : 'Enrolled'
      });
      var meta = '';
      if (c.duration_label) meta += '<span class="lms-meta-pill">' + esc(c.duration_label) + '</span>';
      meta += '<span class="lms-meta-pill">' + (c.source === 'admin' ? 'Enrolled by Oltrix' : 'Purchased') + '</span>';
      if (c.enrolled_at) meta += '<span class="lms-meta-pill">Since ' + esc(LMS.formatDate(c.enrolled_at)) + '</span>';

      return '' +
        '<article class="lms-course-card">' +
          thumb +
          '<div class="lms-course-body">' +
            '<h3 class="lms-course-title"><a href="' + learnHref(c, '') + '">' + esc(c.title) + '</a></h3>' +
            '<div class="lms-course-meta">' + meta + '</div>' +
            '<div style="margin-top:.45rem">' +
              '<div class="lms-progress-row"><span>Progress</span><strong>' + pct + '%</strong></div>' +
              progressBar(pct, isDone ? 'is-done' : '') +
              '<p class="lms-form-note" style="margin:.5rem 0 0">' +
                (total > 0
                  ? done + ' of ' + total + ' lessons completed' + (inProgress ? ' \u00b7 ' + inProgress + ' in progress' : '')
                  : 'Lessons are being added to this course.') +
                (c.last_lesson_title ? '<br>Last lesson: ' + esc(c.last_lesson_title) : '') +
              '</p>' +
            '</div>' +
            '<div class="lms-course-foot">' +
              '<div class="lms-course-actions" style="flex:1">' +
                '<a class="btn btn-primary btn-sm" href="' + learnHref(c, lastLessonId(c)) + '">' +
                  (isDone ? 'Review course' : (pct > 0 ? 'Continue learning' : 'Start learning')) +
                '</a>' +
                (c.is_published ? '<a class="btn btn-ghost btn-sm" href="/course/?slug=' + encodeURIComponent(c.slug) + '">Details</a>' : '') +
              '</div>' +
            '</div>' +
          '</div>' +
        '</article>';
    }).join('') + '</div>';

    view.innerHTML = html;
  }

  /* ====================================================================== */
  /* LEARNING PROGRESS                                                      */
  /* ====================================================================== */
  async function loadProgress() {
    view.innerHTML = LMS.loadingBlock('Loading your progress\u2026');
    var courses;
    try {
      courses = await LMS.rpc('get_my_learning');
    } catch (err) {
      view.innerHTML = pageHead('Learning Progress', 'Learning Progress', 'Track how far you have come in every course.') +
        '<div class="lms-alert lms-alert-error" role="alert">We could not load your progress right now. Please refresh the page and try again.</div>';
      return;
    }
    courses = Array.isArray(courses) ? courses : [];

    var html = pageHead('Learning Progress', 'Learning Progress', 'A detailed view of your completion and recent activity in each course.');

    if (!courses.length) {
      html += LMS.emptyState({
        title: 'Nothing to track yet',
        text: 'Once you enrol in a course, your lesson-by-lesson progress will appear here.',
        actionHtml: '<a class="btn btn-primary" href="/courses#online-courses">Browse online courses</a>'
      });
      view.innerHTML = html;
      return;
    }

    var completed = 0, total = 0;
    courses.forEach(function (c) { completed += Number(c.completed_lessons) || 0; total += Number(c.total_lessons) || 0; });
    var overall = total > 0 ? Math.round((100 * completed) / total) : 0;

    html += '<div class="lms-stats">' +
      statCard('Overall completion', overall + '%', completed + ' of ' + total + ' lessons completed') +
      statCard('Courses completed', String(courses.filter(function (c) { return Number(c.total_lessons) > 0 && Number(c.progress_pct) >= 100; }).length), 'of ' + courses.length + ' enrolled courses') +
      statCard('Lessons in progress', String(courses.reduce(function (sum, c) { return sum + (Number(c.in_progress_lessons) || 0); }, 0)), 'Started but not yet completed') +
      '</div>';

    html += '<div class="lms-table-wrap"><table class="lms-table">' +
      '<thead><tr><th>Course</th><th>Completed</th><th>In progress</th><th>Progress</th><th>Last activity</th><th></th></tr></thead><tbody>' +
      courses.map(function (c) {
        var pct = Math.max(0, Math.min(100, Math.round(Number(c.progress_pct) || 0)));
        var isDone = Number(c.total_lessons) > 0 && pct >= 100;
        return '<tr>' +
          '<td><div class="lms-two-line"><strong>' + esc(c.title) + '</strong><span>' + (c.last_lesson_title ? 'Last: ' + esc(c.last_lesson_title) : (c.duration_label ? esc(c.duration_label) : 'Self-paced')) + '</span></div></td>' +
          '<td class="lms-nowrap">' + (Number(c.completed_lessons) || 0) + ' of ' + (Number(c.total_lessons) || 0) + ' lessons</td>' +
          '<td class="lms-nowrap">' + (Number(c.in_progress_lessons) || 0) + '</td>' +
          '<td style="min-width:150px"><div class="lms-progress-row"><span>' + pct + '%</span></div>' + progressBar(pct, isDone ? 'is-done' : '') + '</td>' +
          '<td class="is-muted lms-nowrap">' + esc(LMS.formatDate(c.last_accessed_at || c.enrolled_at)) + '</td>' +
          '<td><a class="btn btn-primary btn-sm" href="' + learnHref(c, lastLessonId(c)) + '">' + (pct > 0 ? 'Continue' : 'Start') + '</a></td>' +
          '</tr>';
      }).join('') +
      '</tbody></table></div>';

    html += '<p class="lms-form-note" style="margin-top:1rem">Progress is saved automatically as you watch each lesson. Mark a lesson as completed from the learning page to keep your percentage accurate.</p>';

    view.innerHTML = html;
  }

  /* ====================================================================== */
  /* PROFILE                                                                */
  /* ====================================================================== */
  async function loadProfile() {
    view.innerHTML = LMS.loadingBlock('Loading your profile\u2026');
    var sbClient = sb();
    var res = await sbClient.from('profiles').select('id, full_name, email, created_at, updated_at').eq('id', user.id).maybeSingle();
    var profile = (!res.error && res.data) ? res.data : null;
    var fullName = (profile && profile.full_name) ? profile.full_name : (user.user_metadata && user.user_metadata.full_name) || '';
    var email = (profile && profile.email) || user.email || '';
    var memberSince = profile && profile.created_at ? profile.created_at : user.created_at;

    var unverified = !user.email_confirmed_at;

    var html = pageHead('My Profile', 'My Profile', 'Manage your name, sign-in email and password.');

    html += '<div class="lms-card">' +
      '<div class="lms-card-head"><div><h2>Personal details</h2><p>Your name appears on your dashboard and course activity.</p></div></div>' +
      '<div id="profile-alert"></div>' +
      '<form id="profile-form" class="form-grid" novalidate>' +
        '<div class="field">' +
          '<label for="profile-name">Full name</label>' +
          '<input class="input" id="profile-name" name="full_name" type="text" autocomplete="name" maxlength="120" required value="' + esc(fullName) + '">' +
        '</div>' +
        '<div class="field">' +
          '<label for="profile-email">Email address</label>' +
          '<input class="input" id="profile-email" type="email" value="' + esc(email) + '" disabled aria-describedby="profile-email-hint">' +
          '<span class="hint" id="profile-email-hint">This is the email you sign in with. Contact us if you need to change it.</span>' +
        '</div>' +
        '<div class="field field-full">' +
          '<span class="hint">' + (memberSince ? 'Member since ' + esc(LMS.formatDate(memberSince)) : '') + '</span>' +
        '</div>' +
        '<div class="field-full"><button class="btn btn-primary" type="submit">Save changes</button></div>' +
      '</form>' +
      '</div>';

    html += '<div class="lms-card">' +
      '<div class="lms-card-head"><div><h2>Change password</h2><p>Choose a new password for your account. You will stay signed in on this device.</p></div></div>' +
      '<div id="password-alert"></div>' +
      '<form id="password-form" class="form-grid" novalidate>' +
        '<div class="field">' +
          '<label for="new-password">New password</label>' +
          '<div class="lms-pw-wrap">' +
            '<input class="input" id="new-password" name="new_password" type="password" autocomplete="new-password" minlength="8" placeholder="At least 8 characters" required>' +
            '<button type="button" class="lms-pw-toggle" data-pw-toggle="new-password" aria-label="Show password" aria-pressed="false">Show</button>' +
          '</div>' +
        '</div>' +
        '<div class="field">' +
          '<label for="confirm-password">Confirm new password</label>' +
          '<div class="lms-pw-wrap">' +
            '<input class="input" id="confirm-password" name="confirm_password" type="password" autocomplete="new-password" required>' +
            '<button type="button" class="lms-pw-toggle" data-pw-toggle="confirm-password" aria-label="Show password" aria-pressed="false">Show</button>' +
          '</div>' +
        '</div>' +
        '<div class="field-full"><button class="btn btn-primary" type="submit">Update password</button></div>' +
      '</form>' +
      '</div>';

    if (unverified) {
      html += '<div class="lms-card">' +
        '<div class="lms-card-head"><div><h2>Email verification</h2><p>Your email address is not verified yet.</p></div></div>' +
        '<div class="lms-alert lms-alert-warn" role="status" style="align-items:center">' +
          '<span style="flex:1">Please verify <strong>' + esc(email) + '</strong> using the link we emailed you. If you can\u2019t find it, we can send a new one.</span>' +
          '<button type="button" class="btn btn-ghost btn-sm" id="resend-verify">Resend email</button>' +
        '</div>' +
      '</div>';
    }

    view.innerHTML = html;

    /* ---- password visibility toggles work via the delegated handler in auth.js,
            but dashboard pages don't load auth.js - bind locally. ---- */
    view.querySelectorAll('[data-pw-toggle]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var input = document.getElementById(btn.getAttribute('data-pw-toggle'));
        if (!input) return;
        var show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        btn.textContent = show ? 'Hide' : 'Show';
        btn.setAttribute('aria-pressed', String(show));
      });
    });

    /* ---- profile form ---- */
    var profileForm = document.getElementById('profile-form');
    var profileAlert = document.getElementById('profile-alert');
    profileForm.addEventListener('submit', async function (e) {
      e.preventDefault();
      if (profileAlert) profileAlert.innerHTML = '';
      var nameInput = document.getElementById('profile-name');
      var newName = nameInput.value.trim().replace(/\s+/g, ' ');
      if (newName.length < 2) {
        LMS.setFieldError(nameInput, 'Please enter your full name (at least 2 characters).');
        nameInput.focus();
        return;
      }
      if (newName.length > 120) {
        LMS.setFieldError(nameInput, 'Name is too long (maximum 120 characters).');
        nameInput.focus();
        return;
      }
      LMS.setFieldError(nameInput, '');
      var btn = profileForm.querySelector('button[type="submit"]');
      var restore = LMS.setBusy(btn, true, 'Saving\u2026');
      try {
        var up = await sb().from('profiles').update({ full_name: newName }).eq('id', user.id).select('id, full_name').maybeSingle();
        if (up.error) throw up.error;
        // Keep auth metadata in sync so the header shows the new name too.
        try { await sb().auth.updateUser({ data: { full_name: newName } }); } catch (e2) { /* non-fatal */ }
        document.querySelectorAll('[data-side-name]').forEach(function (el) { el.textContent = newName; });
        document.querySelectorAll('[data-side-avatar]').forEach(function (el) { el.textContent = LMS.initials(newName); });
        if (profileAlert) profileAlert.innerHTML = '<div class="lms-alert lms-alert-success" role="status">Your profile has been updated.</div>';
        LMS.toast('Profile updated.', 'success');
      } catch (err) {
        if (profileAlert) profileAlert.innerHTML = '<div class="lms-alert lms-alert-error" role="alert">' + esc(LMS.messageOf(err)) + '</div>';
      } finally { restore(); }
    });

    /* ---- password form ---- */
    var passwordForm = document.getElementById('password-form');
    var passwordAlert = document.getElementById('password-alert');
    passwordForm.addEventListener('submit', async function (e) {
      e.preventDefault();
      if (passwordAlert) passwordAlert.innerHTML = '';
      var pw = document.getElementById('new-password');
      var confirm = document.getElementById('confirm-password');
      if (pw.value.length < 8) {
        LMS.setFieldError(pw, 'Use at least 8 characters.');
        pw.focus();
        return;
      }
      LMS.setFieldError(pw, '');
      if (confirm.value !== pw.value) {
        LMS.setFieldError(confirm, 'Passwords do not match.');
        confirm.focus();
        return;
      }
      LMS.setFieldError(confirm, '');
      var btn = passwordForm.querySelector('button[type="submit"]');
      var restore = LMS.setBusy(btn, true, 'Updating\u2026');
      try {
        var up = await sb().auth.updateUser({ password: pw.value });
        if (up.error) throw up.error;
        pw.value = '';
        confirm.value = '';
        if (passwordAlert) passwordAlert.innerHTML = '<div class="lms-alert lms-alert-success" role="status">Your password has been updated.</div>';
        LMS.toast('Password updated.', 'success');
      } catch (err) {
        var msg = LMS.messageOf(err);
        var low = msg.toLowerCase();
        if (low.indexOf('different from') !== -1 || low.indexOf('same password') !== -1) {
          msg = 'Please choose a password that is different from your current one.';
        } else if (low.indexOf('at least') !== -1) {
          msg = 'Password must be at least 8 characters long.';
        }
        if (passwordAlert) passwordAlert.innerHTML = '<div class="lms-alert lms-alert-error" role="alert">' + esc(msg) + '</div>';
      } finally { restore(); }
    });

    var resendBtn = document.getElementById('resend-verify');
    if (resendBtn) {
      resendBtn.addEventListener('click', async function () {
        var restore = LMS.setBusy(resendBtn, true, 'Sending\u2026');
        try {
          var r = await sb().auth.resend({
            type: 'signup', email: email,
            options: { emailRedirectTo: window.location.origin + '/auth/callback/?next=' + encodeURIComponent('/dashboard/') }
          });
          if (r.error) throw r.error;
          LMS.toast('Verification email sent. Please check your inbox.', 'success');
        } catch (err) {
          LMS.toast(LMS.messageOf(err), 'error');
        } finally { restore(); }
      });
    }
  }

  /* ====================================================================== */
  /* PAYMENT HISTORY                                                        */
  /* ====================================================================== */
  async function loadPaymentHistory() {
    view.innerHTML = LMS.loadingBlock('Loading your payments\u2026');
    var sbClient = sb();
    var res = await sbClient
      .from('payments')
      .select('id, razorpay_order_id, razorpay_payment_id, amount_paise, currency, status, method, failure_reason, created_at, paid_at, refunded_at, verified_via, course_id')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(100);

    var html = pageHead('Payment History', 'Payment History', 'Every payment attempt on your account, including failed and cancelled ones. Successful payments are verified securely with Razorpay.');

    if (res.error) {
      html += '<div class="lms-alert lms-alert-error" role="alert">We could not load your payments right now. Please refresh the page and try again.</div>';
      view.innerHTML = html;
      return;
    }

    var payments = Array.isArray(res.data) ? res.data : [];

    if (!payments.length) {
      html += LMS.emptyState({
        title: 'No payments yet',
        text: 'When you purchase a course, your transaction history will appear here.',
        actionHtml: '<a class="btn btn-primary" href="/courses#online-courses">Browse online courses</a>'
      });
      view.innerHTML = html;
      return;
    }

    var courseIds = [];
    payments.forEach(function (p) { if (p.course_id && courseIds.indexOf(p.course_id) === -1) courseIds.push(p.course_id); });
    var courseMap = {};
    if (courseIds.length) {
      var cRes = await sbClient.from('courses').select('id, slug, title').in('id', courseIds);
      if (!cRes.error && Array.isArray(cRes.data)) {
        cRes.data.forEach(function (c) { courseMap[c.id] = c; });
      }
    }

    var totalPaid = 0, paidCount = 0, otherCount = 0;
    payments.forEach(function (p) {
      if (p.status === 'paid') { totalPaid += Number(p.amount_paise) || 0; paidCount++; }
      else if (p.status !== 'refunded') otherCount++;
    });

    html += '<div class="lms-stats">' +
      statCard('Total paid', LMS.money(totalPaid), paidCount + ' successful payment' + (paidCount === 1 ? '' : 's')) +
      statCard('Successful payments', String(paidCount), 'Verified with Razorpay') +
      statCard('Other attempts', String(otherCount), 'Failed, cancelled or pending') +
      '</div>';

    html += '<div class="lms-table-wrap"><table class="lms-table">' +
      '<thead><tr><th>Date</th><th>Course</th><th>Amount</th><th>Status</th><th>Method</th><th>Reference</th><th></th></tr></thead><tbody>' +
      payments.map(function (p) {
        var c = courseMap[p.course_id];
        var courseCell = c
          ? '<a href="/course/?slug=' + encodeURIComponent(c.slug) + '" style="font-weight:600">' + esc(c.title) + '</a>'
          : '<span class="is-muted">Course</span>';
        var method = p.method ? String(p.method).toUpperCase() : '\u2014';
        var ref = '';
        if (p.razorpay_payment_id) ref += '<div class="is-mono">' + esc(p.razorpay_payment_id) + '</div>';
        if (p.razorpay_order_id) ref += '<div class="is-mono">' + esc(p.razorpay_order_id) + '</div>';
        if (!ref) ref = '<span class="is-muted">\u2014</span>';

        var note = badge(p.status);
        if (p.status === 'failed' && p.failure_reason) {
          note += '<div class="lms-small lms-muted" style="margin-top:.3rem;max-width:200px;white-space:normal">' + esc(p.failure_reason) + '</div>';
        } else if (p.status === 'paid' && p.paid_at) {
          note += '<div class="lms-small lms-muted" style="margin-top:.3rem">' + esc(LMS.formatDate(p.paid_at, true)) + '</div>';
        } else if (p.status === 'pending') {
          note += '<div class="lms-small lms-muted" style="margin-top:.3rem;max-width:200px;white-space:normal">Awaiting capture confirmation</div>';
        } else if (p.status === 'refunded') {
          note += '<div class="lms-small lms-muted" style="margin-top:.3rem">' + (p.refunded_at ? 'Refunded ' + esc(LMS.formatDate(p.refunded_at)) : 'Refund processed') + '</div>';
        }

        var action = '';
        if (p.status === 'paid' && c) {
          action = '<a class="btn btn-primary btn-sm" href="/learn/?course=' + encodeURIComponent(c.slug) + '">Open course</a>';
        } else if ((p.status === 'created' || p.status === 'failed' || p.status === 'cancelled') && c) {
          var age = Date.now() - new Date(p.created_at).getTime();
          if (age < 7 * 24 * 60 * 60 * 1000) {
            action = '<button type="button" class="btn btn-ghost btn-sm" data-resume-payment="' + esc(c.slug) + '">' + (p.status === 'created' ? 'Complete payment' : 'Pay again') + '</button>';
          }
        }

        return '<tr>' +
          '<td class="is-muted lms-nowrap">' + esc(LMS.formatDate(p.created_at, true)) + '</td>' +
          '<td>' + courseCell + '</td>' +
          '<td class="lms-nowrap">' + esc(LMS.money(p.amount_paise)) + '</td>' +
          '<td>' + note + '</td>' +
          '<td>' + esc(method) + '</td>' +
          '<td>' + ref + '</td>' +
          '<td>' + action + '</td>' +
          '</tr>';
      }).join('') +
      '</tbody></table></div>';

    html += '<p class="lms-form-note" style="margin-top:1rem">Access is granted only after Razorpay confirms the payment. If money was deducted but a payment shows as failed or pending, contact <a href="mailto:contact@oltrix.in">contact@oltrix.in</a> with the reference above. See our <a href="/refund">Refund policy</a>.</p>';

    view.innerHTML = html;
  }

  /* ---- boot ---------------------------------------------------------------- */
  async function boot() {
    if (!view) return;
    if (!LMS.isConfigured()) {
      view.innerHTML = LMS.setupBanner();
      return;
    }

    var session = await LMS.requireAuth();
    if (!session) return; // redirected to sign in
    user = session.user;

    // Resume / retry a payment from any dashboard page.
    if (!view.dataset.lmsBound) {
      view.dataset.lmsBound = '1';
      view.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-resume-payment]');
        if (!btn || !view.contains(btn)) return;
        LMS_CHECKOUT.purchase(btn.getAttribute('data-resume-payment'), { button: btn });
      });
    }

    if (PAGE === 'dashboard-courses') await loadMyCourses();
    else if (PAGE === 'dashboard-progress') await loadProgress();
    else if (PAGE === 'profile') await loadProfile();
    else if (PAGE === 'payment-history') await loadPaymentHistory();
    else await loadOverview();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
