/* ============================================================================
   Oltrix Education LMS - admin core (helpers + Overview + Courses + Chapters)
   Loaded on every /admin/ page before the page-specific admin script.
   Access control: admin RLS policies in the database are the real gate; this
   script also checks admin_roles so non-admins never see admin screens.
   ========================================================================== */
(function () {
  'use strict';

  var A = {};
  window.LMS_ADMIN = A;

  A.pages = {};
  A.register = function (page, fn) { A.pages[page] = fn; };
  A.ctx = { user: null };

  var SIDE_ACTIVE = {
    'admin': 'overview',
    'admin-courses': 'courses',
    'admin-chapters': 'chapters',
    'admin-lessons': 'lessons',
    'admin-materials': 'materials',
    'admin-students': 'students',
    'admin-payments': 'payments',
    'admin-certificates': 'certificates',
    'admin-admins': 'admins'
  };

  /* ---- tiny helpers ------------------------------------------------------- */
  A.esc = function (v) { return LMS.esc(v); };
  A.sb = function () { return LMS.sb(); };
  A.view = function () { return document.getElementById('lms-view'); };
  A.wait = function (ms) { return new Promise(function (r) { window.setTimeout(r, ms); }); };
  A.loading = function (text) { return LMS.loadingBlock(text || 'Loading\u2026'); };

  A.alertIn = function (el, type, message) {
    if (!el) return;
    el.innerHTML = message ? LMS.alertHtml(type, message) : '';
  };

  A.modalAlert = function (modal, type, message) {
    var box = modal.el.querySelector('[data-modal-alert]');
    if (box) box.innerHTML = message ? LMS.alertHtml(type, message) : '';
  };

  A.pageHead = function (eyebrow, title, text, rightHtml) {
    return '' +
      '<div class="lms-page-head">' +
        '<div class="lms-page-head-row">' +
          '<div>' +
            '<span class="lms-eyebrow">' + A.esc(eyebrow) + '</span>' +
            '<h1>' + A.esc(title) + '</h1>' +
            '<p>' + A.esc(text) + '</p>' +
          '</div>' +
          (rightHtml || '') +
        '</div>' +
      '</div>';
  };

  A.statCard = function (label, value, note) {
    return '' +
      '<div class="lms-stat">' +
        '<span class="lms-stat-label">' + A.esc(label) + '</span>' +
        '<span class="lms-stat-value">' + A.esc(value) + '</span>' +
        (note ? '<span class="lms-stat-note">' + A.esc(note) + '</span>' : '') +
      '</div>';
  };

  A.fieldWrap = function (id, label, control, hint, full) {
    return '' +
      '<div class="field' + (full ? ' field-full' : '') + '">' +
        '<label for="' + id + '">' + A.esc(label) + '</label>' +
        control +
        (hint ? '<span class="hint">' + A.esc(hint) + '</span>' : '') +
      '</div>';
  };

  A.input = function (id, name, type, value, extra) {
    return '<input class="input" id="' + id + '" name="' + name + '" type="' + type + '" value="' + A.esc(value == null ? '' : value) + '"' + (extra ? ' ' + extra : '') + '>';
  };

  A.textarea = function (id, name, value, extra) {
    return '<textarea class="textarea" id="' + id + '" name="' + name + '"' + (extra ? ' ' + extra : '') + '>' + A.esc(value == null ? '' : value) + '</textarea>';
  };

  A.checkbox = function (id, name, checked, label, hint) {
    return '' +
      '<label class="lms-check">' +
        '<input type="checkbox" id="' + id + '" name="' + name + '"' + (checked ? ' checked' : '') + '>' +
        '<span>' + A.esc(label) + (hint ? '<br><span class="hint" style="font-weight:400;color:var(--muted-2)">' + A.esc(hint) + '</span>' : '') + '</span>' +
      '</label>';
  };

  A.parseError = function (err) {
    if (!err) return 'Something went wrong. Please try again.';
    return err.message || String(err);
  };

  A.updateUrlCourse = function (slug) {
    try {
      var url = new URL(window.location.href);
      if (slug) url.searchParams.set('course', slug); else url.searchParams.delete('course');
      window.history.replaceState({}, '', url.pathname + (url.search ? url.search : '') + url.hash);
    } catch (e) { /* ignore */ }
  };

  A.courseThumb = function (course) {
    var img = LMS.safeImageUrl(course && course.thumbnail_url);
    if (img) {
      return '<img class="lms-thumb-mini" src="' + A.esc(img) + '" alt="" loading="lazy" onerror="this.outerHTML=\'<span class=&quot;lms-thumb-mini is-empty&quot;>&#9635;</span>\'">';
    }
    return '<span class="lms-thumb-mini is-empty" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg></span>';
  };

  A.courseThumbStack = function (course) {
    // Thumbnail + two-line title used in admin tables.
    return '<div class="lms-table-title">' + A.courseThumb(course) +
      '<div class="lms-two-line"><strong>' + A.esc(course.title) + '</strong><span>' + A.esc(course.slug) + '</span></div></div>';
  };

  /* ---- shared course loader ---------------------------------------------- */
  A.fetchCourses = async function () {
    var res = await A.sb().from('courses')
      .select('id, slug, title, short_description, description, thumbnail_url, price_paise, compare_at_price_paise, currency, duration_label, level, is_published, sort_order, created_at')
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true });
    if (res.error) throw res.error;
    return res.data || [];
  };

  A.courseSelectorHtml = function (courses, selectedId) {
    return '' +
      '<div class="lms-toolbar">' +
        '<div class="field">' +
          '<label for="course-select">Course</label>' +
          '<select class="select" id="course-select" data-course-select>' +
            courses.map(function (c) {
              return '<option value="' + A.esc(c.id) + '"' + (c.id === selectedId ? ' selected' : '') + '>' +
                A.esc(c.title) + (c.is_published ? '' : ' (draft)') + '</option>';
            }).join('') +
          '</select>' +
        '</div>' +
      '</div>';
  };

  /* ====================================================================== */
  /* OVERVIEW                                                               */
  /* ====================================================================== */
  A.register('admin', async function initOverview() {
    var view = A.view();
    view.innerHTML = A.pageHead('Admin', 'Admin overview', 'Everything happening on the Oltrix online learning platform at a glance.') + A.loading('Loading overview\u2026');

    var sbClient = A.sb();
    var results = await Promise.all([
      sbClient.from('profiles').select('id, full_name, email, created_at', { count: 'exact' }).order('created_at', { ascending: false }).limit(6),
      sbClient.from('course_enrolments').select('id, user_id, course_id, source, created_at', { count: 'exact' }).order('created_at', { ascending: false }),
      sbClient.from('payments').select('id, user_id, course_id, amount_paise, status, created_at, paid_at, method').order('created_at', { ascending: false }),
      sbClient.from('courses').select('id, slug, title, is_published, price_paise, created_at'),
      sbClient.from('lessons').select('id', { count: 'exact', head: true })
    ]);

    var profilesRes = results[0], enrolRes = results[1], payRes = results[2], courseRes = results[3], lessonRes = results[4];
    if (profilesRes.error || enrolRes.error || payRes.error || courseRes.error) {
      view.innerHTML = A.pageHead('Admin', 'Admin overview', 'Everything happening on the Oltrix online learning platform at a glance.') +
        '<div class="lms-alert lms-alert-error" role="alert">Could not load the overview data. Please refresh the page and try again.</div>';
      return;
    }

    var profiles = profilesRes.data || [];
    var enrolments = enrolRes.data || [];
    var payments = payRes.data || [];
    var courses = courseRes.data || [];
    var lessonsCount = (lessonRes && !lessonRes.error && typeof lessonRes.count === 'number') ? lessonRes.count : 0;

    var profileMap = {}, courseMap = {};
    profiles.forEach(function (p) { profileMap[p.id] = p; });
    courses.forEach(function (c) { courseMap[c.id] = c; });

    // Names for the recent payments (profiles list is limited to 6) and the
    // complete revenue figure.
    var missingUserIds = [];
    payments.forEach(function (p) {
      if (p.user_id && !profileMap[p.user_id] && missingUserIds.indexOf(p.user_id) === -1) missingUserIds.push(p.user_id);
    });

    // Revenue and status counts from the full payments list. If there are more
    // than 1000 payments the API returns the latest 1000 - fine for reporting
    // here; Razorpay's dashboard remains the accounting source of truth.
    var revenue = 0, paidCount = 0, pendingCount = 0, failedCount = 0;
    payments.forEach(function (p) {
      if (p.status === 'paid') { revenue += Number(p.amount_paise) || 0; paidCount++; }
      else if (p.status === 'pending' || p.status === 'created') pendingCount++;
      else if (p.status === 'failed') failedCount++;
    });

    var totalEnrolments = typeof enrolRes.count === 'number' ? enrolRes.count : enrolments.length;
    var totalStudents = typeof profilesRes.count === 'number' ? profilesRes.count : profiles.length;
    var publishedCourses = courses.filter(function (c) { return c.is_published; }).length;
    var paidEnrolments = enrolments.filter(function (e) { return e.source === 'razorpay'; }).length;

    var recentPayments = payments.slice(0, 7);
    var recentEnrolments = enrolments.slice(0, 7);

    // Fetch the extra profiles shown in the tables.
    var extraIds = [];
    recentPayments.concat(recentEnrolments).forEach(function (row) {
      if (row.user_id && !profileMap[row.user_id] && extraIds.indexOf(row.user_id) === -1) extraIds.push(row.user_id);
    });
    if (extraIds.length) {
      var extraRes = await sbClient.from('profiles').select('id, full_name, email').in('id', extraIds);
      if (!extraRes.error && Array.isArray(extraRes.data)) {
        extraRes.data.forEach(function (p) { profileMap[p.id] = p; });
      }
    }

    function studentLabel(userId) {
      var p = profileMap[userId];
      if (!p) return '<span class="is-muted">Unknown student</span>';
      return '<div class="lms-two-line"><strong>' + A.esc(p.full_name || 'Student') + '</strong><span>' + A.esc(p.email || '') + '</span></div>';
    }

    function paymentBadge(status) {
      var map = {
        paid: ['is-success', 'Paid'], pending: ['is-warn', 'Confirming'], created: ['is-neutral', 'Started'],
        failed: ['is-danger', 'Failed'], cancelled: ['is-neutral', 'Cancelled'], refunded: ['is-info', 'Refunded']
      };
      var item = map[status] || ['is-neutral', status || '\u2014'];
      return '<span class="lms-badge ' + item[0] + '">' + A.esc(item[1]) + '</span>';
    }

    var html = A.pageHead('Admin', 'Admin overview', 'Everything happening on the Oltrix online learning platform at a glance.',
      '<div class="btn-row"><a class="btn btn-primary" href="/admin/courses/">Manage courses</a><a class="btn btn-ghost" href="/admin/payments/">View payments</a></div>');

    html += '<div class="lms-stats is-4">' +
      A.statCard('Students', String(totalStudents), 'Registered accounts') +
      A.statCard('Enrolments', String(totalEnrolments), paidEnrolments + ' via Razorpay') +
      A.statCard('Revenue collected', LMS.money(revenue), paidCount + ' successful payment' + (paidCount === 1 ? '' : 's')) +
      A.statCard('Published courses', String(publishedCourses), courses.length + ' total \u00b7 ' + lessonsCount + ' lessons') +
      '</div>';

    if (pendingCount || failedCount) {
      html += '<div class="lms-alert lms-alert-info" role="status">' +
        '<span>Payment activity: <strong>' + pendingCount + '</strong> pending/started and <strong>' + failedCount + '</strong> failed attempt' + (failedCount === 1 ? '' : 's') + '. ' +
        '<a href="/admin/payments/">Open payments</a> for the full list.</span></div>';
    }

    // Recent payments
    html += '<div class="lms-card">' +
      '<div class="lms-card-head"><div><h2>Recent payments</h2><p>Latest Razorpay transactions across all courses.</p></div><a class="btn btn-ghost btn-sm" href="/admin/payments/">All payments</a></div>';
    if (!recentPayments.length) {
      html += '<p class="lms-muted" style="margin:0;font-size:.9rem">No payments yet. They will appear here as soon as a student checks out.</p>';
    } else {
      html += '<div class="lms-table-wrap"><table class="lms-table"><thead><tr><th>Date</th><th>Student</th><th>Course</th><th>Amount</th><th>Status</th></tr></thead><tbody>' +
        recentPayments.map(function (p) {
          var c = courseMap[p.course_id];
          return '<tr>' +
            '<td class="is-muted lms-nowrap">' + A.esc(LMS.formatDate(p.created_at, true)) + '</td>' +
            '<td>' + studentLabel(p.user_id) + '</td>' +
            '<td>' + (c ? A.esc(c.title) : '<span class="is-muted">\u2014</span>') + '</td>' +
            '<td class="lms-nowrap">' + A.esc(LMS.money(p.amount_paise)) + '</td>' +
            '<td>' + paymentBadge(p.status) + '</td>' +
            '</tr>';
        }).join('') +
        '</tbody></table></div>';
    }
    html += '</div>';

    // Recent enrolments + newest students
    html += '<div class="lms-card">' +
      '<div class="lms-card-head"><div><h2>Recent enrolments</h2><p>Students who recently gained course access.</p></div><a class="btn btn-ghost btn-sm" href="/admin/students/">Manage students</a></div>';
    if (!recentEnrolments.length) {
      html += '<p class="lms-muted" style="margin:0;font-size:.9rem">No enrolments yet.</p>';
    } else {
      html += '<div class="lms-table-wrap"><table class="lms-table" style="min-width:560px"><thead><tr><th>Student</th><th>Course</th><th>Source</th><th>Date</th></tr></thead><tbody>' +
        recentEnrolments.map(function (e) {
          var c = courseMap[e.course_id];
          return '<tr>' +
            '<td>' + studentLabel(e.user_id) + '</td>' +
            '<td>' + (c ? A.esc(c.title) : '<span class="is-muted">\u2014</span>') + '</td>' +
            '<td><span class="lms-badge ' + (e.source === 'razorpay' ? 'is-success' : 'is-info') + '">' + (e.source === 'razorpay' ? 'Razorpay' : 'Admin') + '</span></td>' +
            '<td class="is-muted lms-nowrap">' + A.esc(LMS.formatDate(e.created_at, true)) + '</td>' +
            '</tr>';
        }).join('') +
        '</tbody></table></div>';
    }
    html += '</div>';

    // Quick actions
    html += '<div class="lms-card">' +
      '<div class="lms-card-head"><div><h2>Quick actions</h2><p>Shortcuts to the most common admin tasks.</p></div></div>' +
      '<div class="btn-row">' +
        '<a class="btn btn-primary" href="/admin/courses/">+ New course</a>' +
        '<a class="btn btn-ghost" href="/admin/chapters/">Add a chapter</a>' +
        '<a class="btn btn-ghost" href="/admin/lessons/">Attach a lesson video</a>' +
        '<a class="btn btn-ghost" href="/admin/materials/">Upload a material</a>' +
        '<a class="btn btn-ghost" href="/admin/students/">Enrol a student</a>' +
        '<a class="btn btn-ghost" href="/admin/admins/">Manage admins</a>' +
      '</div>' +
      '</div>';

    view.innerHTML = html;
  });

  /* ====================================================================== */
  /* COURSES                                                                */
  /* ====================================================================== */
  var coursesCache = [];
  var THUMB_EXT = ['jpg', 'jpeg', 'png', 'webp'];
  var THUMB_MAX = 3 * 1024 * 1024;

  function extOf(name) {
    var base = String(name || '').split(/[\\/]/).pop() || '';
    var dot = base.lastIndexOf('.');
    if (dot <= 0 || dot === base.length - 1) return '';
    return base.slice(dot + 1).toLowerCase();
  }

  function sanitizeFileName(name) {
    var base = String(name || 'file').split(/[\\/]/).pop() || 'file';
    var cleaned = base;
    try { cleaned = base.normalize('NFKD'); } catch (e) { /* ignore */ }
    cleaned = cleaned.replace(/[^\w.\- ]+/g, '').replace(/\s+/g, '_').replace(/_+/g, '_').replace(/^[._]+/, '').slice(-120);
    return cleaned || 'file';
  }

  A.sanitizeFileName = sanitizeFileName;

  async function uploadThumbnail(courseId, file) {
    var ext = extOf(file.name);
    if (THUMB_EXT.indexOf(ext) === -1) throw new Error('Thumbnail must be a JPG, PNG or WebP image.');
    if (!file.size || file.size > THUMB_MAX) throw new Error('Thumbnail must be smaller than 3 MB.');
    var path = 'courses/' + courseId + '/' + Date.now() + '-' + sanitizeFileName(file.name);
    var res = await A.sb().storage.from('course-thumbnails').upload(path, file, {
      cacheControl: '3600',
      upsert: false,
      contentType: file.type || 'image/' + (ext === 'jpg' ? 'jpeg' : ext)
    });
    if (res.error) throw new Error('Thumbnail upload failed: ' + res.error.message);
    var pub = A.sb().storage.from('course-thumbnails').getPublicUrl(path);
    if (!pub || !pub.data || !pub.data.publicUrl) throw new Error('Thumbnail uploaded but no public URL was returned.');
    return pub.data.publicUrl;
  }

  function findCourse(id) {
    for (var i = 0; i < coursesCache.length; i++) if (coursesCache[i].id === id) return coursesCache[i];
    return null;
  }

  function courseLevels() { return ['Beginner', 'Intermediate', 'Advanced', 'All levels']; }

  function openCourseModal(course) {
    var wasEdit = !!course;
    var modal = LMS.openModal({
      title: wasEdit ? 'Edit course' : 'Add a new course',
      bodyHtml:
        '<form id="course-form" novalidate>' +
          '<div data-modal-alert></div>' +
          '<div class="form-grid">' +
            A.fieldWrap('course-title', 'Course title', A.input('course-title', 'title', 'text', course ? course.title : '', 'maxlength="140" required placeholder="e.g. Advanced Excel"'), null, true) +
            A.fieldWrap('course-slug', 'URL slug', A.input('course-slug', 'slug', 'text', course ? course.slug : '', 'maxlength="80" required placeholder="advanced-excel" autocomplete="off"'), 'Lowercase letters, numbers and hyphens only. The course page will be /course/?slug=<slug>.', true) +
            A.fieldWrap('course-short', 'Short description', A.textarea('course-short', 'short_description', course ? course.short_description : '', 'maxlength="300" rows="2" required placeholder="One or two sentences shown on the course card."'), 'Maximum 300 characters.', true) +
            A.fieldWrap('course-desc', 'Full description', A.textarea('course-desc', 'description', course ? course.description : '', 'rows="6" placeholder="What students will learn, who it is for, and what they get."'), 'Shown on the course page. Leave a blank line between paragraphs.', true) +
            A.fieldWrap('course-price', 'Price (INR)', A.input('course-price', 'price_rupees', 'number', course ? (Number(course.price_paise) / 100) : 99, 'min="1" step="1" required inputmode="numeric"'), 'Enter the full price in rupees, e.g. 99 for \u20B999. Students pay this amount once.') +
            A.fieldWrap('course-compare-price', 'Original price / MRP (INR)', A.input('course-compare-price', 'compare_price_rupees', 'number', course && course.compare_at_price_paise ? (Number(course.compare_at_price_paise) / 100) : '', 'min="1" step="1" inputmode="numeric" placeholder="Optional"'), 'Optional. If higher than the price, the catalogue shows it struck through with the offer percentage (e.g. 1999 gives \u20B91,999 and 95% OFF beside \u20B999). Leave blank for no offer.') +
            A.fieldWrap('course-level', 'Level',
              '<select class="select" id="course-level" name="level">' +
                courseLevels().map(function (lv) {
                  return '<option value="' + lv + '"' + ((course ? course.level : 'Beginner') === lv ? ' selected' : '') + '>' + lv + '</option>';
                }).join('') +
              '</select>', null) +
            A.fieldWrap('course-duration', 'Duration label', A.input('course-duration', 'duration_label', 'text', course ? course.duration_label : '', 'maxlength="80" placeholder="e.g. 3 hours"'), 'Optional text shown on the course card.') +
            A.fieldWrap('course-sort', 'Sort order', A.input('course-sort', 'sort_order', 'number', course ? course.sort_order : 0, 'step="1"'), 'Lower numbers appear first in the catalogue.') +
            A.fieldWrap('course-thumb', 'Thumbnail image',
              '<input class="input" id="course-thumb" name="thumbnail" type="file" accept="image/jpeg,image/png,image/webp">' +
              '<div data-thumb-preview style="margin-top:.5rem"' + (course && LMS.safeImageUrl(course.thumbnail_url) ? '' : ' hidden') + '>' +
                '<img src="' + (course && LMS.safeImageUrl(course.thumbnail_url) ? A.esc(LMS.safeImageUrl(course.thumbnail_url)) : '') + '" alt="" style="max-width:230px;border-radius:10px;border:1px solid var(--line);display:block">' +
              '</div>', 'Optional. JPG, PNG or WebP, up to 3 MB. Recommended 1280\u00D7720.', true) +
            (course && course.thumbnail_url ? '<div class="field-full">' + A.checkbox('course-remove-thumb', 'remove_thumbnail', false, 'Remove the current thumbnail') + '</div>' : '') +
            '<div class="field-full">' + A.checkbox('course-published', 'is_published', course ? course.is_published : false, 'Published', 'Published courses are visible in the catalogue and can be purchased.') + '</div>' +
          '</div>' +
          '<div class="lms-modal-actions">' +
            '<button type="button" class="btn btn-ghost" data-modal-close>Cancel</button>' +
            '<button type="submit" class="btn btn-primary" id="course-save">' + (wasEdit ? 'Save changes' : 'Create course') + '</button>' +
          '</div>' +
        '</form>'
    });

    var form = modal.el.querySelector('#course-form');
    var titleInput = form.querySelector('#course-title');
    var slugInput = form.querySelector('#course-slug');
    var fileInput = form.querySelector('#course-thumb');
    var previewWrap = form.querySelector('[data-thumb-preview]');
    var previewImg = previewWrap ? previewWrap.querySelector('img') : null;
    var slugTouched = wasEdit;

    titleInput.addEventListener('input', function () {
      if (!slugTouched) slugInput.value = LMS.slugify(titleInput.value);
    });
    slugInput.addEventListener('input', function () { slugTouched = true; });

    if (fileInput && previewWrap) {
      fileInput.addEventListener('change', function () {
        var f = fileInput.files && fileInput.files[0];
        if (!f) return;
        if (previewImg && window.URL && URL.createObjectURL) {
          previewImg.src = URL.createObjectURL(f);
          previewWrap.hidden = false;
        }
      });
    }

    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      A.modalAlert(modal, '', '');
      var valid = true;

      var title = titleInput.value.trim();
      if (!title) { LMS.setFieldError(titleInput, 'Course title is required.'); valid = false; }
      else if (title.length > 140) { LMS.setFieldError(titleInput, 'Title must be 140 characters or fewer.'); valid = false; }
      else LMS.setFieldError(titleInput, '');

      var slug = slugInput.value.trim().toLowerCase();
      slugInput.value = slug;
      if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) || slug.length < 2) {
        LMS.setFieldError(slugInput, 'Use 2\u201380 lowercase letters, numbers and single hyphens (e.g. advanced-excel).'); valid = false;
      } else LMS.setFieldError(slugInput, '');

      var shortDesc = form.querySelector('#course-short');
      var shortVal = shortDesc.value.trim();
      if (!shortVal) { LMS.setFieldError(shortDesc, 'A short description is required.'); valid = false; }
      else if (shortVal.length > 300) { LMS.setFieldError(shortDesc, 'Short description must be 300 characters or fewer.'); valid = false; }
      else LMS.setFieldError(shortDesc, '');

      var descVal = form.querySelector('#course-desc').value.trim();

      var priceInput = form.querySelector('#course-price');
      var rupees = Number(priceInput.value);
      if (!isFinite(rupees) || priceInput.value === '' || rupees < 1) {
        LMS.setFieldError(priceInput, 'Enter a price of at least \u20B91.'); valid = false;
      } else if (rupees > 1000000) {
        LMS.setFieldError(priceInput, 'Price is too large (maximum \u20B910,00,000).'); valid = false;
      } else LMS.setFieldError(priceInput, '');

      var compareInput = form.querySelector('#course-compare-price');
      var compareRupees = null;
      if (compareInput && compareInput.value !== '') {
        compareRupees = Number(compareInput.value);
        if (!isFinite(compareRupees) || compareRupees <= 0) {
          LMS.setFieldError(compareInput, 'Enter a valid original price, or leave it blank.'); valid = false;
        } else if (compareRupees > 1000000) {
          LMS.setFieldError(compareInput, 'Original price is too large (maximum \u20B910,00,000).'); valid = false;
        } else if (isFinite(rupees) && compareRupees <= rupees) {
          LMS.setFieldError(compareInput, 'Original price must be higher than the price to show an offer.'); valid = false;
        } else LMS.setFieldError(compareInput, '');
      } else if (compareInput) {
        LMS.setFieldError(compareInput, '');
      }

      var durationVal = form.querySelector('#course-duration').value.trim();
      if (durationVal.length > 80) { LMS.setFieldError(form.querySelector('#course-duration'), 'Keep the duration label under 80 characters.'); valid = false; }

      var sortInput = form.querySelector('#course-sort');
      var sortVal = parseInt(sortInput.value, 10);
      if (isNaN(sortVal)) sortVal = 0;

      var file = fileInput && fileInput.files && fileInput.files[0];
      if (file) {
        var ext = extOf(file.name);
        if (THUMB_EXT.indexOf(ext) === -1) { A.modalAlert(modal, 'error', 'Thumbnail must be a JPG, PNG or WebP image.'); valid = false; }
        else if (file.size > THUMB_MAX) { A.modalAlert(modal, 'error', 'Thumbnail must be smaller than 3 MB.'); valid = false; }
      }
      if (!valid) return;

      var payload = {
        title: title,
        slug: slug,
        short_description: shortVal,
        description: descVal,
        price_paise: Math.round(rupees * 100),
        compare_at_price_paise: compareRupees === null ? null : Math.round(compareRupees * 100),
        duration_label: durationVal,
        level: form.querySelector('#course-level').value,
        sort_order: sortVal,
        is_published: form.querySelector('#course-published').checked
      };
      var removeThumb = form.querySelector('#course-remove-thumb');
      if (removeThumb && removeThumb.checked) payload.thumbnail_url = null;

      var saveBtn = form.querySelector('#course-save');
      var restore = LMS.setBusy(saveBtn, true, 'Saving\u2026');
      try {
        var courseId = wasEdit ? course.id : null;
        if (wasEdit) {
          var upd = await A.sb().from('courses').update(payload).eq('id', courseId);
          if (upd.error) throw upd.error;
        } else {
          var ins = await A.sb().from('courses').insert(payload).select('id').single();
          if (ins.error) throw ins.error;
          courseId = ins.data.id;
          wasEdit = true; // a retry after a failed thumbnail upload should update
        }
        if (file) {
          var url = await uploadThumbnail(courseId, file);
          var link = await A.sb().from('courses').update({ thumbnail_url: url }).eq('id', courseId);
          if (link.error) throw new Error('The course was saved, but the thumbnail could not be linked: ' + link.error.message);
        }
        modal.close();
        LMS.toast(course ? 'Course saved.' : 'Course created.', 'success');
        reloadCourses();
      } catch (err) {
        restore();
        if (err && err.code === '23505') {
          LMS.setFieldError(slugInput, 'This slug is already used by another course.');
          A.modalAlert(modal, 'error', 'That URL slug is already used by another course. Please choose a different slug.');
          slugInput.focus();
        } else {
          A.modalAlert(modal, 'error', A.parseError(err));
        }
      }
    });
  }

  function renderCoursesTable(body) {
    if (!coursesCache.length) {
      body.innerHTML = LMS.emptyState({
        title: 'No courses yet',
        text: 'Create your first course, add chapters and lessons, then publish it to the catalogue.',
        actionHtml: '<button type="button" class="btn btn-primary" data-new-course>+ New course</button>'
      });
      return;
    }
    var chapterCounts = {}, lessonCounts = {};
    (A._courseCounts && A._courseCounts.chapters || []).forEach(function (c) { chapterCounts[c.course_id] = (chapterCounts[c.course_id] || 0) + 1; });
    (A._courseCounts && A._courseCounts.lessons || []).forEach(function (l) { lessonCounts[l.course_id] = (lessonCounts[l.course_id] || 0) + 1; });

    body.innerHTML = '<div class="lms-table-wrap"><table class="lms-table" style="min-width:920px">' +
      '<thead><tr><th>Course</th><th>Price</th><th>Status</th><th>Content</th><th>Order</th><th>Actions</th></tr></thead><tbody>' +
      coursesCache.map(function (c) {
        return '<tr>' +
          '<td>' + A.courseThumbStack(c) + '</td>' +
          '<td class="lms-nowrap">' + A.esc(LMS.money(c.price_paise)) + '</td>' +
          '<td><span class="lms-badge ' + (c.is_published ? 'is-success' : 'is-neutral') + '">' + (c.is_published ? 'Published' : 'Draft') + '</span></td>' +
          '<td class="is-muted lms-nowrap">' + (chapterCounts[c.id] || 0) + ' ch \u00B7 ' + (lessonCounts[c.id] || 0) + ' lessons</td>' +
          '<td class="is-muted">' + A.esc(c.sort_order) + '</td>' +
          '<td><div class="lms-table-actions">' +
            '<button type="button" class="btn btn-ghost btn-sm" data-edit-course="' + A.esc(c.id) + '">Edit</button>' +
            '<a class="btn btn-ghost btn-sm" href="/admin/chapters/?course=' + encodeURIComponent(c.slug) + '">Chapters</a>' +
            '<a class="btn btn-ghost btn-sm" href="/admin/lessons/?course=' + encodeURIComponent(c.slug) + '">Lessons</a>' +
            '<button type="button" class="btn btn-ghost btn-sm" data-toggle-course="' + A.esc(c.id) + '">' + (c.is_published ? 'Unpublish' : 'Publish') + '</button>' +
            (c.is_published ? '<a class="btn-icon" href="/course/?slug=' + encodeURIComponent(c.slug) + '" target="_blank" rel="noopener" title="View course page" aria-label="View course page"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><path d="M15 3h6v6"/><path d="M10 14 21 3"/></svg></a>' : '') +
            '<button type="button" class="btn-icon is-danger" data-delete-course="' + A.esc(c.id) + '" title="Delete course" aria-label="Delete course"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/></svg></button>' +
          '</div></td>' +
          '</tr>';
      }).join('') +
      '</tbody></table></div>' +
      '<p class="lms-form-note" style="margin-top:1rem">Courses with payment records cannot be deleted (to keep accounting intact). Unpublish them instead to hide them from the catalogue.</p>';
  }

  async function reloadCourses() {
    var body = A.view().querySelector('[data-courses-body]');
    if (body) body.innerHTML = A.loading('Loading courses\u2026');
    try {
      var results = await Promise.all([
        A.fetchCourses(),
        A.sb().from('chapters').select('id, course_id'),
        A.sb().from('lessons').select('id, course_id')
      ]);
      if (results[1].error) throw results[1].error;
      if (results[2].error) throw results[2].error;
      coursesCache = results[0];
      A._courseCounts = { chapters: results[1].data || [], lessons: results[2].data || [] };
      renderCoursesTable(body);
    } catch (err) {
      if (body) body.innerHTML = '<div class="lms-alert lms-alert-error" role="alert">Could not load courses: ' + A.esc(A.parseError(err)) + ' <button type="button" class="btn-link" data-refresh-courses>Try again</button></div>';
    }
  }

  A.register('admin-courses', async function initCourses() {
    var view = A.view();
    view.innerHTML = A.pageHead('Admin \u00B7 Catalogue', 'Courses', 'Create and edit courses, set prices and control what is published in the catalogue.',
      '<button type="button" class="btn btn-primary" data-new-course>+ New course</button>') +
      '<div data-courses-body>' + A.loading('Loading courses\u2026') + '</div>';

    if (!view.dataset.adminBound) {
      view.dataset.adminBound = '1';
      view.addEventListener('click', async function (e) {
        var t = e.target;
        if (!t || !t.closest) return;
        if (t.closest('[data-new-course]')) { openCourseModal(null); return; }
        if (t.closest('[data-refresh-courses]')) { reloadCourses(); return; }
        var editBtn = t.closest('[data-edit-course]');
        if (editBtn) { openCourseModal(findCourse(editBtn.getAttribute('data-edit-course'))); return; }
        var toggleBtn = t.closest('[data-toggle-course]');
        if (toggleBtn) {
          var c = findCourse(toggleBtn.getAttribute('data-toggle-course'));
          if (!c) return;
          toggleBtn.disabled = true;
          var upd = await A.sb().from('courses').update({ is_published: !c.is_published }).eq('id', c.id);
          if (upd.error) { toggleBtn.disabled = false; LMS.toast('Could not update the course: ' + upd.error.message, 'error'); return; }
          LMS.toast(c.is_published ? 'Course unpublished.' : 'Course published.', 'success');
          reloadCourses();
          return;
        }
        var delBtn = t.closest('[data-delete-course]');
        if (delBtn) {
          var course = findCourse(delBtn.getAttribute('data-delete-course'));
          if (!course) return;
          var okay = await LMS.confirmDialog({
            title: 'Delete this course?',
            message: '“' + course.title + '” will be permanently deleted along with its chapters, lessons, resources and all student progress for it. Courses with payment records cannot be deleted.',
            confirmText: 'Delete course',
            danger: true
          });
          if (!okay) return;
          delBtn.disabled = true;
          var del = await A.sb().from('courses').delete().eq('id', course.id);
          if (del.error) {
            delBtn.disabled = false;
            var msg = del.error.code === '23503'
              ? 'This course has payment records and cannot be deleted. Unpublish it instead.'
              : 'Could not delete the course: ' + del.error.message;
            LMS.toast(msg, 'error');
            return;
          }
          LMS.toast('Course deleted.', 'success');
          reloadCourses();
          return;
        }
      });
    }

    await reloadCourses();
  });

  /* ====================================================================== */
  /* CHAPTERS                                                               */
  /* ====================================================================== */
  var chCourses = [];
  var chCurrent = null;
  var chList = [];

  async function reorderItems(list, id, dir, updateFn) {
    var index = -1;
    for (var i = 0; i < list.length; i++) if (list[i].id === id) { index = i; break; }
    if (index === -1) return false;
    var target = dir === 'up' ? index - 1 : index + 1;
    if (target < 0 || target >= list.length) return false;
    var reordered = list.slice();
    var tmp = reordered[index];
    reordered[index] = reordered[target];
    reordered[target] = tmp;
    // Re-number sequentially so duplicate positions can never block a move.
    for (var j = 0; j < reordered.length; j++) {
      var newPos = j + 1;
      if (Number(reordered[j].position) !== newPos) {
        var res = await updateFn(reordered[j].id, newPos);
        if (res && res.error) throw res.error;
      }
    }
    return true;
  }

  A.reorderItems = reorderItems;

  function openChapterModal(chapter) {
    var wasEdit = !!chapter;
    var defaultPos = 1;
    chList.forEach(function (c) { defaultPos = Math.max(defaultPos, Number(c.position) + 1); });

    var modal = LMS.openModal({
      title: wasEdit ? 'Edit chapter' : 'Add chapter',
      bodyHtml:
        '<form id="chapter-form" novalidate>' +
          '<div data-modal-alert></div>' +
          '<div class="form-grid">' +
            A.fieldWrap('chapter-title', 'Chapter title', A.input('chapter-title', 'title', 'text', chapter ? chapter.title : '', 'maxlength="160" required placeholder="e.g. Chapter 4: Charts"'), null, true) +
            A.fieldWrap('chapter-desc', 'Description', A.textarea('chapter-desc', 'description', chapter ? chapter.description : '', 'rows="3" maxlength="1000" placeholder="Optional short summary of this chapter."'), 'Maximum 1000 characters.', true) +
            A.fieldWrap('chapter-notes', 'Chapter notes', A.textarea('chapter-notes', 'notes', chapter ? (chapter.notes || '') : '', 'rows="10" maxlength="20000" placeholder="Notes shown to students under the video. Simple formatting: ## heading, - bullet, 1. numbered list, **bold**."'), 'Markdown-style notes (headings with ##, bullets with -, numbered lists, **bold**). Maximum 20,000 characters.', true) +
            A.fieldWrap('chapter-pos', 'Position', A.input('chapter-pos', 'position', 'number', chapter ? chapter.position : defaultPos, 'min="0" step="1"'), 'Lower numbers appear first.') +
            '<div class="field" style="align-content:end">' + A.checkbox('chapter-published', 'is_published', chapter ? chapter.is_published : true, 'Published', 'Visible to enrolled students.') + '</div>' +
            '<div class="field field-full">' + A.checkbox('chapter-intro', 'is_intro', chapter ? !!chapter.is_intro : false, 'Introduction item', 'Always unlocked and not counted as a chapter (use for the welcome video).') + '</div>' +
          '</div>' +
          '<div class="lms-modal-actions">' +
            '<button type="button" class="btn btn-ghost" data-modal-close>Cancel</button>' +
            '<button type="submit" class="btn btn-primary" id="chapter-save">' + (wasEdit ? 'Save changes' : 'Create chapter') + '</button>' +
          '</div>' +
        '</form>'
    });

    var form = modal.el.querySelector('#chapter-form');
    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      A.modalAlert(modal, '', '');
      var titleInput = form.querySelector('#chapter-title');
      var posInput = form.querySelector('#chapter-pos');
      var title = titleInput.value.trim();
      var valid = true;
      if (!title) { LMS.setFieldError(titleInput, 'Chapter title is required.'); valid = false; }
      else if (title.length > 160) { LMS.setFieldError(titleInput, 'Keep the title under 160 characters.'); valid = false; }
      else LMS.setFieldError(titleInput, '');
      var pos = parseInt(posInput.value, 10);
      if (isNaN(pos) || pos < 0) { LMS.setFieldError(posInput, 'Enter a position of 0 or more.'); valid = false; }
      else LMS.setFieldError(posInput, '');
      if (!valid) return;

      var payload = {
        title: title,
        description: form.querySelector('#chapter-desc').value.trim().slice(0, 1000),
        notes: form.querySelector('#chapter-notes').value.trim().slice(0, 20000),
        position: pos,
        is_published: form.querySelector('#chapter-published').checked,
        is_intro: form.querySelector('#chapter-intro').checked
      };
      var saveBtn = form.querySelector('#chapter-save');
      var restore = LMS.setBusy(saveBtn, true, 'Saving\u2026');
      try {
        if (wasEdit) {
          var upd = await A.sb().from('chapters').update(payload).eq('id', chapter.id);
          if (upd.error) throw upd.error;
          LMS.toast('Chapter saved.', 'success');
        } else {
          payload.course_id = chCurrent.id;
          var ins = await A.sb().from('chapters').insert(payload);
          if (ins.error) throw ins.error;
          LMS.toast('Chapter created.', 'success');
        }
        modal.close();
        loadChapters();
      } catch (err) {
        restore();
        A.modalAlert(modal, 'error', A.parseError(err));
      }
    });
  }

  function renderChapters() {
    var body = A.view().querySelector('[data-chapters-body]');
    if (!body) return;
    if (!chList.length) {
      body.innerHTML = LMS.emptyState({
        title: 'No chapters yet',
        text: 'Chapters group your lessons. Add the first chapter to start building this course.',
        actionHtml: '<button type="button" class="btn btn-primary" data-new-chapter>+ Add chapter</button>'
      });
      return;
    }
    var lessonCounts = {};
    (A._chapterLessonCounts || []).forEach(function (l) { lessonCounts[l.chapter_id] = (lessonCounts[l.chapter_id] || 0) + 1; });
    body.innerHTML = '<div class="lms-table-wrap"><table class="lms-table" style="min-width:820px">' +
      '<thead><tr><th>Order</th><th>Chapter</th><th>Lessons</th><th>Status</th><th>Actions</th></tr></thead><tbody>' +
      chList.map(function (ch, idx) {
        return '<tr>' +
          '<td><div class="lms-order-btns">' +
            '<button type="button" class="btn-icon" data-move-chapter="up" data-id="' + A.esc(ch.id) + '" aria-label="Move chapter up" title="Move up"' + (idx === 0 ? ' disabled' : '') + '><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m18 15-6-6-6 6"/></svg></button>' +
            '<button type="button" class="btn-icon" data-move-chapter="down" data-id="' + A.esc(ch.id) + '" aria-label="Move chapter down" title="Move down"' + (idx === chList.length - 1 ? ' disabled' : '') + '><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg></button>' +
          '</div></td>' +
          '<td><div class="lms-two-line"><strong>' + (ch.is_intro ? '<span class="lms-badge is-neutral" style="margin-right:.4rem">Intro</span>' : '') + A.esc(ch.title) + '</strong><span>' + A.esc(ch.description || 'No description') + '</span></div></td>' +
          '<td class="lms-nowrap">' + (lessonCounts[ch.id] || 0) + ' <a class="lms-small" href="/admin/lessons/?course=' + encodeURIComponent(chCurrent.slug) + '">manage</a></td>' +
          '<td><span class="lms-badge ' + (ch.is_published ? 'is-success' : 'is-neutral') + '">' + (ch.is_published ? 'Published' : 'Draft') + '</span></td>' +
          '<td><div class="lms-table-actions">' +
            '<button type="button" class="btn btn-ghost btn-sm" data-edit-chapter="' + A.esc(ch.id) + '">Edit</button>' +
            '<button type="button" class="btn-icon is-danger" data-delete-chapter="' + A.esc(ch.id) + '" title="Delete chapter" aria-label="Delete chapter"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/></svg></button>' +
          '</div></td>' +
          '</tr>';
      }).join('') +
      '</tbody></table></div>';
  }

  function findChapter(id) {
    for (var i = 0; i < chList.length; i++) if (chList[i].id === id) return chList[i];
    return null;
  }

  async function loadChapters() {
    var body = A.view().querySelector('[data-chapters-body]');
    if (body) body.innerHTML = A.loading('Loading chapters\u2026');
    try {
      var results = await Promise.all([
        A.sb().from('chapters').select('id, course_id, title, description, notes, position, is_published, is_intro, created_at').eq('course_id', chCurrent.id).order('position', { ascending: true }).order('created_at', { ascending: true }),
        A.sb().from('lessons').select('id, chapter_id').eq('course_id', chCurrent.id)
      ]);
      if (results[0].error) throw results[0].error;
      if (results[1].error) throw results[1].error;
      chList = results[0].data || [];
      A._chapterLessonCounts = results[1].data || [];
      renderChapters();
    } catch (err) {
      if (body) body.innerHTML = '<div class="lms-alert lms-alert-error" role="alert">Could not load chapters: ' + A.esc(A.parseError(err)) + '</div>';
    }
  }

  A.register('admin-chapters', async function initChapters() {
    var view = A.view();
    view.innerHTML = A.loading('Loading\u2026');

    try {
      chCourses = await A.fetchCourses();
    } catch (err) {
      view.innerHTML = '<div class="lms-alert lms-alert-error" role="alert">Could not load courses: ' + A.esc(A.parseError(err)) + '</div>';
      return;
    }

    if (!chCourses.length) {
      view.innerHTML = A.pageHead('Admin \u00B7 Content', 'Chapters', 'Organise lessons into chapters for each course.') +
        LMS.emptyState({ title: 'No courses yet', text: 'Create a course first, then add its chapters here.', actionHtml: '<a class="btn btn-primary" href="/admin/courses/">Go to Courses</a>' });
      return;
    }

    var wanted = (LMS.param('course') || '').toLowerCase();
    chCurrent = chCourses.filter(function (c) { return c.slug === wanted; })[0] || chCourses[0];
    A.updateUrlCourse(chCurrent.slug);

    view.innerHTML = A.pageHead('Admin \u00B7 Content', 'Chapters', 'Organise lessons into chapters. Chapters and lessons appear to students in position order.',
        '<button type="button" class="btn btn-primary" data-new-chapter>+ Add chapter</button>') +
      A.courseSelectorHtml(chCourses, chCurrent.id) +
      '<div data-chapters-body>' + A.loading('Loading chapters\u2026') + '</div>';

    if (!view.dataset.adminBound) {
      view.dataset.adminBound = '1';
      view.addEventListener('change', function (e) {
        var sel = e.target.closest && e.target.closest('[data-course-select]');
        if (!sel) return;
        var found = chCourses.filter(function (c) { return c.id === sel.value; })[0];
        if (!found) return;
        chCurrent = found;
        A.updateUrlCourse(found.slug);
        loadChapters();
      });
      view.addEventListener('click', async function (e) {
        var t = e.target;
        if (!t || !t.closest) return;
        if (t.closest('[data-new-chapter]')) { openChapterModal(null); return; }
        var editBtn = t.closest('[data-edit-chapter]');
        if (editBtn) { openChapterModal(findChapter(editBtn.getAttribute('data-edit-chapter'))); return; }
        var moveBtn = t.closest('[data-move-chapter]');
        if (moveBtn) {
          moveBtn.disabled = true;
          try {
            var moved = await reorderItems(chList, moveBtn.getAttribute('data-id'), moveBtn.getAttribute('data-move-chapter'), function (id, pos) {
              return A.sb().from('chapters').update({ position: pos }).eq('id', id);
            });
            if (moved) loadChapters(); else moveBtn.disabled = false;
          } catch (err) {
            moveBtn.disabled = false;
            LMS.toast('Could not reorder chapters: ' + A.parseError(err), 'error');
          }
          return;
        }
        var delBtn = t.closest('[data-delete-chapter]');
        if (delBtn) {
          var ch = findChapter(delBtn.getAttribute('data-delete-chapter'));
          if (!ch) return;
          var okay = await LMS.confirmDialog({
            title: 'Delete this chapter?',
            message: '“' + ch.title + '” and all of its lessons will be deleted. Student progress for those lessons and attached lesson resources are removed too. The course itself is not affected.',
            confirmText: 'Delete chapter',
            danger: true
          });
          if (!okay) return;
          delBtn.disabled = true;
          var del = await A.sb().from('chapters').delete().eq('id', ch.id);
          if (del.error) { delBtn.disabled = false; LMS.toast('Could not delete the chapter: ' + del.error.message, 'error'); return; }
          LMS.toast('Chapter deleted.', 'success');
          loadChapters();
          return;
        }
      });
    }

    await loadChapters();
  });

  /* ====================================================================== */
  /* BOOT                                                                   */
  /* ====================================================================== */
  A.boot = async function () {
    var page = document.body.getAttribute('data-lms-page') || '';
    var initFn = A.pages[page];
    if (!initFn) return;

    if (window.OltrixLayout) {
      OltrixLayout.mount({ active: '', side: 'admin', sideActive: SIDE_ACTIVE[page] || 'overview' });
    }

    var view = A.view();
    if (!view) return;

    if (!LMS.isConfigured()) {
      view.innerHTML = LMS.setupBanner();
      return;
    }

    var ctx;
    try {
      ctx = await LMS.requireAdmin(window.location.pathname + window.location.search);
    } catch (e) {
      ctx = null;
    }
    if (!ctx) {
      // requireAdmin already redirected to sign in (or LMS is not configured).
      if (LMS.isConfigured() && !document.querySelector('.lms-setup')) view.innerHTML = LMS.loadingBlock('Redirecting to sign in\u2026');
      return;
    }
    if (!ctx.admin) {
      view.innerHTML = LMS.emptyState({
        title: 'Administrator access required',
        text: 'This area is only available to Oltrix administrators. Your account does not have admin access.',
        actionHtml: '<a class="btn btn-primary" href="/dashboard/">Go to my dashboard</a><a class="btn btn-ghost" href="/courses#online-courses">Browse courses</a>'
      });
      return;
    }

    A.ctx.user = ctx.session.user;
    try {
      await initFn();
    } catch (err) {
      console.error('Admin page failed', err);
      view.innerHTML = '<div class="lms-alert lms-alert-error" role="alert">Something went wrong while loading this page: ' + A.esc(A.parseError(err)) + '</div>';
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { A.boot(); });
  } else {
    A.boot();
  }
})();
