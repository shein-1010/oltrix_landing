/* ============================================================================
   Oltrix Education LMS - admin content & operations pages
   Registers: admin-lessons, admin-materials, admin-students, admin-payments
   Requires admin-core.js (window.LMS_ADMIN) to be loaded first.
   ========================================================================== */
(function () {
  'use strict';

  var A = window.LMS_ADMIN;
  if (!A) return;

  function esc(v) { return A.esc(v); }
  function sb() { return A.sb(); }
  function money(p) { return LMS.money(p); }

  /* ---- shared little helpers ---------------------------------------------- */
  function optionsHtml(items, valueKey, labelFn, selected) {
    return items.map(function (it) {
      var v = it[valueKey];
      return '<option value="' + esc(v) + '"' + (v === selected ? ' selected' : '') + '>' + esc(labelFn(it)) + '</option>';
    }).join('');
  }

  function findById(list, id) {
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }

  function paginate(list, page, size) {
    var total = list.length;
    var pages = Math.max(1, Math.ceil(total / size));
    var p = Math.min(Math.max(0, page), pages - 1);
    var start = p * size;
    return { items: list.slice(start, start + size), page: p, pages: pages, total: total, from: total ? start + 1 : 0, to: Math.min(start + size, total) };
  }

  function pagerHtml(info, pageAttr, noun) {
    if (info.total <= 0) return '';
    var html = '<div class="lms-pager">' +
      '<span class="lms-small lms-muted">Showing ' + info.from + '\u2013' + info.to + ' of ' + info.total + ' ' + esc(noun) + '</span>' +
      '<div class="lms-order-btns">' +
        '<button type="button" class="btn btn-ghost btn-sm" ' + pageAttr + '="' + (info.page - 1) + '"' + (info.page <= 0 ? ' disabled' : '') + '>Previous</button>' +
        '<span class="lms-small lms-muted" style="align-self:center;padding:0 .35rem">Page ' + (info.page + 1) + ' of ' + info.pages + '</span>' +
        '<button type="button" class="btn btn-ghost btn-sm" ' + pageAttr + '="' + (info.page + 1) + '"' + (info.page >= info.pages - 1 ? ' disabled' : '') + '>Next</button>' +
      '</div>' +
    '</div>';
    return html;
  }

  function extOf(name) {
    var base = String(name || '').split(/[\\/]/).pop() || '';
    var dot = base.lastIndexOf('.');
    if (dot <= 0 || dot === base.length - 1) return '';
    return base.slice(dot + 1).toLowerCase();
  }

  function prettyError(err) {
    var msg = A.parseError(err);
    var low = String(msg).toLowerCase();
    if (low.indexOf('failed to fetch') !== -1 || low.indexOf('networkerror') !== -1) return 'Network error. Please check your connection and try again.';
    return msg;
  }

  /* ====================================================================== */
  /* LESSONS                                                                */
  /* ====================================================================== */
  var lsCourses = [];
  var lsCurrent = null;
  var lsChapters = [];
  var lsLessons = [];
  var YT_ID_RE = /^[A-Za-z0-9_-]{11}$/;

  /** Accept a YouTube link (watch, youtu.be, shorts, live, embed) or an 11-char ID. */
  function parseYouTubeInput(value) {
    var raw = String(value || '').trim();
    if (!raw) return null;
    if (YT_ID_RE.test(raw)) return raw;
    raw = raw.replace(/^[<"'\s]+|[>"'\s]+$/g, '');
    if (/^(?:www\.|m\.|music\.|gaming\.)?youtu(?:be\.com|\.be)\//i.test(raw)) raw = 'https://' + raw;
    var url;
    try { url = new URL(raw); } catch (e) { return null; }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    var host = url.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '').replace(/^music\./, '').replace(/^gaming\./, '');
    if (host === 'youtu.be') {
      var shortId = url.pathname.split('/').filter(Boolean)[0] || '';
      return YT_ID_RE.test(shortId) ? shortId : null;
    }
    if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      var v = url.searchParams.get('v');
      if (v && YT_ID_RE.test(v)) return v;
      var parts = url.pathname.split('/').filter(Boolean);
      if (parts.length >= 2 && ['shorts', 'embed', 'live', 'v'].indexOf(parts[0].toLowerCase()) !== -1 && YT_ID_RE.test(parts[1])) {
        return parts[1];
      }
    }
    return null;
  }

  function youTubeThumb(id) {
    return 'https://i.ytimg.com/vi/' + encodeURIComponent(id) + '/hqdefault.jpg';
  }

  function lessonsOfChapter(chapterId) {
    return lsLessons.filter(function (l) { return l.chapter_id === chapterId; });
  }

  function nextPositionFor(chapterId, ignoreId) {
    var max = 0;
    lsLessons.forEach(function (l) {
      if (l.chapter_id === chapterId && l.id !== ignoreId) max = Math.max(max, Number(l.position) || 0);
    });
    return max + 1;
  }

  function lessonVideoBadge(lesson) {
    if (lesson.video_uid) {
      return '<span class="lms-badge is-success">YouTube</span>' +
        '<div class="lms-small is-mono" style="margin-top:.25rem">' + esc(String(lesson.video_uid)) + '</div>';
    }
    return '<span class="lms-badge is-neutral">No video</span>';
  }

  function renderLessons() {
    var body = A.view().querySelector('[data-lessons-body]');
    if (!body) return;

    if (!lsChapters.length) {
      body.innerHTML = LMS.emptyState({
        title: 'Add a chapter first',
        text: 'Lessons live inside chapters. Create at least one chapter for this course, then come back to add lessons and videos.',
        actionHtml: '<a class="btn btn-primary" href="/admin/chapters/?course=' + encodeURIComponent(lsCurrent.slug) + '">Manage chapters</a>'
      });
      return;
    }

    var rows = lsChapters.map(function (ch) {
      var list = lessonsOfChapter(ch.id);
      var head = '<tr><td colspan="6" style="background:var(--soft);border-top:1px solid var(--line);border-bottom:1px solid var(--line)">' +
        '<div style="display:flex;align-items:center;justify-content:space-between;gap:.75rem;flex-wrap:wrap">' +
          '<div><strong>' + esc(ch.title) + '</strong> ' +
            '<span class="lms-small lms-muted">\u00b7 ' + list.length + ' lesson' + (list.length === 1 ? '' : 's') +
            (ch.is_published ? '' : ' \u00b7 chapter is a draft') + '</span></div>' +
          '<button type="button" class="btn btn-ghost btn-sm" data-add-lesson="' + esc(ch.id) + '">+ Add lesson</button>' +
        '</div>' +
      '</td></tr>';

      if (!list.length) {
        return head + '<tr><td colspan="6" class="is-muted" style="padding-left:1.5rem;font-size:.85rem">No lessons in this chapter yet. Click \u201cAdd lesson\u201d to create one.</td></tr>';
      }

      var lessonRows = list.map(function (l, idx) {
        var desc = String(l.description || '').replace(/\s+/g, ' ').trim();
        var snippet = desc.length > 90 ? desc.slice(0, 90) + '\u2026' : desc;
        return '<tr>' +
          '<td><div class="lms-order-btns">' +
            '<button type="button" class="btn-icon" data-move-lesson="up" data-id="' + esc(l.id) + '" aria-label="Move lesson up" title="Move up"' + (idx === 0 ? ' disabled' : '') + '><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m18 15-6-6-6 6"/></svg></button>' +
            '<button type="button" class="btn-icon" data-move-lesson="down" data-id="' + esc(l.id) + '" aria-label="Move lesson down" title="Move down"' + (idx === list.length - 1 ? ' disabled' : '') + '><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg></button>' +
          '</div></td>' +
          '<td><div class="lms-two-line"><strong>' + esc(l.title) + '</strong>' + (snippet ? '<span>' + esc(snippet) + '</span>' : '') + '</div></td>' +
          '<td><div class="lms-video-cell">' + lessonVideoBadge(l) +
            '<button type="button" class="btn btn-ghost btn-sm" data-video-lesson="' + esc(l.id) + '">' + (l.video_uid ? 'Change video' : 'Add video') + '</button>' +
          '</div></td>' +
          '<td class="lms-nowrap is-muted">' + (Number(l.duration_seconds) > 0 ? esc(LMS.duration(l.duration_seconds)) : '\u2014') + '</td>' +
          '<td><span class="lms-badge ' + (l.is_published ? 'is-success' : 'is-neutral') + '">' + (l.is_published ? 'Published' : 'Draft') + '</span></td>' +
          '<td><div class="lms-table-actions">' +
            '<button type="button" class="btn btn-ghost btn-sm" data-edit-lesson="' + esc(l.id) + '">Edit</button>' +
            '<button type="button" class="btn btn-ghost btn-sm" data-toggle-lesson="' + esc(l.id) + '">' + (l.is_published ? 'Unpublish' : 'Publish') + '</button>' +
            '<button type="button" class="btn-icon is-danger" data-delete-lesson="' + esc(l.id) + '" title="Delete lesson" aria-label="Delete lesson"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/></svg></button>' +
          '</div></td>' +
        '</tr>';
      }).join('');

      return head + lessonRows;
    }).join('');

    body.innerHTML = '<div class="lms-table-wrap"><table class="lms-table" style="min-width:720px">' +
      '<thead><tr><th style="width:86px">Order</th><th>Lesson</th><th>Video</th><th>Duration</th><th>Status</th><th>Actions</th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table></div>' +
      '<p class="lms-form-note" style="margin-top:1rem">Lessons are shown to enrolled students in the order above, inside published chapters only. Attach lesson videos with the \u201cAdd video\u201d button in the Video column: upload each video to YouTube as Unlisted (embedding allowed), then paste its link or video ID. Videos play only inside the LMS player.</p>';
  }

  async function loadLessons() {
    var body = A.view().querySelector('[data-lessons-body]');
    if (body) body.innerHTML = A.loading('Loading lessons\u2026');
    try {
      var results = await Promise.all([
        sb().from('chapters').select('id, course_id, title, description, position, is_published').eq('course_id', lsCurrent.id).order('position', { ascending: true }).order('created_at', { ascending: true }),
        sb().from('lessons').select('id, course_id, chapter_id, title, description, position, is_published, video_uid, duration_seconds, created_at').eq('course_id', lsCurrent.id).order('position', { ascending: true }).order('created_at', { ascending: true })
      ]);
      if (results[0].error) throw results[0].error;
      if (results[1].error) throw results[1].error;
      lsChapters = results[0].data || [];
      lsLessons = results[1].data || [];
      renderLessons();
    } catch (err) {
      if (body) body.innerHTML = '<div class="lms-alert lms-alert-error" role="alert">Could not load lessons: ' + esc(prettyError(err)) + ' <button type="button" class="btn-link" data-refresh-lessons>Try again</button></div>';
    }
  }

  function openLessonModal(lesson, presetChapterId) {
    var wasEdit = !!lesson;
    var defaultChapter = lesson ? lesson.chapter_id : (presetChapterId || (lsChapters[0] || {}).id);
    var defaultPos = nextPositionFor(defaultChapter, lesson ? lesson.id : null);
    var chapterOptions = lsChapters.map(function (ch) {
      return '<option value="' + esc(ch.id) + '"' + (ch.id === defaultChapter ? ' selected' : '') + '>' + esc(ch.title) + (ch.is_published ? '' : ' (draft)') + '</option>';
    }).join('');

    var modal = LMS.openModal({
      title: wasEdit ? 'Edit lesson' : 'Add lesson',
      bodyHtml:
        '<form id="lesson-form" novalidate>' +
          '<div data-modal-alert></div>' +
          '<div class="form-grid">' +
            A.fieldWrap('lesson-chapter', 'Chapter', '<select class="select" id="lesson-chapter" name="chapter_id">' + chapterOptions + '</select>', null, true) +
            A.fieldWrap('lesson-title', 'Lesson title', A.input('lesson-title', 'title', 'text', lesson ? lesson.title : '', 'maxlength="160" required placeholder="e.g. Introduction to Pivot Tables"'), null, true) +
            A.fieldWrap('lesson-desc', 'Description', A.textarea('lesson-desc', 'description', lesson ? lesson.description : '', 'rows="4" maxlength="5000" placeholder="What this lesson covers. Shown under the video."'), 'Maximum 5000 characters. Optional.', true) +
            A.fieldWrap('lesson-pos', 'Position in chapter', A.input('lesson-pos', 'position', 'number', lesson ? lesson.position : defaultPos, 'min="0" step="1"'), 'Lower numbers appear first.') +
            '<div class="field" style="align-content:end">' + A.checkbox('lesson-published', 'is_published', lesson ? lesson.is_published : false, 'Published', 'Visible to enrolled students.') + '</div>' +
          '</div>' +
          '<div class="lms-modal-actions">' +
            '<button type="button" class="btn btn-ghost" data-modal-close>Cancel</button>' +
            '<button type="submit" class="btn btn-primary" id="lesson-save">' + (wasEdit ? 'Save changes' : 'Create lesson') + '</button>' +
          '</div>' +
        '</form>'
    });

    var form = modal.el.querySelector('#lesson-form');
    var chapterSelect = form.querySelector('#lesson-chapter');
    var posInput = form.querySelector('#lesson-pos');
    var posTouched = false;
    posInput.addEventListener('input', function () { posTouched = true; });
    chapterSelect.addEventListener('change', function () {
      if (!posTouched) posInput.value = nextPositionFor(chapterSelect.value, lesson ? lesson.id : null);
    });

    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      A.modalAlert(modal, '', '');
      var titleInput = form.querySelector('#lesson-title');
      var title = titleInput.value.trim();
      var valid = true;
      if (!title) { LMS.setFieldError(titleInput, 'Lesson title is required.'); valid = false; }
      else if (title.length > 160) { LMS.setFieldError(titleInput, 'Keep the title under 160 characters.'); valid = false; }
      else LMS.setFieldError(titleInput, '');
      var pos = parseInt(posInput.value, 10);
      if (isNaN(pos) || pos < 0) { LMS.setFieldError(posInput, 'Enter a position of 0 or more.'); valid = false; }
      else LMS.setFieldError(posInput, '');
      var chapterId = chapterSelect.value;
      if (!chapterId) { LMS.setFieldError(chapterSelect, 'Choose a chapter.'); valid = false; }
      if (!valid) return;

      var payload = {
        chapter_id: chapterId,
        title: title,
        description: form.querySelector('#lesson-desc').value.trim().slice(0, 5000),
        position: pos,
        is_published: form.querySelector('#lesson-published').checked
      };
      var saveBtn = form.querySelector('#lesson-save');
      var restore = LMS.setBusy(saveBtn, true, 'Saving\u2026');
      try {
        if (wasEdit) {
          var upd = await sb().from('lessons').update(payload).eq('id', lesson.id);
          if (upd.error) throw upd.error;
          LMS.toast('Lesson saved.', 'success');
        } else {
          payload.course_id = lsCurrent.id;
          var ins = await sb().from('lessons').insert(payload);
          if (ins.error) throw ins.error;
          LMS.toast('Lesson created.', 'success');
        }
        modal.close();
        loadLessons();
      } catch (err) {
        restore();
        A.modalAlert(modal, 'error', prettyError(err));
      }
    });
  }

  /* ---- YouTube lesson video ------------------------------------------------ */
  function openVideoModal(lesson) {
    var videoId = lesson.video_uid || null;
    var attachBusy = false;

    var modal = LMS.openModal({
      title: 'Lesson video (YouTube)',
      bodyHtml:
        '<p class="lms-modal-text" style="margin-top:0"><strong>' + esc(lesson.title) + '</strong></p>' +
        '<div data-video-alert></div>' +
        '<div data-video-box></div>' +
        '<div class="lms-form-section" style="margin-top:1.25rem">' +
          '<h3 style="font-size:1rem;margin:0 0 .45rem">' + (videoId ? 'Replace with another YouTube video' : 'Attach a YouTube video') + '</h3>' +
          '<p class="lms-form-note" style="margin:0 0 .6rem">Upload the lesson to YouTube as <strong>Unlisted</strong> (Visibility \u2192 Unlisted) and keep <strong>embedding allowed</strong>. Paste the video link or its 11-character ID below. Students watch it only inside the LMS player; the video stays on YouTube, so anyone with the link or ID can still open it there.</p>' +
          '<div class="lms-video-attach-row">' +
            '<input class="input" id="video-url" placeholder="https://youtu.be/XXXXXXXXXXX or video ID" style="flex:1 1 240px" autocomplete="off" spellcheck="false">' +
            '<button type="button" class="btn btn-primary" data-attach-video>' + (videoId ? 'Replace video' : 'Attach video') + '</button>' +
          '</div>' +
          '<div class="lms-hidden" data-video-preview style="margin-top:.75rem"></div>' +
        '</div>'
    });

    var box = modal.el.querySelector('[data-video-box]');
    var alertBox = modal.el.querySelector('[data-video-alert]');
    var urlInput = modal.el.querySelector('#video-url');
    var attachBtn = modal.el.querySelector('[data-attach-video]');
    var preview = modal.el.querySelector('[data-video-preview]');

    function showAlert(type, message) { alertBox.innerHTML = message ? LMS.alertHtml(type, message) : ''; }

    function renderBox() {
      if (!videoId) {
        box.innerHTML = '<div class="lms-video-preview">' +
          '<div class="lms-two-line"><strong>No video attached</strong><span>Students see a \u201cVideo coming soon\u201d placeholder until you attach a YouTube video.</span></div>' +
          '</div>';
        return;
      }
      box.innerHTML = '<div class="lms-video-preview">' +
          '<img src="' + esc(youTubeThumb(videoId)) + '" alt="" onerror="this.remove()">' +
          '<div class="lms-two-line">' +
            '<strong>YouTube video attached <span class="lms-badge is-success" style="margin-left:.35rem">Ready to play</span></strong>' +
            '<span>Plays only inside the LMS player \u00b7 Unlisted YouTube</span>' +
            '<span class="is-mono" style="word-break:break-all">' + esc(videoId) + '</span>' +
          '</div>' +
        '</div>' +
        '<div class="btn-row" style="margin-top:.65rem">' +
          '<a class="btn btn-ghost btn-sm" href="https://www.youtube.com/watch?v=' + encodeURIComponent(videoId) + '" target="_blank" rel="noopener noreferrer">Open on YouTube</a>' +
          '<button type="button" class="btn btn-ghost btn-sm" data-remove-video style="color:#b91c1c">Remove video</button>' +
        '</div>';
    }

    function renderPreview() {
      var id = parseYouTubeInput(urlInput.value);
      if (!id) {
        preview.classList.add('lms-hidden');
        preview.innerHTML = '';
        return;
      }
      preview.classList.remove('lms-hidden');
      preview.innerHTML = '<div class="lms-video-preview">' +
          '<img src="' + esc(youTubeThumb(id)) + '" alt="" onerror="this.remove()">' +
          '<div class="lms-two-line"><strong>Detected YouTube video</strong><span class="is-mono">' + esc(id) + '</span><span>Press \u201c' + (videoId ? 'Replace video' : 'Attach video') + '\u201d to save it to this lesson.</span></div>' +
        '</div>';
    }

    async function attachVideo() {
      if (attachBusy) return;
      showAlert('', '');
      var raw = urlInput.value.trim();
      if (!raw) { showAlert('error', 'Paste a YouTube video link or 11-character video ID.'); urlInput.focus(); return; }
      if (!parseYouTubeInput(raw)) {
        showAlert('error', 'Enter a valid YouTube link (watch, youtu.be, shorts or live) or an 11-character video ID.');
        urlInput.focus();
        return;
      }
      attachBusy = true;
      var restore = LMS.setBusy(attachBtn, true, 'Attaching\u2026');
      try {
        var info = await LMS.callFn('admin-stream', { action: 'attach-video', url: raw });
        var id = info && info.video_uid ? String(info.video_uid) : '';
        if (!YT_ID_RE.test(id)) throw new Error('The server did not return a valid YouTube video ID. Please try again.');
        var upd = await sb().from('lessons').update({ video_uid: id }).eq('id', lesson.id);
        if (upd.error) throw upd.error;
        lesson.video_uid = id;
        videoId = id;
        urlInput.value = '';
        preview.classList.add('lms-hidden');
        preview.innerHTML = '';
        attachBtn.textContent = 'Replace video';
        renderBox();
        showAlert('success', 'YouTube video attached to this lesson.');
        LMS.toast('Video attached to \u201c' + lesson.title + '\u201d.', 'success');
        loadLessons();
      } catch (err) {
        showAlert('error', prettyError(err));
      } finally {
        attachBusy = false;
        restore();
      }
    }

    box.addEventListener('click', async function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      var removeBtn = t.closest('[data-remove-video]');
      if (!removeBtn || !videoId) return;
      var okay = await LMS.confirmDialog({
        title: 'Remove this video?',
        message: 'The video is detached from this lesson and students will see the \u201cVideo coming soon\u201d placeholder. The video itself stays on YouTube \u2013 delete it there if you no longer need it.',
        confirmText: 'Remove video',
        danger: true
      });
      if (!okay) return;
      var restore = LMS.setBusy(removeBtn, true, 'Removing\u2026');
      try {
        var upd = await sb().from('lessons').update({ video_uid: null }).eq('id', lesson.id);
        if (upd.error) throw upd.error;
        lesson.video_uid = null;
        videoId = null;
        attachBtn.textContent = 'Attach video';
        renderBox();
        showAlert('success', 'Video removed from this lesson.');
        loadLessons();
      } catch (err) {
        restore();
        showAlert('error', 'Could not remove the video: ' + prettyError(err));
      }
    });

    attachBtn.addEventListener('click', attachVideo);
    urlInput.addEventListener('input', renderPreview);
    urlInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); attachVideo(); }
    });

    renderBox();
  }

  A.register('admin-lessons', async function initLessons() {
    var view = A.view();
    view.innerHTML = A.loading('Loading\u2026');

    try {
      lsCourses = await A.fetchCourses();
    } catch (err) {
      view.innerHTML = '<div class="lms-alert lms-alert-error" role="alert">Could not load courses: ' + esc(prettyError(err)) + '</div>';
      return;
    }

    if (!lsCourses.length) {
      view.innerHTML = A.pageHead('Admin \u00B7 Content', 'Lessons', 'Add lessons and videos to each chapter of your courses.') +
        LMS.emptyState({ title: 'No courses yet', text: 'Create a course and its chapters first, then add lessons here.', actionHtml: '<a class="btn btn-primary" href="/admin/courses/">Go to Courses</a>' });
      return;
    }

    var wanted = (LMS.param('course') || '').toLowerCase();
    lsCurrent = lsCourses.filter(function (c) { return c.slug === wanted; })[0] || lsCourses[0];
    A.updateUrlCourse(lsCurrent.slug);

    view.innerHTML = A.pageHead('Admin \u00B7 Content', 'Lessons', 'Create lessons, arrange their order inside each chapter, and attach YouTube lesson videos.',
        '<div class="btn-row"><a class="btn btn-ghost" href="/admin/chapters/?course=' + encodeURIComponent(lsCurrent.slug) + '">Manage chapters</a><button type="button" class="btn btn-primary" data-new-lesson>+ Add lesson</button></div>') +
      A.courseSelectorHtml(lsCourses, lsCurrent.id) +
      '<div data-lessons-body>' + A.loading('Loading lessons\u2026') + '</div>';

    if (!view.dataset.adminBound) {
      view.dataset.adminBound = '1';

      view.addEventListener('change', function (e) {
        var sel = e.target.closest && e.target.closest('[data-course-select]');
        if (!sel) return;
        var found = lsCourses.filter(function (c) { return c.id === sel.value; })[0];
        if (!found) return;
        lsCurrent = found;
        A.updateUrlCourse(found.slug);
        // Keep the "Manage chapters" link in sync.
        var chLink = view.querySelector('a[href^="/admin/chapters/"]');
        if (chLink) chLink.setAttribute('href', '/admin/chapters/?course=' + encodeURIComponent(found.slug));
        loadLessons();
      });

      view.addEventListener('click', async function (e) {
        var t = e.target;
        if (!t || !t.closest) return;

        if (t.closest('[data-refresh-lessons]')) { loadLessons(); return; }
        if (t.closest('[data-new-lesson]')) {
          if (!lsChapters.length) { LMS.toast('Add a chapter to this course first.', 'error'); return; }
          openLessonModal(null, null);
          return;
        }
        var addBtn = t.closest('[data-add-lesson]');
        if (addBtn) { openLessonModal(null, addBtn.getAttribute('data-add-lesson')); return; }

        var editBtn = t.closest('[data-edit-lesson]');
        if (editBtn) {
          var lessonForEdit = findById(lsLessons, editBtn.getAttribute('data-edit-lesson'));
          if (lessonForEdit) openLessonModal(lessonForEdit, null);
          return;
        }
        var videoBtn = t.closest('[data-video-lesson]');
        if (videoBtn) {
          var lessonForVideo = findById(lsLessons, videoBtn.getAttribute('data-video-lesson'));
          if (lessonForVideo) openVideoModal(lessonForVideo);
          return;
        }
        var toggleBtn = t.closest('[data-toggle-lesson]');
        if (toggleBtn) {
          var l = findById(lsLessons, toggleBtn.getAttribute('data-toggle-lesson'));
          if (!l) return;
          toggleBtn.disabled = true;
          var upd = await sb().from('lessons').update({ is_published: !l.is_published }).eq('id', l.id);
          if (upd.error) { toggleBtn.disabled = false; LMS.toast('Could not update the lesson: ' + prettyError(upd.error), 'error'); return; }
          LMS.toast(l.is_published ? 'Lesson unpublished.' : 'Lesson published.', 'success');
          loadLessons();
          return;
        }
        var moveBtn = t.closest('[data-move-lesson]');
        if (moveBtn) {
          var mv = findById(lsLessons, moveBtn.getAttribute('data-id'));
          if (!mv) return;
          moveBtn.disabled = true;
          try {
            var list = lessonsOfChapter(mv.chapter_id);
            var moved = await A.reorderItems(list, mv.id, moveBtn.getAttribute('data-move-lesson'), function (id, pos) {
              return sb().from('lessons').update({ position: pos }).eq('id', id);
            });
            if (moved) loadLessons(); else moveBtn.disabled = false;
          } catch (err) {
            moveBtn.disabled = false;
            LMS.toast('Could not reorder lessons: ' + prettyError(err), 'error');
          }
          return;
        }
        var delBtn = t.closest('[data-delete-lesson]');
        if (delBtn) {
          var victim = findById(lsLessons, delBtn.getAttribute('data-delete-lesson'));
          if (!victim) return;
          var msg = '\u201C' + victim.title + '\u201D will be permanently deleted, together with its attached materials and every student\u2019s progress for it.';
          if (victim.video_uid) msg += ' Its YouTube video is not deleted from YouTube.';
          var okay = await LMS.confirmDialog({ title: 'Delete this lesson?', message: msg, confirmText: 'Delete lesson', danger: true });
          if (!okay) return;
          delBtn.disabled = true;
          var del = await sb().from('lessons').delete().eq('id', victim.id);
          if (del.error) { delBtn.disabled = false; LMS.toast('Could not delete the lesson: ' + prettyError(del.error), 'error'); return; }
          LMS.toast('Lesson deleted.', 'success');
          loadLessons();
          return;
        }
      });
    }

    await loadLessons();
  });

  /* ====================================================================== */
  /* MATERIALS                                                              */
  /* ====================================================================== */
  var MAT_EXT = ['pdf', 'xlsx', 'xls', 'csv', 'docx', 'pptx', 'zip'];
  var MAT_MAX = 26214400; // 25 MB
  var mtCourses = [];
  var mtCurrent = null;
  var mtChapters = [];
  var mtLessons = [];
  var mtResources = [];

  function mtChapter(id) { return findById(mtChapters, id); }
  function mtLesson(id) { return findById(mtLessons, id); }

  function matDisplayName(fileName) {
    var n = String(fileName || 'file').replace(/[\u0000-\u001f\u007f"\\/:*?<>|]/g, '_').replace(/\s+/g, ' ').trim();
    if (!n) n = 'file';
    if (n.length > 200) n = n.slice(-200);
    return n;
  }

  function matPath(courseId, targetType, targetId, fileName) {
    return 'courses/' + courseId + '/' + targetType + '/' + targetId + '/' + Date.now() + '-' + A.sanitizeFileName(fileName);
  }

  function matValidateFile(file) {
    if (!file) return { error: 'Choose a file to upload.' };
    var ext = extOf(file.name);
    if (MAT_EXT.indexOf(ext) === -1) return { error: 'Unsupported file type. Allowed: PDF, XLSX, XLS, CSV, DOCX, PPTX and ZIP.' };
    if (!file.size || file.size <= 0) return { error: 'That file is empty.' };
    if (file.size > MAT_MAX) return { error: 'Files must be 25 MB or smaller.' };
    return { ext: ext, displayName: matDisplayName(file.name) };
  }

  function matTargetLabel(r) {
    if (r.lesson_id) {
      var l = mtLesson(r.lesson_id);
      var ch = l ? mtChapter(l.chapter_id) : null;
      if (!l) return '<span class="is-muted">Lesson (removed)</span>';
      return '<span class="lms-small lms-muted" style="display:block">Lesson \u00b7 ' + esc(ch ? ch.title : '') + '</span><strong>' + esc(l.title) + '</strong>';
    }
    var c = mtChapter(r.chapter_id);
    return '<span class="lms-small lms-muted" style="display:block">Chapter</span><strong>' + (c ? esc(c.title) : 'Chapter (removed)') + '</strong>';
  }

  function renderMaterials() {
    var body = A.view().querySelector('[data-materials-body]');
    if (!body) return;
    if (!mtResources.length) {
      body.innerHTML = LMS.emptyState({
        title: 'No materials yet',
        text: 'Upload PDFs, spreadsheets, documents or ZIP files and attach them to a lesson or a chapter. Enrolled students can download them from the lesson page.',
        actionHtml: '<button type="button" class="btn btn-primary" data-upload-material>+ Upload material</button>'
      });
      return;
    }

    body.innerHTML = '<div class="lms-table-wrap"><table class="lms-table" style="min-width:940px">' +
      '<thead><tr><th>File</th><th>Attached to</th><th>Type</th><th>Size</th><th>Uploaded</th><th>Actions</th></tr></thead><tbody>' +
      mtResources.map(function (r) {
        var ext = String(r.file_ext || '').toLowerCase();
        return '<tr>' +
          '<td><div class="lms-table-title">' +
            '<span class="learn-file-icon is-' + esc(ext) + '" aria-hidden="true">' + esc(ext || 'file') + '</span>' +
            '<div class="lms-two-line"><strong>' + esc(r.title) + '</strong><span>' + esc(r.file_name) + (r.storage_provider === 'r2' ? ' \u00b7 Cloudflare R2' : '') + '</span></div>' +
          '</div></td>' +
          '<td>' + matTargetLabel(r) + '</td>' +
          '<td class="lms-nowrap"><span class="lms-badge is-neutral">' + esc(ext.toUpperCase()) + '</span></td>' +
          '<td class="lms-nowrap is-muted">' + esc(LMS.fileSize(r.file_size_bytes) || '\u2014') + '</td>' +
          '<td class="lms-nowrap is-muted">' + esc(LMS.formatDate(r.created_at)) + '</td>' +
          '<td><div class="lms-table-actions">' +
            '<button type="button" class="btn btn-ghost btn-sm" data-download-resource="' + esc(r.id) + '">Download</button>' +
            '<button type="button" class="btn btn-ghost btn-sm" data-replace-resource="' + esc(r.id) + '">Replace</button>' +
            '<button type="button" class="btn btn-ghost btn-sm" data-rename-resource="' + esc(r.id) + '">Rename</button>' +
            '<button type="button" class="btn-icon is-danger" data-delete-resource="' + esc(r.id) + '" title="Delete material" aria-label="Delete material"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/></svg></button>' +
          '</div></td>' +
        '</tr>';
      }).join('') +
      '</tbody></table></div>' +
      '<p class="lms-form-note" style="margin-top:1rem">Materials are stored in a private bucket. Students only ever receive short-lived signed links, and only while they are enrolled in this course. Allowed types: PDF, XLSX, XLS, CSV, DOCX, PPTX, ZIP \u00b7 maximum 25 MB per file.</p>';
  }

  async function loadMaterials() {
    var body = A.view().querySelector('[data-materials-body]');
    if (body) body.innerHTML = A.loading('Loading materials\u2026');
    try {
      var results = await Promise.all([
        sb().from('chapters').select('id, course_id, title, position, is_published').eq('course_id', mtCurrent.id).order('position', { ascending: true }).order('created_at', { ascending: true }),
        sb().from('lessons').select('id, course_id, chapter_id, title, position, is_published').eq('course_id', mtCurrent.id).order('position', { ascending: true }).order('created_at', { ascending: true }),
        sb().from('lesson_resources').select('id, course_id, chapter_id, lesson_id, title, file_name, file_path, storage_provider, file_ext, file_size_bytes, created_at').eq('course_id', mtCurrent.id).order('created_at', { ascending: false })
      ]);
      if (results[0].error) throw results[0].error;
      if (results[1].error) throw results[1].error;
      if (results[2].error) throw results[2].error;
      mtChapters = results[0].data || [];
      mtLessons = results[1].data || [];
      mtResources = results[2].data || [];
      renderMaterials();
    } catch (err) {
      if (body) body.innerHTML = '<div class="lms-alert lms-alert-error" role="alert">Could not load materials: ' + esc(prettyError(err)) + ' <button type="button" class="btn-link" data-refresh-materials>Try again</button></div>';
    }
  }

  function openMaterialUploadModal() {
    if (!mtChapters.length) {
      LMS.toast('Add a chapter (and ideally a lesson) to this course before uploading materials.', 'error');
      return;
    }
    var targetOptions = '';
    if (mtLessons.length) {
      targetOptions += '<optgroup label="Lessons">';
      mtChapters.forEach(function (ch) {
        mtLessons.filter(function (l) { return l.chapter_id === ch.id; }).forEach(function (l) {
          targetOptions += '<option value="lesson:' + esc(l.id) + '">' + esc(ch.title + ' \u203A ' + l.title) + '</option>';
        });
      });
      targetOptions += '</optgroup>';
    }
    targetOptions += '<optgroup label="Chapters (shown for every lesson in the chapter)">';
    mtChapters.forEach(function (ch) {
      targetOptions += '<option value="chapter:' + esc(ch.id) + '">' + esc(ch.title) + '</option>';
    });
    targetOptions += '</optgroup>';

    var modal = LMS.openModal({
      title: 'Upload material',
      bodyHtml:
        '<form id="material-form" novalidate>' +
          '<div data-modal-alert></div>' +
          '<div class="form-grid">' +
            A.fieldWrap('material-target', 'Attach to', '<select class="select" id="material-target" name="target">' + targetOptions + '</select>', 'Lessons show the file under that lesson; chapter files appear under every lesson in the chapter.', true) +
            A.fieldWrap('material-file', 'File', '<input class="input" id="material-file" name="file" type="file" accept=".pdf,.xlsx,.xls,.csv,.docx,.pptx,.zip">', 'PDF, XLSX, XLS, CSV, DOCX, PPTX or ZIP \u00b7 up to 25 MB.', true) +
            A.fieldWrap('material-title', 'Title', A.input('material-title', 'title', 'text', '', 'maxlength="160" required placeholder="e.g. Pivot Tables practice workbook"'), 'Shown to students in the downloads list. Defaults to the file name.', true) +
          '</div>' +
          '<div class="lms-upload-bar lms-hidden" data-upload-bar><span></span></div>' +
          '<p class="lms-upload-status" data-upload-status></p>' +
          '<div class="lms-modal-actions">' +
            '<button type="button" class="btn btn-ghost" data-modal-close>Cancel</button>' +
            '<button type="submit" class="btn btn-primary" id="material-save">Upload material</button>' +
          '</div>' +
        '</form>'
    });

    var form = modal.el.querySelector('#material-form');
    var targetSelect = form.querySelector('#material-target');
    var fileInput = form.querySelector('#material-file');
    var titleInput = form.querySelector('#material-title');
    var bar = form.querySelector('[data-upload-bar]');
    var barFill = bar.querySelector('span');
    var statusEl = form.querySelector('[data-upload-status]');
    var titleTouched = false;
    var uploading = false;

    titleInput.addEventListener('input', function () { titleTouched = true; });

    fileInput.addEventListener('change', function () {
      var f = fileInput.files && fileInput.files[0];
      if (!f) return;
      if (!titleTouched || !titleInput.value.trim()) {
        var base = String(f.name).replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
        titleInput.value = base.slice(0, 160);
        titleTouched = false;
      }
    });

    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      if (uploading) return;
      A.modalAlert(modal, '', '');
      LMS.setFieldError(titleInput, '');
      LMS.setFieldError(fileInput, '');

      var val = targetSelect.value || '';
      var parts = val.split(':');
      var targetType = parts[0];
      var targetId = parts[1];
      if ((targetType !== 'lesson' && targetType !== 'chapter') || !targetId) {
        A.modalAlert(modal, 'error', 'Choose where this material should appear.');
        return;
      }
      if (targetType === 'lesson' && !mtLesson(targetId)) { A.modalAlert(modal, 'error', 'That lesson no longer exists. Refresh the page and try again.'); return; }
      if (targetType === 'chapter' && !mtChapter(targetId)) { A.modalAlert(modal, 'error', 'That chapter no longer exists. Refresh the page and try again.'); return; }

      var file = fileInput.files && fileInput.files[0];
      var check = matValidateFile(file);
      if (check.error) {
        if (!file) LMS.setFieldError(fileInput, check.error);
        A.modalAlert(modal, 'error', check.error);
        return;
      }
      var title = titleInput.value.trim();
      if (!title) { LMS.setFieldError(titleInput, 'Give this material a title.'); titleInput.focus(); return; }
      if (title.length > 160) { LMS.setFieldError(titleInput, 'Keep the title under 160 characters.'); titleInput.focus(); return; }

      uploading = true;
      var saveBtn = form.querySelector('#material-save');
      var restore = LMS.setBusy(saveBtn, true, 'Uploading\u2026');
      bar.classList.remove('lms-hidden');
      barFill.style.width = '100%';
      statusEl.textContent = 'Uploading ' + file.name + ' (' + LMS.fileSize(file.size) + ')\u2026';
      var path = matPath(mtCurrent.id, targetType, targetId, file.name);
      var uploaded = false;
      try {
        var up = await sb().storage.from('course-materials').upload(path, file, {
          cacheControl: '3600',
          upsert: false,
          contentType: file.type || 'application/octet-stream'
        });
        if (up.error) throw new Error('Upload failed: ' + up.error.message);
        uploaded = true;
        statusEl.textContent = 'Saving\u2026';
        var row = {
          course_id: mtCurrent.id,
          chapter_id: targetType === 'chapter' ? targetId : null,
          lesson_id: targetType === 'lesson' ? targetId : null,
          title: title,
          file_name: check.displayName,
          file_path: path,
          storage_provider: 'supabase',
          file_ext: check.ext,
          file_size_bytes: file.size
        };
        var ins = await sb().from('lesson_resources').insert(row);
        if (ins.error) throw ins.error;
        modal.close();
        LMS.toast('Material uploaded.', 'success');
        loadMaterials();
      } catch (err) {
        if (uploaded) {
          try { await sb().storage.from('course-materials').remove([path]); } catch (e2) { /* best effort */ }
        }
        uploading = false;
        restore();
        bar.classList.add('lms-hidden');
        statusEl.textContent = '';
        A.modalAlert(modal, 'error', prettyError(err));
      }
    });
  }

  function openReplaceModal(resource) {
    var modal = LMS.openModal({
      title: 'Replace file',
      bodyHtml:
        '<form id="replace-form" novalidate>' +
          '<div data-modal-alert></div>' +
          '<p class="lms-modal-text" style="margin-top:0">Replacing the file for <strong>' + esc(resource.title) + '</strong> keeps its title and attachment. The current file (<span class="lms-mono">' + esc(resource.file_name) + '</span>) is removed after the new one is saved.</p>' +
          '<div class="field"><label for="replace-file">New file</label>' +
            '<input class="input" id="replace-file" type="file" accept=".pdf,.xlsx,.xls,.csv,.docx,.pptx,.zip">' +
            '<span class="hint">PDF, XLSX, XLS, CSV, DOCX, PPTX or ZIP \u00b7 up to 25 MB.</span>' +
          '</div>' +
          '<div class="lms-upload-bar lms-hidden" data-upload-bar><span></span></div>' +
          '<p class="lms-upload-status" data-upload-status></p>' +
          '<div class="lms-modal-actions">' +
            '<button type="button" class="btn btn-ghost" data-modal-close>Cancel</button>' +
            '<button type="submit" class="btn btn-primary" id="replace-save">Replace file</button>' +
          '</div>' +
        '</form>'
    });
    var form = modal.el.querySelector('#replace-form');
    var fileInput = modal.el.querySelector('#replace-file');
    var bar = modal.el.querySelector('[data-upload-bar]');
    var barFill = bar.querySelector('span');
    var statusEl = modal.el.querySelector('[data-upload-status]');
    var busy = false;

    fileInput.addEventListener('change', function () {
      var f = fileInput.files && fileInput.files[0];
      LMS.setFieldError(fileInput, f ? '' : 'Choose a file.');
      if (f) statusEl.textContent = 'Selected: ' + f.name + ' \u00b7 ' + LMS.fileSize(f.size);
    });

    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      if (busy) return;
      A.modalAlert(modal, '', '');
      var file = fileInput.files && fileInput.files[0];
      var check = matValidateFile(file);
      if (check.error) { LMS.setFieldError(fileInput, check.error); A.modalAlert(modal, 'error', check.error); return; }

      busy = true;
      var saveBtn = form.querySelector('#replace-save');
      var restore = LMS.setBusy(saveBtn, true, 'Uploading\u2026');
      bar.classList.remove('lms-hidden');
      barFill.style.width = '100%';
      statusEl.textContent = 'Uploading ' + file.name + ' (' + LMS.fileSize(file.size) + ')\u2026';
      var targetType = resource.lesson_id ? 'lesson' : 'chapter';
      var targetId = resource.lesson_id || resource.chapter_id;
      var path = matPath(resource.course_id, targetType, targetId, file.name);
      var uploaded = false;
      try {
        var up = await sb().storage.from('course-materials').upload(path, file, {
          cacheControl: '3600',
          upsert: false,
          contentType: file.type || 'application/octet-stream'
        });
        if (up.error) throw new Error('Upload failed: ' + up.error.message);
        uploaded = true;
        var upd = await sb().from('lesson_resources').update({
          file_name: check.displayName,
          file_path: path,
          file_ext: check.ext,
          file_size_bytes: file.size,
          storage_provider: 'supabase'
        }).eq('id', resource.id);
        if (upd.error) throw upd.error;
        // Remove the old object from the private bucket (ignore R2 rows - those
        // keys are managed outside the dashboard and are never touched here).
        if (resource.storage_provider === 'supabase' && resource.file_path && resource.file_path !== path) {
          try { await sb().storage.from('course-materials').remove([resource.file_path]); } catch (e2) { /* best effort */ }
        }
        modal.close();
        LMS.toast('File replaced.', 'success');
        loadMaterials();
      } catch (err) {
        if (uploaded) {
          try { await sb().storage.from('course-materials').remove([path]); } catch (e2) { /* best effort */ }
        }
        busy = false;
        restore();
        bar.classList.add('lms-hidden');
        statusEl.textContent = '';
        A.modalAlert(modal, 'error', prettyError(err));
      }
    });
  }

  function openRenameModal(resource) {
    var modal = LMS.openModal({
      title: 'Rename material',
      bodyHtml:
        '<form id="rename-form" novalidate>' +
          '<div data-modal-alert></div>' +
          '<div class="field"><label for="rename-title">Title</label>' +
            '<input class="input" id="rename-title" type="text" maxlength="160" required value="' + esc(resource.title) + '">' +
            '<span class="hint">Shown to students in the downloads list. The file name stays the same.</span>' +
          '</div>' +
          '<div class="lms-modal-actions">' +
            '<button type="button" class="btn btn-ghost" data-modal-close>Cancel</button>' +
            '<button type="submit" class="btn btn-primary" id="rename-save">Save</button>' +
          '</div>' +
        '</form>'
    });
    var form = modal.el.querySelector('#rename-form');
    var input = modal.el.querySelector('#rename-title');
    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      A.modalAlert(modal, '', '');
      var title = input.value.trim();
      if (!title) { LMS.setFieldError(input, 'Enter a title.'); input.focus(); return; }
      if (title.length > 160) { LMS.setFieldError(input, 'Keep the title under 160 characters.'); input.focus(); return; }
      var saveBtn = form.querySelector('#rename-save');
      var restore = LMS.setBusy(saveBtn, true, 'Saving\u2026');
      try {
        var upd = await sb().from('lesson_resources').update({ title: title }).eq('id', resource.id);
        if (upd.error) throw upd.error;
        modal.close();
        LMS.toast('Material renamed.', 'success');
        loadMaterials();
      } catch (err) {
        restore();
        A.modalAlert(modal, 'error', prettyError(err));
      }
    });
  }

  async function handleMaterialDownload(resourceId, btn) {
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
    } catch (err) {
      LMS.toast(prettyError(err), 'error');
    } finally {
      restore();
    }
  }

  A.register('admin-materials', async function initMaterials() {
    var view = A.view();
    view.innerHTML = A.loading('Loading\u2026');
    try {
      mtCourses = await A.fetchCourses();
    } catch (err) {
      view.innerHTML = '<div class="lms-alert lms-alert-error" role="alert">Could not load courses: ' + esc(prettyError(err)) + '</div>';
      return;
    }
    if (!mtCourses.length) {
      view.innerHTML = A.pageHead('Admin \u00B7 Content', 'Materials', 'Attach downloadable notes and practice files to lessons and chapters.') +
        LMS.emptyState({ title: 'No courses yet', text: 'Create a course first, then upload materials for its lessons here.', actionHtml: '<a class="btn btn-primary" href="/admin/courses/">Go to Courses</a>' });
      return;
    }

    var wanted = (LMS.param('course') || '').toLowerCase();
    mtCurrent = mtCourses.filter(function (c) { return c.slug === wanted; })[0] || mtCourses[0];
    A.updateUrlCourse(mtCurrent.slug);

    view.innerHTML = A.pageHead('Admin \u00B7 Content', 'Materials', 'Upload PDFs, spreadsheets, documents and ZIP files for students to download from the learning page.',
        '<button type="button" class="btn btn-primary" data-upload-material>+ Upload material</button>') +
      A.courseSelectorHtml(mtCourses, mtCurrent.id) +
      '<div data-materials-body>' + A.loading('Loading materials\u2026') + '</div>';

    if (!view.dataset.adminBound) {
      view.dataset.adminBound = '1';

      view.addEventListener('change', function (e) {
        var sel = e.target.closest && e.target.closest('[data-course-select]');
        if (!sel) return;
        var found = mtCourses.filter(function (c) { return c.id === sel.value; })[0];
        if (!found) return;
        mtCurrent = found;
        A.updateUrlCourse(found.slug);
        loadMaterials();
      });

      view.addEventListener('click', async function (e) {
        var t = e.target;
        if (!t || !t.closest) return;

        if (t.closest('[data-refresh-materials]')) { loadMaterials(); return; }
        if (t.closest('[data-upload-material]')) { openMaterialUploadModal(); return; }

        var dlBtn = t.closest('[data-download-resource]');
        if (dlBtn) { handleMaterialDownload(dlBtn.getAttribute('data-download-resource'), dlBtn); return; }

        var repBtn = t.closest('[data-replace-resource]');
        if (repBtn) {
          var r1 = findById(mtResources, repBtn.getAttribute('data-replace-resource'));
          if (r1) openReplaceModal(r1);
          return;
        }
        var renBtn = t.closest('[data-rename-resource]');
        if (renBtn) {
          var r2 = findById(mtResources, renBtn.getAttribute('data-rename-resource'));
          if (r2) openRenameModal(r2);
          return;
        }
        var delBtn = t.closest('[data-delete-resource]');
        if (delBtn) {
          var r = findById(mtResources, delBtn.getAttribute('data-delete-resource'));
          if (!r) return;
          var where = matTargetLabel(r).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
          var msg = '\u201C' + r.title + '\u201D (' + r.file_name + ') attached to ' + where + ' will be removed. ' +
            (r.storage_provider === 'r2'
              ? 'The stored file itself lives in Cloudflare R2 and must be removed there separately.'
              : 'The stored file will also be deleted from the private materials bucket.') +
            ' Students will no longer be able to download it.';
          var okay = await LMS.confirmDialog({ title: 'Delete this material?', message: msg, confirmText: 'Delete material', danger: true });
          if (!okay) return;
          delBtn.disabled = true;
          var del = await sb().from('lesson_resources').delete().eq('id', r.id);
          if (del.error) { delBtn.disabled = false; LMS.toast('Could not delete the material: ' + prettyError(del.error), 'error'); return; }
          if (r.storage_provider === 'supabase' && r.file_path) {
            try {
              var rm = await sb().storage.from('course-materials').remove([r.file_path]);
              if (rm && rm.error) console.warn('Material row deleted but storage cleanup failed:', rm.error.message);
            } catch (e2) { console.warn('Material row deleted but storage cleanup failed', e2); }
          }
          LMS.toast('Material deleted.', 'success');
          loadMaterials();
          return;
        }
      });
    }

    await loadMaterials();
  });

  /* ====================================================================== */
  /* STUDENTS                                                               */
  /* ====================================================================== */
  var stStudents = [];
  var stProfilesTotal = 0;
  var stEnrolments = [];
  var stCourses = [];
  var stPublishedLessons = {};
  var stPublishedLessonList = [];
  var stSearch = '';
  var stCourseFilter = '';
  var stPage = 0;
  var ST_PAGE_SIZE = 20;

  function stCourseTitle(courseId) {
    var c = findById(stCourses, courseId);
    return c ? c.title : 'Removed course';
  }

  function buildEnrolmentMap(userId) {
    var map = {};
    stEnrolments.forEach(function (e) { if (e.user_id === userId) map[e.course_id] = e; });
    return map;
  }

  function filteredStudentRows() {
    var q = stSearch.trim().toLowerCase();
    var rows = [];
    stStudents.forEach(function (s) {
      var name = String(s.full_name || '');
      var email = String(s.email || '');
      if (q && (name + ' ' + email).toLowerCase().indexOf(q) === -1) return;
      var map = buildEnrolmentMap(s.id);
      if (stCourseFilter && !map[stCourseFilter]) return;
      rows.push({ student: s, enrolments: map });
    });
    return rows;
  }

  function renderStudentsStats() {
    var host = A.view().querySelector('[data-students-stats]');
    if (!host) return;
    var paid = 0, manual = 0;
    stEnrolments.forEach(function (e) { if (e.source === 'razorpay') paid++; else manual++; });
    host.innerHTML = '<div class="lms-stats is-4">' +
      A.statCard('Students', String(stProfilesTotal || stStudents.length), 'Registered accounts') +
      A.statCard('Enrolments', String(stEnrolments.length), paid + ' paid \u00b7 ' + manual + ' manual') +
      A.statCard('Paid via Razorpay', String(paid), 'Enrolments created by confirmed payments') +
      A.statCard('Manual access', String(manual), 'Granted by an administrator') +
      '</div>';
  }

  function renderStudentsList() {
    var host = A.view().querySelector('[data-students-list]');
    if (!host) return;
    var rows = filteredStudentRows();
    var info = paginate(rows, stPage, ST_PAGE_SIZE);
    stPage = info.page;

    if (!stStudents.length) {
      host.innerHTML = LMS.emptyState({
        title: 'No students yet',
        text: 'When someone creates an account on the learning platform, they will appear here.'
      });
      return;
    }
    if (!rows.length) {
      host.innerHTML = '<div class="lms-empty" style="padding:2rem 1rem"><h3>No students match your filters</h3><p>Try a different name, email or course.</p></div>';
      return;
    }

    var body = info.items.map(function (row) {
      var s = row.student;
      var courseIds = Object.keys(row.enrolments);
      var enrolHtml = '';
      if (courseIds.length) {
        enrolHtml = courseIds.map(function (cid) {
          var e = row.enrolments[cid];
          return '<span class="lms-badge ' + (e.source === 'razorpay' ? 'is-success' : 'is-info') + '" style="margin:0 .3rem .3rem 0" title="' +
            esc((e.source === 'razorpay' ? 'Paid via Razorpay' : 'Enrolled by admin') + ' \u00b7 ' + LMS.formatDate(e.created_at)) + '">' +
            esc(stCourseTitle(cid)) + '</span>';
        }).join('');
      } else {
        enrolHtml = '<span class="lms-small lms-muted">Not enrolled in any course</span>';
      }
      return '<tr>' +
        '<td><div class="lms-table-title">' +
          '<span class="lms-avatar" aria-hidden="true">' + esc(LMS.initials(s.full_name || s.email)) + '</span>' +
          '<div class="lms-two-line"><strong>' + esc(s.full_name || 'Student') + '</strong><span>' + esc(s.email || '\u2014') + '</span></div>' +
        '</div></td>' +
        '<td class="lms-nowrap is-muted">' + esc(LMS.formatDate(s.created_at)) + '</td>' +
        '<td>' + enrolHtml + '</td>' +
        '<td class="lms-nowrap">' + (courseIds.length ? '<span class="lms-badge is-neutral">' + courseIds.length + (courseIds.length === 1 ? ' course' : ' courses') + '</span>' : '\u2014') + '</td>' +
        '<td><button type="button" class="btn btn-ghost btn-sm" data-manage-student="' + esc(s.id) + '">Manage</button></td>' +
        '</tr>';
    }).join('');

    host.innerHTML = '<div class="lms-table-wrap"><table class="lms-table" style="min-width:820px">' +
      '<thead><tr><th>Student</th><th>Joined</th><th>Courses enrolled</th><th>Count</th><th>Actions</th></tr></thead>' +
      '<tbody>' + body + '</tbody></table></div>' +
      pagerHtml(info, 'data-st-page', 'students');
  }

  async function refreshStudentsData() {
    var results = await Promise.all([
      sb().from('profiles').select('id, full_name, email, created_at', { count: 'exact' }).order('created_at', { ascending: false }).limit(2000),
      sb().from('course_enrolments').select('id, user_id, course_id, source, payment_id, granted_by, created_at').order('created_at', { ascending: false }),
      sb().from('chapters').select('id, course_id, is_published, is_intro'),
      sb().from('lessons').select('id, course_id, chapter_id, is_published')
    ]);
    if (results[0].error) throw results[0].error;
    if (results[1].error) throw results[1].error;
    if (results[2].error) throw results[2].error;
    if (results[3].error) throw results[3].error;

    stStudents = results[0].data || [];
    stProfilesTotal = typeof results[0].count === 'number' ? results[0].count : stStudents.length;
    stEnrolments = results[1].data || [];

    var chapterPub = {};
    var chapterIntro = {};
    (results[2].data || []).forEach(function (ch) {
      chapterPub[ch.id] = !!ch.is_published;
      chapterIntro[ch.id] = !!ch.is_intro;
    });
    stPublishedLessons = {};
    stPublishedLessonList = [];
    (results[3].data || []).forEach(function (l) {
      // Intro chapters are always unlocked and are not counted towards progress.
      if (l.is_published && chapterPub[l.chapter_id] && !chapterIntro[l.chapter_id]) {
        stPublishedLessons[l.course_id] = (stPublishedLessons[l.course_id] || 0) + 1;
        stPublishedLessonList.push(l);
      }
    });
  }

  function openManageStudentModal(student) {
    var modal = LMS.openModal({
      title: 'Manage student',
      bodyHtml:
        '<div class="lms-table-title" style="margin-bottom:1rem">' +
          '<span class="lms-avatar" aria-hidden="true">' + esc(LMS.initials(student.full_name || student.email)) + '</span>' +
          '<div class="lms-two-line"><strong>' + esc(student.full_name || 'Student') + '</strong><span>' + esc(student.email || '') + ' \u00b7 joined ' + esc(LMS.formatDate(student.created_at)) + '</span></div>' +
        '</div>' +
        '<div data-modal-alert></div>' +
        '<div data-manage-body>' + A.loading('Loading enrolments\u2026') + '</div>'
    });
    var bodyHost = modal.el.querySelector('[data-manage-body]');

    async function loadManageBody() {
      bodyHost.innerHTML = A.loading('Loading enrolments\u2026');
      var results = await Promise.all([
        sb().from('course_enrolments').select('id, user_id, course_id, source, payment_id, granted_by, created_at').eq('user_id', student.id),
        sb().from('lesson_progress').select('lesson_id, course_id, completed').eq('user_id', student.id)
      ]);
      if (results[0].error) { bodyHost.innerHTML = LMS.alertHtml('error', 'Could not load this student\u2019s enrolments: ' + prettyError(results[0].error)); return; }
      if (results[1].error) { bodyHost.innerHTML = LMS.alertHtml('error', 'Could not load this student\u2019s progress: ' + prettyError(results[1].error)); return; }

      var enrolments = results[0].data || [];
      var progress = results[1].data || [];
      var enrolled = {};
      enrolments.forEach(function (e) { enrolled[e.course_id] = e; });
      var completedByCourse = {};
      var lessonCourse = {};
      stPublishedLessonList.forEach(function (l) { lessonCourse[l.id] = l.course_id; });
      progress.forEach(function (p) {
        // Only count lessons that are currently published (matches the student dashboard).
        if (p.completed && lessonCourse[p.lesson_id]) {
          completedByCourse[p.course_id] = (completedByCourse[p.course_id] || 0) + 1;
        }
      });

      if (!stCourses.length) {
        bodyHost.innerHTML = LMS.alertHtml('info', 'Create a course first before enrolling students.');
        return;
      }

      bodyHost.innerHTML = '' +
        '<p class="lms-form-note" style="margin:0 0 .75rem">Tick a course to enrol this student manually (source: Admin). Untick to revoke access immediately.</p>' +
        '<div class="lms-enrol-list">' +
          stCourses.map(function (c) {
            var e = enrolled[c.id];
            var total = stPublishedLessons[c.id] || 0;
            var done = Math.min(completedByCourse[c.id] || 0, total);
            var pct = total > 0 ? Math.round((100 * done) / total) : 0;
            var statusHtml = '';
            if (e) {
              statusHtml = '<span class="lms-badge ' + (e.source === 'razorpay' ? 'is-success' : 'is-info') + '">' + (e.source === 'razorpay' ? 'Paid via Razorpay' : 'Enrolled by admin') + '</span>' +
                '<span class="lms-small lms-muted">Since ' + esc(LMS.formatDate(e.created_at)) + '</span>' +
                '<span class="lms-small lms-muted">Progress: ' + done + ' of ' + total + ' lessons (' + pct + '%)</span>';
            } else {
              statusHtml = '<span class="lms-badge is-neutral">Not enrolled</span>';
            }
            return '<label class="lms-enrol-row">' +
              '<input type="checkbox" data-enrol-course="' + esc(c.id) + '"' + (e ? ' checked' : '') + ' data-was="' + (e ? '1' : '0') + '" data-source="' + esc(e ? e.source : '') + '">' +
              '<span class="lms-enrol-info">' +
                '<strong>' + esc(c.title) + ' <span class="lms-small lms-muted" style="font-weight:500">\u00b7 ' + esc(money(c.price_paise)) + (c.is_published ? '' : ' \u00b7 draft') + '</span></strong>' +
                '<span class="lms-enrol-status">' + statusHtml + '</span>' +
              '</span>' +
            '</label>';
          }).join('') +
        '</div>' +
        '<div class="lms-modal-actions">' +
          '<button type="button" class="btn btn-ghost" data-modal-close>Close</button>' +
          '<button type="button" class="btn btn-primary" data-save-enrolments>Save changes</button>' +
        '</div>';

      var saveBtn = bodyHost.querySelector('[data-save-enrolments]');
      saveBtn.addEventListener('click', async function () {
        A.modalAlert(modal, '', '');
        var boxes = Array.prototype.slice.call(bodyHost.querySelectorAll('[data-enrol-course]'));
        var adds = [], removes = [];
        boxes.forEach(function (box) {
          var was = box.getAttribute('data-was') === '1';
          var now = box.checked;
          if (now && !was) adds.push(box.getAttribute('data-enrol-course'));
          else if (!now && was) removes.push({ courseId: box.getAttribute('data-enrol-course'), source: box.getAttribute('data-source') });
        });
        if (!adds.length && !removes.length) {
          A.modalAlert(modal, 'info', 'Nothing has changed.');
          return;
        }
        var paidRemovals = removes.filter(function (r) { return r.source === 'razorpay'; });
        if (paidRemovals.length) {
          var names = paidRemovals.map(function (r) { return stCourseTitle(r.courseId); }).join(', ');
          var okay = await LMS.confirmDialog({
            title: 'Revoke a paid enrolment?',
            message: 'Revoking access to ' + names + ' does not refund the student\u2019s Razorpay payment. The payment record stays in your reports. The student will lose access immediately. Continue?',
            confirmText: 'Revoke access',
            danger: true
          });
          if (!okay) return;
        }

        var restore = LMS.setBusy(saveBtn, true, 'Saving\u2026');
        var errors = [];
        for (var i = 0; i < adds.length; i++) {
          var ins = await sb().from('course_enrolments').insert({
            user_id: student.id,
            course_id: adds[i],
            source: 'admin',
            granted_by: A.ctx.user.id
          });
          if (ins.error && ins.error.code !== '23505') {
            errors.push('Enrol in ' + stCourseTitle(adds[i]) + ': ' + prettyError(ins.error));
          }
        }
        for (var j = 0; j < removes.length; j++) {
          var del = await sb().from('course_enrolments').delete().eq('user_id', student.id).eq('course_id', removes[j].courseId);
          if (del.error) errors.push('Revoke ' + stCourseTitle(removes[j].courseId) + ': ' + prettyError(del.error));
        }
        restore();

        if (errors.length) {
          A.modalAlert(modal, 'error', 'Some changes could not be saved: ' + errors.join(' \u00b7 '));
          // Refresh the list so it matches what is really stored.
          try { await refreshStudentsData(); renderStudentsStats(); renderStudentsList(); } catch (e) { /* ignore */ }
          await loadManageBody();
          return;
        }
        modal.close();
        LMS.toast('Enrolments updated for ' + (student.full_name || student.email || 'the student') + '.', 'success');
        try {
          await refreshStudentsData();
          renderStudentsStats();
          renderStudentsList();
        } catch (e) {
          LMS.toast('Saved, but the list could not be refreshed. Please reload the page.', 'warn');
        }
      });
    }

    loadManageBody().catch(function (err) {
      bodyHost.innerHTML = LMS.alertHtml('error', 'Could not open this student: ' + prettyError(err));
    });
  }

  A.register('admin-students', async function initStudents() {
    var view = A.view();
    view.innerHTML = A.loading('Loading students\u2026');

    try {
      stCourses = await A.fetchCourses();
    } catch (err) {
      view.innerHTML = '<div class="lms-alert lms-alert-error" role="alert">Could not load courses: ' + esc(prettyError(err)) + '</div>';
      return;
    }

    try {
      await refreshStudentsData();
    } catch (err) {
      view.innerHTML = A.pageHead('Admin \u00B7 People', 'Students', 'View every registered student, their enrolments and learning progress.') +
        '<div class="lms-alert lms-alert-error" role="alert">Could not load students: ' + esc(prettyError(err)) + '</div>';
      return;
    }

    view.innerHTML = A.pageHead('Admin \u00B7 People', 'Students', 'View every registered student, see their enrolments and progress, and grant or revoke course access.') +
      '<div data-students-stats></div>' +
      '<div class="lms-card">' +
        '<div class="lms-toolbar">' +
          '<div class="field" style="max-width:360px">' +
            '<label for="student-search">Search students</label>' +
            '<input class="input" id="student-search" type="search" placeholder="Name or email address" autocomplete="off">' +
          '</div>' +
          '<div class="field">' +
            '<label for="student-course-filter">Enrolled in</label>' +
            '<select class="select" id="student-course-filter"><option value="">All courses</option>' +
              stCourses.map(function (c) { return '<option value="' + esc(c.id) + '">' + esc(c.title) + '</option>'; }).join('') +
            '</select>' +
          '</div>' +
        '</div>' +
        '<div data-students-list></div>' +
      '</div>' +
      '<p class="lms-form-note" style="margin-top:1rem">Showing up to 2,000 most recent accounts. Student passwords and payment details are never visible here. Use the Payments page for transaction records.</p>';

    renderStudentsStats();
    renderStudentsList();

    var searchInput = view.querySelector('#student-search');
    searchInput.addEventListener('input', function () {
      stSearch = searchInput.value;
      stPage = 0;
      renderStudentsList();
    });
    view.querySelector('#student-course-filter').addEventListener('change', function (e) {
      stCourseFilter = e.target.value;
      stPage = 0;
      renderStudentsList();
    });

    if (!view.dataset.adminBound) {
      view.dataset.adminBound = '1';
      view.addEventListener('click', function (e) {
        var t = e.target;
        if (!t || !t.closest) return;
        var pageBtn = t.closest('[data-st-page]');
        if (pageBtn && !pageBtn.disabled) {
          stPage = parseInt(pageBtn.getAttribute('data-st-page'), 10) || 0;
          renderStudentsList();
          var list = view.querySelector('[data-students-list]');
          if (list && list.scrollIntoView) { try { list.scrollIntoView({ block: 'start', behavior: 'smooth' }); } catch (err) { /* ignore */ } }
          return;
        }
        var manageBtn = t.closest('[data-manage-student]');
        if (manageBtn) {
          var student = findById(stStudents, manageBtn.getAttribute('data-manage-student'));
          if (student) openManageStudentModal(student);
          return;
        }
      });
    }
  });

  /* ====================================================================== */
  /* PAYMENTS                                                               */
  /* ====================================================================== */
  var PAY_PAGE_SIZE = 25;
  var payRows = [];
  var payCourses = [];
  var payProfiles = {};
  var paySearch = '';
  var payStatus = '';
  var payCourse = '';
  var payPage = 0;

  function payBadge(status) {
    var map = {
      paid: ['is-success', 'Paid'],
      pending: ['is-warn', 'Confirming'],
      created: ['is-neutral', 'Payment started'],
      failed: ['is-danger', 'Failed'],
      cancelled: ['is-neutral', 'Cancelled'],
      refunded: ['is-info', 'Refunded']
    };
    var item = map[status] || ['is-neutral', status || 'Unknown'];
    return '<span class="lms-badge ' + item[0] + '">' + esc(item[1]) + '</span>';
  }

  function payCourseTitle(courseId) {
    var c = findById(payCourses, courseId);
    return c ? c.title : 'Removed course';
  }

  function payStudentHtml(p) {
    if (!p.user_id) return '<span class="is-muted">Deleted account</span>';
    var prof = payProfiles[p.user_id];
    if (!prof) return '<span class="is-muted">Unknown student</span><div class="lms-small is-mono">' + esc(String(p.user_id).slice(0, 8)) + '\u2026</div>';
    return '<div class="lms-two-line"><strong>' + esc(prof.full_name || 'Student') + '</strong><span>' + esc(prof.email || '') + '</span></div>';
  }

  function filteredPayments() {
    var q = paySearch.trim().toLowerCase();
    return payRows.filter(function (p) {
      if (payStatus && p.status !== payStatus) return false;
      if (payCourse && p.course_id !== payCourse) return false;
      if (!q) return true;
      var prof = p.user_id ? payProfiles[p.user_id] : null;
      var hay = [
        prof ? prof.full_name : '', prof ? prof.email : '',
        p.razorpay_payment_id || '', p.razorpay_order_id || '',
        payCourseTitle(p.course_id), p.method || '', p.failure_reason || ''
      ].join(' ').toLowerCase();
      return hay.indexOf(q) !== -1;
    });
  }

  function renderPaymentsList() {
    var host = A.view().querySelector('[data-payments-list]');
    if (!host) return;
    var rows = filteredPayments();
    var info = paginate(rows, payPage, PAY_PAGE_SIZE);
    payPage = info.page;

    if (!payRows.length) {
      host.innerHTML = LMS.emptyState({
        title: 'No payments yet',
        text: 'Transactions appear here as soon as a student starts a checkout. Payment status is confirmed by Razorpay on the server and cannot be edited from this dashboard.'
      });
      return;
    }
    if (!rows.length) {
      host.innerHTML = '<div class="lms-empty" style="padding:2rem 1rem"><h3>No payments match your filters</h3><p>Try a different search term, status or course.</p></div>';
      return;
    }

    var body = info.items.map(function (p) {
      var refs = '';
      if (p.razorpay_payment_id) refs += '<div class="is-mono">' + esc(p.razorpay_payment_id) + '</div>';
      if (p.razorpay_order_id) refs += '<div class="is-mono">' + esc(p.razorpay_order_id) + '</div>';
      if (!refs) refs = '<span class="is-muted">\u2014</span>';

      var statusCell = payBadge(p.status);
      if (p.status === 'paid' && p.paid_at) statusCell += '<div class="lms-small lms-muted" style="margin-top:.25rem">' + esc(LMS.formatDate(p.paid_at, true)) + '</div>';
      if (p.status === 'failed' && p.failure_reason) statusCell += '<div class="lms-small lms-muted" style="margin-top:.25rem;max-width:220px;white-space:normal">' + esc(p.failure_reason) + '</div>';
      if (p.status === 'refunded' && p.refunded_at) statusCell += '<div class="lms-small lms-muted" style="margin-top:.25rem">Refunded ' + esc(LMS.formatDate(p.refunded_at)) + '</div>';

      var method = p.method ? String(p.method).replace(/_/g, ' ').toUpperCase() : '\u2014';
      var verified = p.verified_via === 'verify' ? 'Checkout return' : (p.verified_via === 'webhook' ? 'Webhook' : '\u2014');

      return '<tr>' +
        '<td class="is-muted lms-nowrap">' + esc(LMS.formatDate(p.created_at, true)) + '</td>' +
        '<td>' + payStudentHtml(p) + '</td>' +
        '<td><span style="font-weight:600">' + esc(payCourseTitle(p.course_id)) + '</span></td>' +
        '<td class="lms-nowrap"><strong>' + esc(money(p.amount_paise)) + '</strong></td>' +
        '<td>' + statusCell + '</td>' +
        '<td class="lms-nowrap is-muted">' + esc(method) + '</td>' +
        '<td>' + refs + '</td>' +
        '<td class="lms-nowrap is-muted">' + esc(verified) + '</td>' +
        '</tr>';
    }).join('');

    host.innerHTML = '<div class="lms-table-wrap"><table class="lms-table" style="min-width:1080px">' +
      '<thead><tr><th>Date</th><th>Student</th><th>Course</th><th>Amount</th><th>Status</th><th>Method</th><th>Razorpay reference</th><th>Verified via</th></tr></thead>' +
      '<tbody>' + body + '</tbody></table></div>' +
      pagerHtml(info, 'data-pay-page', 'payments');
  }

  A.register('admin-payments', async function initPayments() {
    var view = A.view();
    view.innerHTML = A.loading('Loading payments\u2026');

    try {
      var results = await Promise.all([
        sb().from('payments').select('id, user_id, course_id, razorpay_order_id, razorpay_payment_id, amount_paise, currency, status, method, failure_reason, verified_via, paid_at, refunded_at, created_at').order('created_at', { ascending: false }).limit(2000),
        A.fetchCourses(),
        sb().from('profiles').select('id, full_name, email')
      ]);
      if (results[0].error) throw results[0].error;
      if (results[1].error) throw results[1].error;
      if (results[2].error) throw results[2].error;
      payRows = results[0].data || [];
      payCourses = results[1];
      payProfiles = {};
      (results[2].data || []).forEach(function (p) { payProfiles[p.id] = p; });
    } catch (err) {
      view.innerHTML = A.pageHead('Admin \u00B7 Finance', 'Payments', 'Every Razorpay transaction across all courses.') +
        '<div class="lms-alert lms-alert-error" role="alert">Could not load payments: ' + esc(prettyError(err)) + '</div>';
      return;
    }

    var paidTotal = 0, paidCount = 0, pendingCount = 0, failedCount = 0, refundedTotal = 0;
    payRows.forEach(function (p) {
      if (p.status === 'paid') { paidTotal += Number(p.amount_paise) || 0; paidCount++; }
      else if (p.status === 'pending' || p.status === 'created') pendingCount++;
      else if (p.status === 'failed') failedCount++;
      else if (p.status === 'refunded') refundedTotal += Number(p.amount_paise) || 0;
    });

    view.innerHTML = A.pageHead('Admin \u00B7 Finance', 'Payments', 'A read-only ledger of every Razorpay order. Access is granted only by the server after Razorpay confirms a captured payment.') +
      '<div class="lms-stats is-4">' +
        A.statCard('Total received', money(paidTotal), paidCount + ' successful payment' + (paidCount === 1 ? '' : 's')) +
        A.statCard('Confirming / started', String(pendingCount), 'Pending capture or abandoned checkout') +
        A.statCard('Failed attempts', String(failedCount), 'No money was captured') +
        A.statCard('Refunded', money(refundedTotal), refundedTotal > 0 ? 'Refunds recorded on payments' : 'No refunds recorded') +
      '</div>' +
      '<div class="lms-card">' +
        '<div class="lms-toolbar">' +
          '<div class="field" style="max-width:340px">' +
            '<label for="pay-search">Search payments</label>' +
            '<input class="input" id="pay-search" type="search" placeholder="Student, email, payment or order ID" autocomplete="off">' +
          '</div>' +
          '<div class="field">' +
            '<label for="pay-status">Status</label>' +
            '<select class="select" id="pay-status">' +
              '<option value="">All statuses</option>' +
              '<option value="paid">Paid</option>' +
              '<option value="pending">Confirming</option>' +
              '<option value="created">Payment started</option>' +
              '<option value="failed">Failed</option>' +
              '<option value="cancelled">Cancelled</option>' +
              '<option value="refunded">Refunded</option>' +
            '</select>' +
          '</div>' +
          '<div class="field">' +
            '<label for="pay-course">Course</label>' +
            '<select class="select" id="pay-course"><option value="">All courses</option>' +
              payCourses.map(function (c) { return '<option value="' + esc(c.id) + '">' + esc(c.title) + '</option>'; }).join('') +
            '</select>' +
          '</div>' +
        '</div>' +
        '<div data-payments-list></div>' +
      '</div>' +
      '<p class="lms-form-note" style="margin-top:1rem">Showing up to 2,000 most recent payments. This page is read-only: payments are created and confirmed only by the secure checkout flow, signature verification and Razorpay webhooks. For refunds, use the Razorpay dashboard \u2013 refunds are reflected here automatically. Accounting source of truth: your Razorpay dashboard.</p>';

    renderPaymentsList();

    view.querySelector('#pay-search').addEventListener('input', function (e) {
      paySearch = e.target.value;
      payPage = 0;
      renderPaymentsList();
    });
    view.querySelector('#pay-status').addEventListener('change', function (e) {
      payStatus = e.target.value;
      payPage = 0;
      renderPaymentsList();
    });
    view.querySelector('#pay-course').addEventListener('change', function (e) {
      payCourse = e.target.value;
      payPage = 0;
      renderPaymentsList();
    });

    if (!view.dataset.adminBound) {
      view.dataset.adminBound = '1';
      view.addEventListener('click', function (e) {
        var t = e.target;
        if (!t || !t.closest) return;
        var pageBtn = t.closest('[data-pay-page]');
        if (pageBtn && !pageBtn.disabled) {
          payPage = parseInt(pageBtn.getAttribute('data-pay-page'), 10) || 0;
          renderPaymentsList();
          var list = view.querySelector('[data-payments-list]');
          if (list && list.scrollIntoView) { try { list.scrollIntoView({ block: 'start', behavior: 'smooth' }); } catch (err) { /* ignore */ } }
        }
      });
    }
  });
})();
