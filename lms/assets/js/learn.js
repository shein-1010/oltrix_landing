/* ============================================================================
   Oltrix Education LMS - learning interface ( /learn/?course=<slug>&lesson=<id> )
   - Access is enforced twice: get_learning_course() refuses non-enrolled
     students, and stream-playback / resource-download verify enrolment again.
   - Videos: Vimeo player embed (domain-restricted, embed-only) controlled with
     the Vimeo Player.js API for resume + progress tracking.
   - Progress: saved to lesson_progress automatically (throttled, queued).
   ========================================================================== */
(function () {
  'use strict';

  if (window.OltrixLayout) OltrixLayout.mount({ active: 'courses' });

  var VIMEO_PLAYER_SRC = '/lms/assets/vendor/vimeo-player.min.js';
  var app = document.getElementById('learn-app');

  var state = {
    slug: '',
    user: null,
    course: null,
    chapters: [],
    flat: [],
    byId: {},
    chapterById: {},
    index: -1,
    collapsed: {},
    player: null,
    currentSeconds: 0,
    currentDuration: 0,
    videoRequestId: 0,
    saveChain: Promise.resolve(),
    lastSavedSecond: -1,
    saveTimer: null,
    certBusy: false,
    bound: false
  };

  function esc(v) { return LMS.esc(v); }
  function sb() { return LMS.sb(); }
  function current() { return state.index >= 0 ? state.flat[state.index] : null; }

  function alertHtml(type, message) {
    return '<div class="lms-alert lms-alert-' + type + '">' + esc(message) + '</div>';
  }

  function playerMessage(title, text, withRetry) {
    return '' +
      '<div class="learn-player-msg">' +
        '<svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="4" width="20" height="14" rx="2"/><path d="m10 8 5 3-5 3V8z"/><path d="M8 21h8"/></svg>' +
        '<strong>' + esc(title) + '</strong>' +
        '<p>' + esc(text) + '</p>' +
        (withRetry ? '<button type="button" class="btn btn-ghost btn-sm" data-video-retry>Try again</button>' : '') +
      '</div>';
  }

  /* ====================================================================== */
  /* INITIAL STATES                                                         */
  /* ====================================================================== */
  function renderCenteredCard(innerHtml) {
    app.innerHTML = '<div class="container" style="max-width:680px;padding-top:clamp(2rem,5vw,3.5rem)">' + innerHtml + '</div>';
  }

  function renderPaywall(course) {
    var canBuy = course && course.is_published && Number(course.price_paise) > 0;
    var priceText = course ? LMS.money(course.price_paise) : '';
    var html = '' +
      '<div class="lms-card" style="text-align:center;padding:clamp(1.75rem,4vw,2.75rem)">' +
        '<div class="lms-empty-icon" aria-hidden="true">' +
          '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>' +
        '</div>' +
        '<span class="lms-eyebrow">Enrolment required</span>' +
        '<h1 style="font-size:clamp(1.5rem,3vw,1.95rem);letter-spacing:-.03em">' + (course && course.title ? esc(course.title) : 'This course') + '</h1>' +
        '<p class="lms-muted" style="max-width:48ch;margin:0 auto .5rem">This course is only available to enrolled students. Enrol to unlock every chapter, video lesson and downloadable resource.</p>' +
        '<div id="paywall-msg" style="text-align:left;margin-top:1.1rem"></div>' +
        (canBuy
          ? '<div style="margin-top:1.25rem"><button type="button" class="btn btn-primary btn-lg" id="paywall-buy" data-paywall-buy="' + esc(course.slug) + '">Buy now \u00b7 ' + esc(priceText) + '</button>' +
            '<p class="lms-form-note" style="margin-top:.85rem">One-time payment. Secure checkout via Razorpay (UPI, cards, netbanking).</p></div>'
          : '<div style="margin-top:1.25rem"><a class="btn btn-ghost" href="/contact/?course=' + encodeURIComponent(course && course.slug || '') + '">Contact us about this course</a></div>') +
        '<div class="btn-row" style="justify-content:center;margin-top:1.25rem">' +
          '<a class="btn btn-ghost" href="/dashboard/courses/">Go to My Courses</a>' +
          '<a class="btn btn-ghost" href="/courses#online-courses">Browse courses</a>' +
        '</div>' +
      '</div>';
    renderCenteredCard(html);
  }

  function renderSimpleError(title, text, actionsHtml) {
    renderCenteredCard('' +
      '<div class="lms-card" style="text-align:center;padding:clamp(1.75rem,4vw,2.75rem)">' +
        '<div class="lms-empty-icon" aria-hidden="true">' +
          '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/></svg>' +
        '</div>' +
        '<h1 style="font-size:1.55rem;letter-spacing:-.025em">' + esc(title) + '</h1>' +
        '<p class="lms-muted" style="max-width:48ch;margin:0 auto">' + esc(text) + '</p>' +
        '<div class="btn-row" style="justify-content:center;margin-top:1.25rem">' + (actionsHtml || '<a class="btn btn-primary" href="/dashboard/courses/">Go to My Courses</a>') + '</div>' +
      '</div>');
  }

  /* ====================================================================== */
  /* PROGRESS HELPERS                                                       */
  /* ====================================================================== */
  function chapterOfLesson(lesson) {
    return (lesson && state.chapterById[lesson.chapterId]) || {};
  }

  function realChapters() {
    return state.chapters.filter(function (ch) { return !ch.is_intro; });
  }

  function realFlat() {
    return state.flat.filter(function (l) { return !chapterOfLesson(l).is_intro; });
  }

  function chapterLessons(ch) {
    return (ch && Array.isArray(ch.lessons)) ? ch.lessons : [];
  }

  /** A chapter is complete when all of its published lessons are completed. */
  function isChapterComplete(ch) {
    var list = chapterLessons(ch);
    if (!list.length) return false;
    for (var i = 0; i < list.length; i++) {
      if (!(list[i].progress && list[i].progress.completed)) return false;
    }
    return true;
  }

  /** A chapter counts as started once a lesson was opened or the video played. */
  function isChapterStarted(ch) {
    var list = chapterLessons(ch);
    for (var i = 0; i < list.length; i++) {
      var p = list[i].progress;
      if (p && (p.opened_at || p.completed || Number(p.position_seconds) > 0)) return true;
    }
    return false;
  }

  /** Intro is always open; a chapter unlocks when every earlier chapter is complete. */
  function isChapterUnlocked(ch) {
    if (!ch) return false;
    if (ch.is_intro) return true;
    var real = realChapters();
    for (var i = 0; i < real.length; i++) {
      if (real[i].id === ch.id) {
        for (var j = 0; j < i; j++) {
          if (!isChapterComplete(real[j])) return false;
        }
        return true;
      }
    }
    return false;
  }

  function isLessonUnlocked(lesson) {
    return !!lesson && isChapterUnlocked(chapterOfLesson(lesson));
  }

  function allCourseComplete() {
    var real = realChapters();
    if (!real.length) return false;
    return real.every(isChapterComplete);
  }

  function nextRealChapter(ch) {
    var real = realChapters();
    for (var i = 0; i < real.length; i++) {
      if (real[i].id === ch.id) return real[i + 1] || null;
    }
    return null;
  }

  function progressPct() {
    var list = realFlat();
    var total = list.length;
    if (!total) return 0;
    var done = list.filter(function (l) { return l.progress && l.progress.completed; }).length;
    return Math.round((100 * done) / total);
  }

  function completedCount() {
    return realFlat().filter(function (l) { return l.progress && l.progress.completed; }).length;
  }

  function realTotalCount() {
    return realFlat().length;
  }

  function queueSave(fields, targetLesson) {
    var lesson = targetLesson || current();
    if (!lesson || !state.course) return Promise.resolve(false);
    var prog = lesson.progress || (lesson.progress = {
      position_seconds: 0, duration_seconds: 0, completed: false, completed_at: null, opened_at: null, updated_at: null
    });
    // Optimistic local update so the UI reacts immediately.
    Object.keys(fields).forEach(function (k) { prog[k] = fields[k]; });
    prog.updated_at = new Date().toISOString();

    var row = { user_id: state.user.id, lesson_id: lesson.id, course_id: state.course.id };
    Object.keys(fields).forEach(function (k) { row[k] = fields[k]; });

    state.saveChain = state.saveChain.then(function () {
      return sb().from('lesson_progress').upsert(row, { onConflict: 'user_id,lesson_id' });
    }).then(function (res) {
      if (res && res.error) {
        console.warn('Progress save failed:', res.error.message || res.error);
        return false;
      }
      return true;
    }).catch(function (err) {
      console.warn('Progress save failed:', err && err.message ? err.message : err);
      return false;
    });
    return state.saveChain;
  }

  /** Mark a lesson/chapter as opened (started) the first time it is visited. */
  function markLessonOpened(lesson) {
    if (!lesson || !state.course) return;
    if (lesson.progress && lesson.progress.opened_at) return;
    queueSave({ opened_at: new Date().toISOString() }, lesson);
  }

  function snapshotPosition(targetLesson) {
    var lesson = targetLesson || current();
    if (!lesson) return null;
    var prog = lesson.progress || {};
    var dur = Number(state.currentDuration) > 0
      ? Math.floor(state.currentDuration)
      : (Number(lesson.duration_seconds) || Number(prog.duration_seconds) || 0);
    var pos = Number(state.currentSeconds) >= 0
      ? Math.floor(state.currentSeconds)
      : (Number(prog.position_seconds) || 0);
    return { pos: Math.max(0, Math.min(pos, 86400)), dur: Math.max(0, Math.min(dur, 86400)) };
  }

  /** Save the current playback position now (queued, throttled by caller). */
  function flushProgress(targetLesson) {
    var lesson = targetLesson || current();
    if (!lesson) return Promise.resolve(false);
    var snap = snapshotPosition(lesson);
    if (!snap) return Promise.resolve(false);
    if (snap.pos === state.lastSavedSecond) return state.saveChain;
    state.lastSavedSecond = snap.pos;
    // Never pass `completed` here: time updates must not overwrite completion.
    return queueSave({ position_seconds: snap.pos, duration_seconds: snap.dur }, lesson);
  }

  function maybeSaveOnTimeUpdate(lesson, seconds, duration) {
    if (typeof seconds !== 'number' || !isFinite(seconds)) return;
    state.currentSeconds = Math.max(0, seconds);
    if (typeof duration === 'number' && isFinite(duration) && duration > 0) state.currentDuration = duration;
    if (!lesson.progress || !lesson.progress.opened_at) markLessonOpened(lesson);
    var pos = Math.floor(state.currentSeconds);
    if (Math.abs(pos - state.lastSavedSecond) >= 5) {
      state.lastSavedSecond = pos;
      var dur = state.currentDuration > 0 ? Math.floor(state.currentDuration) : 0;
      queueSave({ position_seconds: Math.min(pos, 86400), duration_seconds: Math.min(Math.max(dur, 0), 86400) }, lesson);
    }
  }

  async function setCompleted(completed) {
    var lesson = current();
    if (!lesson) return;
    var snap = snapshotPosition();
    var dur = snap ? snap.dur : 0;
    var pos = snap ? snap.pos : 0;
    var openedAt = (lesson.progress && lesson.progress.opened_at) || new Date().toISOString();
    var fields;
    if (completed) {
      fields = { completed: true, completed_at: new Date().toISOString(), position_seconds: dur || pos, duration_seconds: dur, opened_at: openedAt };
    } else {
      fields = { completed: false, completed_at: null, position_seconds: pos, duration_seconds: dur, opened_at: openedAt };
    }
    var prev = {
      completed: !!(lesson.progress && lesson.progress.completed),
      completed_at: lesson.progress ? lesson.progress.completed_at : null,
      position_seconds: lesson.progress ? lesson.progress.position_seconds : 0,
      opened_at: lesson.progress ? lesson.progress.opened_at : null
    };
    var ok = await queueSave(fields);
    if (!ok) {
      if (lesson.progress) {
        lesson.progress.completed = prev.completed;
        lesson.progress.completed_at = prev.completed_at;
        lesson.progress.position_seconds = prev.position_seconds;
        lesson.progress.opened_at = prev.opened_at;
      }
      LMS.toast('Could not save your progress. Please check your connection and try again.', 'error');
      return;
    }
    if (completed) state.lastSavedSecond = fields.position_seconds;
    var ch = chapterOfLesson(lesson);
    var toastMsg;
    if (completed) {
      if (ch.is_intro) {
        toastMsg = 'Introduction completed.';
      } else {
        var next = nextRealChapter(ch);
        toastMsg = next ? 'Chapter completed. The next chapter is now unlocked.' : 'Chapter completed. You finished the course!';
      }
    } else {
      toastMsg = 'Marked as not completed.';
    }
    LMS.toast(toastMsg, completed ? 'success' : 'info');
    renderLessonMeta();
    renderCurriculum();
  }

  /* ====================================================================== */
  /* SHELL                                                                  */
  /* ====================================================================== */
  function renderShell() {
    app.innerHTML = '' +
      '<div class="container">' +
        '<div class="learn-top">' +
          '<a class="learn-back" href="/dashboard/courses/">' +
            '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>' +
            'My Courses' +
          '</a>' +
          '<span class="learn-course-name">' + esc(state.course.title) + '</span>' +
          '<div class="learn-progress-pill" title="Course progress">' +
            '<span data-overall-text>0% complete</span>' +
            '<div class="lms-progress"><span data-overall-bar style="width:0%"></span></div>' +
          '</div>' +
        '</div>' +
        '<div class="learn-grid">' +
          '<div class="learn-main">' +
            '<div class="learn-player" id="learn-player"></div>' +
            '<div class="learn-head">' +
              '<div><span class="learn-chapter-label" data-lesson-chapter></span><h1 data-lesson-title></h1></div>' +
              '<span class="learn-completed-tag lms-hidden" data-completed-tag>' +
                '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>Completed' +
              '</span>' +
            '</div>' +
            '<p class="learn-desc" data-lesson-desc></p>' +
            '<div class="learn-resources lms-hidden" data-resources></div>' +
            '<div class="learn-notes lms-hidden" data-notes></div>' +
            '<div class="learn-actions">' +
              '<div class="learn-actions-group">' +
                '<button type="button" class="btn btn-ghost" data-prev>' +
                  '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>' +
                  'Previous' +
                '</button>' +
                '<button type="button" class="btn btn-primary learn-btn-done" data-complete>' +
                  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>' +
                  '<span data-complete-label>Mark as Completed</span>' +
                '</button>' +
                '<button type="button" class="btn btn-ghost" data-next>Next' +
                  '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>' +
                '</button>' +
              '</div>' +
            '</div>' +
            '<div class="learn-certificate lms-hidden" data-certificate></div>' +
          '</div>' +
          '<aside class="learn-side" aria-label="Course contents">' +
            '<div class="learn-side-head">' +
              '<strong>Course content</strong>' +
              '<span data-side-summary></span>' +
            '</div>' +
            '<div class="learn-side-scroll" data-curriculum></div>' +
          '</aside>' +
        '</div>' +
      '</div>';
  }

  function renderProgressPills() {
    var pct = progressPct();
    var total = realTotalCount();
    var done = completedCount();
    var textEl = app.querySelector('[data-overall-text]');
    var barEl = app.querySelector('[data-overall-bar]');
    var summaryEl = app.querySelector('[data-side-summary]');
    if (textEl) textEl.textContent = pct + '% complete';
    if (barEl) barEl.style.width = pct + '%';
    if (summaryEl) summaryEl.textContent = done + ' of ' + total + ' lesson' + (total === 1 ? '' : 's') + ' completed';
  }

  function resourceListHtml(list) {
    return list.map(function (r) {
      var ext = String(r.file_ext || '').toLowerCase();
      return '' +
        '<div class="learn-resource">' +
          '<span class="learn-file-icon is-' + esc(ext) + '" aria-hidden="true">' + esc(ext || 'file') + '</span>' +
          '<span class="learn-res-info">' +
            '<strong>' + esc(r.title || r.file_name) + '</strong>' +
            '<span>' + esc(r.file_name) + (Number(r.file_size_bytes) > 0 ? ' \u00b7 ' + esc(LMS.fileSize(r.file_size_bytes)) : '') + '</span>' +
          '</span>' +
          '<button type="button" class="btn btn-ghost btn-sm" data-resource-id="' + esc(r.id) + '">Download</button>' +
        '</div>';
    }).join('');
  }

  function renderResources(lesson) {
    var host = app.querySelector('[data-resources]');
    if (!host) return;
    var chapter = state.chapterById[lesson.chapterId] || {};
    var chapterRes = Array.isArray(chapter.resources) ? chapter.resources : [];
    var lessonRes = Array.isArray(lesson.resources) ? lesson.resources : [];
    var html = '';
    if (lessonRes.length) {
      html += '<div class="learn-res-group"><span class="learn-res-label">Lesson resources</span>' + resourceListHtml(lessonRes) + '</div>';
    }
    if (chapterRes.length) {
      html += '<div class="learn-res-group"><span class="learn-res-label">Chapter resources</span>' + resourceListHtml(chapterRes) + '</div>';
    }
    if (!html) {
      host.classList.add('lms-hidden');
      host.innerHTML = '';
    } else {
      host.classList.remove('lms-hidden');
      host.innerHTML = '<h2>Downloadable resources</h2>' + html;
    }
  }

  /* ---- chapter notes (safe mini-markdown: ##, - lists, 1. lists, **bold**) */
  function inlineMd(text) {
    return esc(text).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  }

  function notesHtml(md) {
    var lines = String(md || '').replace(/\r\n?/g, '\n').split('\n');
    var out = [];
    var list = null;
    function closeList() {
      if (list) { out.push('</' + list + '>'); list = null; }
    }
    lines.forEach(function (raw) {
      var line = raw.trim();
      if (!line) { closeList(); return; }
      var h = line.match(/^#{2,4}\s+(.*)$/);
      if (h) { closeList(); out.push('<h3>' + inlineMd(h[1]) + '</h3>'); return; }
      var ol = line.match(/^\d+[.)]\s+(.*)$/);
      if (ol) {
        if (list !== 'ol') { closeList(); out.push('<ol>'); list = 'ol'; }
        out.push('<li>' + inlineMd(ol[1]) + '</li>');
        return;
      }
      var ul = line.match(/^[-*\u2022]\s+(.*)$/);
      if (ul) {
        if (list !== 'ul') { closeList(); out.push('<ul>'); list = 'ul'; }
        out.push('<li>' + inlineMd(ul[1]) + '</li>');
        return;
      }
      closeList();
      out.push('<p>' + inlineMd(line) + '</p>');
    });
    closeList();
    return out.join('');
  }

  function renderNotes(lesson) {
    var host = app.querySelector('[data-notes]');
    if (!host) return;
    var ch = chapterOfLesson(lesson);
    var notes = String((ch && ch.notes) || '').trim();
    if (!notes) {
      host.classList.add('lms-hidden');
      host.innerHTML = '';
      return;
    }
    host.classList.remove('lms-hidden');
    host.innerHTML = '<h2>Chapter notes</h2><div class="learn-notes-body">' + notesHtml(notes) + '</div>';
  }

  function fmtDate(value) {
    if (!value) return '';
    var d = new Date(value);
    if (isNaN(d.getTime())) return '';
    try {
      return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
    } catch (e) {
      return d.toISOString().slice(0, 10);
    }
  }

  function renderCertificate() {
    var host = app.querySelector('[data-certificate]');
    if (!host || !state.course) return;
    var cert = state.course.certificate || null;
    var real = realChapters();
    var total = real.length;
    var doneCh = real.filter(isChapterComplete).length;
    var complete = allCourseComplete();
    var html = '<h2>Course certificate</h2>';

    if (cert && cert.status !== 'rejected') {
      html += '' +
        '<div class="learn-cert-done">' +
          '<span class="learn-cert-icon" aria-hidden="true">' +
            '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="6"/><path d="M15.5 13 17 22l-5-3-5 3 1.5-9"/></svg>' +
          '</span>' +
          '<div>' +
            '<strong>Certificate application received</strong>' +
            '<p>We will email your certificate to <strong>' + esc(cert.email) + '</strong> within 3 days' +
              (fmtDate(cert.created_at) ? ' (applied on ' + esc(fmtDate(cert.created_at)) + ')' : '') + '.</p>' +
          '</div>' +
        '</div>';
      host.innerHTML = html;
      host.classList.remove('lms-hidden');
      return;
    }

    if (!complete) {
      var pct = total ? Math.round((100 * doneCh) / total) : 0;
      html += '' +
        '<p class="lms-muted" style="margin:0 0 .75rem">Complete all ' + total + ' chapters to apply for your course certificate. You have completed ' + doneCh + ' of ' + total + ' chapters.</p>' +
        '<div class="lms-progress" aria-hidden="true"><span style="width:' + pct + '%"></span></div>';
      host.innerHTML = html;
      host.classList.remove('lms-hidden');
      return;
    }

    var meta = (state.user && state.user.user_metadata) || {};
    var name = (cert && cert.full_name) || meta.full_name || '';
    var email = (cert && cert.email) || (state.user && state.user.email) || '';
    var mobile = (cert && cert.mobile) || '';
    html += '' +
      '<p class="lms-muted" style="margin:0 0 .9rem">You have completed all ' + total + ' chapters. Enter your details below and we will email your certificate to the address you provide within 3 days.</p>' +
      (cert && cert.status === 'rejected' ? alertHtml('warn', 'Your previous application was not approved. Please check your details and submit again.') : '') +
      '<form class="learn-cert-form" data-cert-form novalidate>' +
        '<div class="form-grid">' +
          '<div class="field field-full">' +
            '<label for="cert-name">Full name (as it should appear on the certificate)</label>' +
            '<input class="input" id="cert-name" name="full_name" type="text" required maxlength="120" autocomplete="name" value="' + esc(name) + '">' +
          '</div>' +
          '<div class="field">' +
            '<label for="cert-email">Email address</label>' +
            '<input class="input" id="cert-email" name="email" type="email" required maxlength="254" autocomplete="email" value="' + esc(email) + '">' +
          '</div>' +
          '<div class="field">' +
            '<label for="cert-mobile">Mobile number</label>' +
            '<input class="input" id="cert-mobile" name="mobile" type="tel" required maxlength="20" autocomplete="tel" value="' + esc(mobile) + '">' +
          '</div>' +
        '</div>' +
        '<div data-cert-msg style="margin-top:.85rem"></div>' +
        '<div class="learn-cert-actions">' +
          '<button type="submit" class="btn btn-primary" data-cert-submit>Apply for certificate</button>' +
          '<span class="lms-small lms-muted">We email your certificate within 3 days.</span>' +
        '</div>' +
      '</form>';
    host.innerHTML = html;
    host.classList.remove('lms-hidden');
  }

  async function submitCertificate(form) {
    if (!form || state.certBusy) return;
    var msg = form.querySelector('[data-cert-msg]');
    var btn = form.querySelector('[data-cert-submit]');
    var fields = ['full_name', 'email', 'mobile'];
    fields.forEach(function (n) {
      var el = form.elements[n];
      if (el) el.removeAttribute('aria-invalid');
    });
    var payload = {
      course: state.slug,
      full_name: String((form.elements.full_name && form.elements.full_name.value) || '').replace(/\s+/g, ' ').trim(),
      email: String((form.elements.email && form.elements.email.value) || '').trim(),
      mobile: String((form.elements.mobile && form.elements.mobile.value) || '').trim()
    };
    var digits = payload.mobile.replace(/\D/g, '');
    var bad = null;
    if (payload.full_name.length < 2) bad = { name: 'full_name', message: 'Enter your full name as it should appear on the certificate.' };
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(payload.email)) bad = { name: 'email', message: 'Enter a valid email address.' };
    else if (!/^[+\d\s\-().]+$/.test(payload.mobile) || digits.length < 10 || digits.length > 15) bad = { name: 'mobile', message: 'Enter a valid mobile number (10-15 digits, with country code if outside India).' };
    if (bad) {
      var badEl = form.elements[bad.name];
      if (badEl) { badEl.setAttribute('aria-invalid', 'true'); badEl.focus(); }
      if (msg) msg.innerHTML = alertHtml('error', bad.message);
      return;
    }

    state.certBusy = true;
    var restore = LMS.setBusy(btn, true, 'Submitting\u2026');
    if (msg) msg.innerHTML = '';
    try {
      var res = await LMS.callFn('certificate-request', payload);
      var application = (res && res.application) || {
        full_name: payload.full_name, email: payload.email, mobile: payload.mobile,
        status: 'pending', created_at: new Date().toISOString()
      };
      state.course.certificate = application;
      LMS.toast(res && res.already_submitted ? 'You have already applied for your certificate.' : 'Certificate application received. We will email your certificate within 3 days.', 'success');
      state.certBusy = false;
      renderCertificate();
    } catch (err) {
      state.certBusy = false;
      restore();
      var fieldName = err && err.data && err.data.field;
      if (fieldName && form.elements[fieldName]) {
        form.elements[fieldName].setAttribute('aria-invalid', 'true');
        form.elements[fieldName].focus();
      }
      var message = LMS.messageOf(err) || 'Could not submit your application. Please try again.';
      if (msg) msg.innerHTML = alertHtml('error', message);
    }
  }

  function renderLessonMeta() {
    var lesson = current();
    if (!lesson) return;
    var completed = !!(lesson.progress && lesson.progress.completed);

    var chapterEl = app.querySelector('[data-lesson-chapter]');
    var titleEl = app.querySelector('[data-lesson-title]');
    var descEl = app.querySelector('[data-lesson-desc]');
    var tagEl = app.querySelector('[data-completed-tag]');
    var completeBtn = app.querySelector('[data-complete]');
    var completeLabel = app.querySelector('[data-complete-label]');
    var prevBtn = app.querySelector('[data-prev]');
    var nextBtn = app.querySelector('[data-next]');
    var ch = chapterOfLesson(lesson);

    if (chapterEl) chapterEl.textContent = ch.is_intro ? (ch.title || 'Introduction') : (ch.title || lesson.chapterTitle);
    if (titleEl) titleEl.textContent = lesson.title;
    if (descEl) {
      var desc = String(lesson.description || '').trim();
      descEl.textContent = desc || 'No description has been added for this lesson yet.';
      if (!desc) descEl.classList.add('lms-muted'); else descEl.classList.remove('lms-muted');
    }
    if (tagEl) tagEl.classList.toggle('lms-hidden', !completed);
    if (completeBtn) {
      completeBtn.classList.toggle('btn-primary', !completed);
      completeBtn.classList.toggle('learn-btn-done', !completed);
      completeBtn.classList.toggle('btn-ghost', completed);
      completeBtn.setAttribute('aria-pressed', String(completed));
    }
    if (completeLabel) completeLabel.textContent = completed ? 'Mark as not completed' : 'Mark as Completed';
    if (prevBtn) prevBtn.disabled = state.index <= 0;
    if (nextBtn) {
      var nextLesson = state.flat[state.index + 1] || null;
      var nextLocked = !!nextLesson && !isLessonUnlocked(nextLesson);
      nextBtn.disabled = !nextLesson || nextLocked;
      if (nextLocked) nextBtn.setAttribute('title', 'Complete this chapter to unlock the next one');
      else nextBtn.removeAttribute('title');
    }

    renderResources(lesson);
    renderNotes(lesson);
    renderCertificate();
    renderProgressPills();
  }

  var LOCK_SVG = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';

  function chapterHeading(ch) {
    if (ch.is_intro) return { label: '', title: ch.title || 'Introduction' };
    var m = String(ch.title || '').match(/^Chapter\s+([0-9]+)\s*[:\-\u2013]\s*(.+)$/i);
    if (m) return { label: 'Chapter ' + m[1], title: m[2] };
    return { label: '', title: ch.title || '' };
  }

  function renderCurriculum() {
    var host = app.querySelector('[data-curriculum]');
    if (!host) return;
    host.innerHTML = state.chapters.map(function (ch) {
      var lessons = Array.isArray(ch.lessons) ? ch.lessons : [];
      var unlocked = isChapterUnlocked(ch);
      var complete = isChapterComplete(ch);
      var started = isChapterStarted(ch);
      var collapsed = !!state.collapsed[ch.id] || !unlocked;
      var doneInCh = lessons.filter(function (l) { return l.progress && l.progress.completed; }).length;
      var head = chapterHeading(ch);
      var rows = lessons.map(function (l) {
        var g = state.byId[l.id];
        var active = g === state.index;
        var done = !!(l.progress && l.progress.completed);
        var status = done ? '\u2713' : String(g + 1);
        return '' +
          '<button type="button" class="learn-lesson-btn' + (active ? ' is-active' : '') + (done ? ' is-done' : '') + '" data-lesson-id="' + esc(l.id) + '"' + (active ? ' aria-current="true"' : '') + '>' +
            '<span class="learn-lesson-status" aria-hidden="true">' + status + '</span>' +
            '<span class="learn-lesson-title">' + esc(l.title) + '</span>' +
            (Number(l.duration_seconds) > 0 ? '<span class="learn-lesson-dur">' + esc(LMS.duration(l.duration_seconds)) + '</span>' : '') +
          '</button>';
      }).join('');
      var metaText;
      if (!unlocked) metaText = LOCK_SVG;
      else if (complete) metaText = '\u2713';
      else if (ch.is_intro) metaText = (lessons.length ? doneInCh + '/' + lessons.length : '');
      else metaText = doneInCh + '/' + lessons.length + (started ? ' \u00b7 started' : '');
      var body = (collapsed || !unlocked) ? '' :
        '<div class="learn-lessons">' + (rows || '<span class="lms-small lms-muted" style="display:block;padding:.4rem .6rem">Lessons are being added.</span>') + '</div>';
      return '' +
        '<div class="learn-chapter' + (unlocked ? '' : ' is-locked') + (complete ? ' is-complete' : '') + '">' +
          (unlocked
            ? '<button type="button" class="learn-chapter-btn" data-chapter-toggle="' + esc(ch.id) + '" aria-expanded="' + String(!collapsed) + '">' +
                '<span class="learn-chapter-name">' +
                  (head.label ? '<span class="learn-chapter-num">' + esc(head.label) + '</span>' : '') +
                  '<strong>' + esc(head.title) + '</strong>' +
                '</span>' +
                '<span class="learn-chapter-meta">' + metaText + (collapsed ? ' \u25B8' : ' \u25BE') + '</span>' +
              '</button>'
            : '<div class="learn-chapter-btn is-disabled" title="Complete the previous chapter to unlock">' +
                '<span class="learn-chapter-name">' +
                  (head.label ? '<span class="learn-chapter-num">' + esc(head.label) + '</span>' : '') +
                  '<strong>' + esc(head.title) + '</strong>' +
                '</span>' +
                '<span class="learn-chapter-meta">' + metaText + '</span>' +
              '</div>') +
          body +
        '</div>';
    }).join('');
  }

  /* ====================================================================== */
  /* VIDEO                                                                  */
  /* ====================================================================== */
  function tearDownVideo() {
    if (state.player) {
      var player = state.player;
      state.player = null;
      try {
        var destroyed = player.destroy();
        if (destroyed && typeof destroyed.catch === 'function') destroyed.catch(function () { /* ignore */ });
      } catch (e) { /* ignore */ }
    }
  }

  function playerHost() { return document.getElementById('learn-player'); }

  async function loadVideo() {
    var lesson = current();
    var host = playerHost();
    if (!lesson || !host) return;
    var requestId = ++state.videoRequestId;
    tearDownVideo();

    // Seed the position from saved progress so navigation/completion saves
    // never overwrite it with zero before the player reports its own time.
    state.currentSeconds = Math.max(0, Number(lesson.progress && lesson.progress.position_seconds) || 0);
    state.currentDuration = Math.max(
      0,
      Number(lesson.duration_seconds) || Number(lesson.progress && lesson.progress.duration_seconds) || 0
    );

    if (!lesson.has_video) {
      host.innerHTML = playerMessage(
        'Video coming soon',
        'The video for this lesson has not been published yet. You can still read the description, download resources and mark the lesson as completed.',
        false
      );
      return;
    }

    host.innerHTML = LMS.loadingBlock('Preparing your video\u2026');

    var data;
    try {
      data = await LMS.callFn('stream-playback', { lesson_id: lesson.id });
    } catch (err) {
      if (requestId !== state.videoRequestId) return;
      var processing = err && err.code === 'video_processing';
      var locked = err && err.code === 'chapter_locked';
      var msg = err && err.code === 'not_enrolled'
        ? 'You no longer have access to this course.'
        : (locked
          ? 'Complete the previous chapter to unlock this lesson.'
          : (processing ? 'This video is still being processed. Please try again in a few minutes.' : (LMS.messageOf(err) || 'Could not load this video.')));
      host.innerHTML = playerMessage(locked ? 'Chapter locked' : (processing ? 'Video is processing' : 'Video unavailable'), msg, err && err.code !== 'not_enrolled' && !locked);
      return;
    }
    if (requestId !== state.videoRequestId) return;
    if (!data || !data.embed_url) {
      host.innerHTML = playerMessage('Video unavailable', 'Could not load this video. Please try again.', true);
      return;
    }

    // No referrerpolicy override here: Vimeo's domain-level privacy checks the
    // page domain from the Referer header.
    host.innerHTML = '<iframe id="learn-video" class="learn-vimeo-frame" src="' + esc(data.embed_url) + '"' +
      ' title="' + esc(lesson.title || 'Lesson video') + '"' +
      ' allow="autoplay; fullscreen; picture-in-picture" allowfullscreen></iframe>';

    var iframe = document.getElementById('learn-video');
    if (!iframe) return;

    try {
      await LMS.loadScript(VIMEO_PLAYER_SRC);
    } catch (e) { /* handled below */ }
    if (requestId !== state.videoRequestId) return;
    if (!window.Vimeo || !window.Vimeo.Player) {
      host.innerHTML = playerMessage('Playback error', 'The video player could not be loaded. Please check your connection and try again.', true);
      return;
    }

    var player;
    try {
      player = new window.Vimeo.Player(iframe);
    } catch (e) {
      host.innerHTML = playerMessage('Playback error', 'The video player could not be loaded. Please refresh the page and try again.', true);
      return;
    }
    state.player = player;

    function isCurrent() {
      return requestId === state.videoRequestId && current() === lesson;
    }

    player.on('timeupdate', function (ev) {
      if (!isCurrent()) return;
      maybeSaveOnTimeUpdate(lesson, ev && ev.seconds, ev && ev.duration);
    });
    player.on('pause', function () {
      if (!isCurrent()) return;
      flushProgress(lesson);
    });
    player.on('ended', function () {
      if (!isCurrent()) return;
      var dur = state.currentDuration > 0 ? Math.floor(state.currentDuration) : 0;
      var already = !!(lesson.progress && lesson.progress.completed);
      if (already) return;
      state.lastSavedSecond = dur;
      queueSave({
        position_seconds: Math.min(dur, 86400),
        duration_seconds: Math.min(dur, 86400),
        completed: true,
        completed_at: new Date().toISOString()
      }, lesson).then(function (ok) {
        if (ok && isCurrent()) {
          LMS.toast('Lesson completed.', 'success');
          renderLessonMeta();
          renderCurriculum();
        }
      });
    });
    player.on('error', function () {
      if (!isCurrent()) return;
      host.innerHTML = playerMessage('Playback error', 'The video could not be played. Please try again.', true);
    });

    // Resume playback from the saved position once the player is ready.
    player.ready().then(function () {
      if (!isCurrent()) return null;
      return Promise.all([
        player.getDuration().catch(function () { return 0; }),
        player.getCurrentTime().catch(function () { return 0; })
      ]);
    }).then(function (vals) {
      if (!isCurrent() || !vals) return;
      var dur = Number(vals[0]) || 0;
      if (dur > 0) state.currentDuration = dur;
      var saved = Number(lesson.progress && lesson.progress.position_seconds) || 0;
      var completed = !!(lesson.progress && lesson.progress.completed);
      if (!completed && saved > 5 && dur > 0 && saved < dur - 5) {
        state.currentSeconds = saved;
        try {
          var seek = player.setCurrentTime(saved);
          if (seek && typeof seek.catch === 'function') seek.catch(function () { /* ignore */ });
        } catch (e) { /* ignore */ }
      }
    }).catch(function () { /* ignore */ });
  }

  /* ====================================================================== */
  /* LESSON NAVIGATION                                                      */
  /* ====================================================================== */
  async function selectLesson(index) {
    if (index < 0 || index >= state.flat.length || index === state.index) return;
    var target = state.flat[index];
    if (!isLessonUnlocked(target)) {
      LMS.toast('Complete the previous chapter to unlock this lesson.', 'info');
      return;
    }
    await flushProgress();
    state.index = index;
    state.lastSavedSecond = -1;
    var lesson = current();
    markLessonOpened(lesson);
    try {
      var url = new URL(window.location.href);
      url.searchParams.set('course', state.slug);
      url.searchParams.set('lesson', lesson.id);
      window.history.replaceState({}, '', url.pathname + '?' + url.searchParams.toString());
    } catch (e) { /* ignore */ }
    renderLessonMeta();
    renderCurriculum();
    loadVideo();
    var side = app.querySelector('.learn-side-scroll');
    if (side) {
      var activeBtn = side.querySelector('.learn-lesson-btn.is-active');
      if (activeBtn && activeBtn.scrollIntoView) {
        try { activeBtn.scrollIntoView({ block: 'nearest' }); } catch (e) { /* ignore */ }
      }
    }
    var top = app.querySelector('.learn-top');
    if (top && window.scrollY > top.offsetTop + 240) {
      window.scrollTo({ top: Math.max(0, top.offsetTop - 90), behavior: 'smooth' });
    }
  }

  async function downloadResource(resourceId, btn) {
    if (!resourceId) return;
    var restore = LMS.setBusy(btn, true, 'Preparing\u2026');
    try {
      var data = await LMS.callFn('resource-download', { resource_id: resourceId });
      if (!data || !data.url) throw new Error('No download link was returned.');
      var a = document.createElement('a');
      a.href = data.url;
      a.target = '_blank';
      a.rel = 'noopener';
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      window.setTimeout(function () { if (a.parentNode) a.parentNode.removeChild(a); }, 1500);
      LMS.toast('Download started: ' + (data.file_name || 'file'), 'success');
    } catch (err) {
      LMS.toast(LMS.messageOf(err) || 'Could not prepare the download.', 'error');
    } finally {
      restore();
    }
  }

  function bindEvents() {
    if (state.bound) return;
    state.bound = true;

    app.addEventListener('click', function (e) {
      var t = e.target;
      if (!t || !t.closest) return;

      var lessonBtn = t.closest('[data-lesson-id]');
      if (lessonBtn && app.contains(lessonBtn)) {
        var id = lessonBtn.getAttribute('data-lesson-id');
        if (Object.prototype.hasOwnProperty.call(state.byId, id)) selectLesson(state.byId[id]);
        return;
      }
      var chapterBtn = t.closest('[data-chapter-toggle]');
      if (chapterBtn && app.contains(chapterBtn)) {
        var cid = chapterBtn.getAttribute('data-chapter-toggle');
        state.collapsed[cid] = !state.collapsed[cid];
        renderCurriculum();
        return;
      }
      var resBtn = t.closest('[data-resource-id]');
      if (resBtn && app.contains(resBtn)) {
        downloadResource(resBtn.getAttribute('data-resource-id'), resBtn);
        return;
      }
      var prevBtn = t.closest('[data-prev]');
      if (prevBtn && app.contains(prevBtn)) {
        if (state.index > 0) selectLesson(state.index - 1);
        return;
      }
      var nextBtn = t.closest('[data-next]');
      if (nextBtn && app.contains(nextBtn)) {
        if (state.index < state.flat.length - 1) selectLesson(state.index + 1);
        return;
      }
      var completeBtn = t.closest('[data-complete]');
      if (completeBtn && app.contains(completeBtn)) {
        var lesson = current();
        if (lesson) setCompleted(!(lesson.progress && lesson.progress.completed));
        return;
      }
      var retryBtn = t.closest('[data-video-retry]');
      if (retryBtn && app.contains(retryBtn)) {
        loadVideo();
        return;
      }
    });

    app.addEventListener('submit', function (e) {
      var form = e.target && e.target.closest ? e.target.closest('[data-cert-form]') : null;
      if (!form || !app.contains(form)) return;
      e.preventDefault();
      submitCertificate(form);
    });

    // Save progress when the student leaves the page or switches tabs.
    window.addEventListener('pagehide', function () { flushProgress(); });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') flushProgress();
    });
  }

  /* ====================================================================== */
  /* BOOT                                                                   */
  /* ====================================================================== */
  function pickInitialIndex() {
    var wanted = LMS.param('lesson');
    if (wanted && Object.prototype.hasOwnProperty.call(state.byId, wanted)) {
      var wantedLesson = state.flat[state.byId[wanted]];
      if (isLessonUnlocked(wantedLesson)) return wantedLesson.globalIndex;
    }

    var withProgress = state.flat.filter(function (l) { return l.progress && l.progress.updated_at; });
    withProgress.sort(function (a, b) {
      return new Date(b.progress.updated_at).getTime() - new Date(a.progress.updated_at).getTime();
    });
    // Resume the lesson they were last watching, if it is unlocked and unfinished.
    for (var i = 0; i < withProgress.length; i++) {
      if (!withProgress[i].progress.completed && isLessonUnlocked(withProgress[i])) return withProgress[i].globalIndex;
    }
    // Otherwise the first incomplete unlocked lesson...
    for (var j = 0; j < state.flat.length; j++) {
      if (!(state.flat[j].progress && state.flat[j].progress.completed) && isLessonUnlocked(state.flat[j])) return j;
    }
    // ...or the most recently touched unlocked lesson if the course is finished.
    for (var k = 0; k < withProgress.length; k++) {
      if (isLessonUnlocked(withProgress[k])) return withProgress[k].globalIndex;
    }
    return 0;
  }

  async function loadCourse() {
    app.innerHTML = '<div class="container">' + LMS.loadingBlock('Loading your course\u2026') + '</div>';
    var data;
    try {
      data = await LMS.rpc('get_learning_course', { p_slug: state.slug });
    } catch (err) {
      renderSimpleError('Could not load this course', 'Please check your connection and try again.',
        '<button type="button" class="btn btn-primary" id="learn-retry">Try again</button>' +
        '<a class="btn btn-ghost" href="/dashboard/courses/">Go to My Courses</a>');
      var retry = document.getElementById('learn-retry');
      if (retry) retry.addEventListener('click', loadCourse);
      return;
    }

    var error = data && data.error;
    if (error === 'not_authenticated') {
      window.location.replace('/login?next=' + encodeURIComponent(window.location.pathname + window.location.search));
      return;
    }
    if (error === 'not_found') {
      renderSimpleError('Course not found', 'This course does not exist or has been removed.',
        '<a class="btn btn-primary" href="/dashboard/courses/">Go to My Courses</a><a class="btn btn-ghost" href="/courses#online-courses">Browse courses</a>');
      return;
    }
    if (error === 'not_enrolled') {
      renderPaywall(data.course || null);
      return;
    }
    if (error || !data || !data.course) {
      renderSimpleError('Could not open this course', 'Something went wrong while loading your course. Please try again.',
        '<button type="button" class="btn btn-primary" id="learn-retry">Try again</button>');
      var retry2 = document.getElementById('learn-retry');
      if (retry2) retry2.addEventListener('click', loadCourse);
      return;
    }

    state.course = data.course;
    state.chapters = Array.isArray(data.chapters) ? data.chapters : [];
    // Normalise: lessons sorted by position (already sorted by the RPC).
    state.flat = [];
    state.byId = {};
    state.chapterById = {};
    state.chapters.forEach(function (ch) {
      ch.lessons = Array.isArray(ch.lessons) ? ch.lessons : [];
      state.chapterById[ch.id] = ch;
      ch.lessons.forEach(function (l) {
        var item = {
          id: l.id,
          title: l.title,
          description: l.description,
          position: l.position,
          duration_seconds: l.duration_seconds,
          has_video: l.has_video,
          resources: l.resources || [],
          progress: l.progress || null,
          chapterId: ch.id,
          chapterTitle: ch.title,
          globalIndex: state.flat.length
        };
        state.byId[l.id] = state.flat.length;
        state.flat.push(item);
      });
    });
    // Use the normalised lesson objects inside chapters so progress updates
    // are shared between the sidebar and the main panel.
    state.chapters.forEach(function (ch) {
      ch.lessons = state.flat.filter(function (l) { return l.chapterId === ch.id; });
    });

    if (!state.flat.length) {
      renderSimpleError('Course content coming soon', 'This course does not have any published lessons yet. Check back shortly.',
        '<a class="btn btn-primary" href="/dashboard/courses/">Go to My Courses</a>');
      return;
    }

    state.index = -1;
    renderShell();
    bindEvents();

    var start = pickInitialIndex();
    state.index = start;
    state.lastSavedSecond = -1;
    var lesson = current();
    markLessonOpened(lesson);
    try {
      var url = new URL(window.location.href);
      url.searchParams.set('course', state.slug);
      url.searchParams.set('lesson', lesson.id);
      window.history.replaceState({}, '', url.pathname + '?' + url.searchParams.toString());
    } catch (e) { /* ignore */ }

    renderLessonMeta();
    renderCurriculum();
    loadVideo();
  }

  async function boot() {
    if (!app) return;
    if (!LMS.isConfigured()) {
      app.innerHTML = '<div class="container" style="padding-top:2rem">' + LMS.setupBanner() + '</div>';
      return;
    }
    state.slug = (LMS.param('course') || '').trim().toLowerCase();
    if (!state.slug || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(state.slug)) {
      renderSimpleError('No course selected', 'Open a course from My Courses to start learning.',
        '<a class="btn btn-primary" href="/dashboard/courses/">Go to My Courses</a><a class="btn btn-ghost" href="/courses#online-courses">Browse courses</a>');
      return;
    }

    var session = await LMS.requireAuth();
    if (!session) return;
    state.user = session.user;

    // Paywall purchase button (enrolled students never reach this state again
    // without the RPC returning the full course).
    app.addEventListener('click', function (e) {
      var btn = e.target.closest && e.target.closest('[data-paywall-buy]');
      if (!btn) return;
      var msgEl = document.getElementById('paywall-msg');
      LMS_CHECKOUT.purchase(btn.getAttribute('data-paywall-buy'), {
        button: btn,
        onStatus: function (event, detail) {
          if (!msgEl) return;
          if (event === 'verifying') msgEl.innerHTML = alertHtml('info', 'Verifying your payment\u2026');
          else if (event === 'cancelled') msgEl.innerHTML = alertHtml('info', 'Checkout closed. You can enrol anytime.');
          else if (event === 'error') msgEl.innerHTML = alertHtml('error', (detail && detail.message) || 'The payment could not be completed.');
        }
      });
    });

    await loadCourse();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
