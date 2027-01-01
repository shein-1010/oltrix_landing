/* ============================================================================
   Oltrix Education LMS - public catalogue + course detail page
   - [data-lms-catalogue] on /courses renders the live online courses.
   - [data-course-detail] on /course/ renders one course + Buy now flow.
   Exposes `window.LMS_CATALOGUE` (cardHtml is reused by the dashboard).
   ========================================================================== */
(function () {
  'use strict';

  function esc(v) { return LMS.esc(v); }

  function metaIcon(kind) {
    if (kind === 'clock') {
      return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
    }
    if (kind === 'layers') {
      return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 2 9 5-9 5-9-5 9-5z"/><path d="m3 12 9 5 9-5"/><path d="m3 17 9 5 9-5"/></svg>';
    }
    return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m10 8 6 4-6 4V8z"/></svg>';
  }

  function checkIcon() {
    return '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
  }

  function priceLabel(paise) {
    return Number(paise) > 0 ? LMS.money(paise) : 'Free';
  }

  /** Whole-number discount (0 when there is no higher original price). */
  function discountPercent(pricePaise, comparePaise) {
    var price = Number(pricePaise) || 0;
    var compare = Number(comparePaise) || 0;
    if (price <= 0 || compare <= price) return 0;
    return Math.round((1 - price / compare) * 100);
  }

  /** Struck-through original price + offer badge, e.g. "<s>₹1,999</s> 95% OFF". */
  function offerHtml(course) {
    var pct = discountPercent(course.price_paise, course.compare_at_price_paise);
    if (!pct) return '';
    return '<s class="lms-price-was">' + esc(LMS.money(course.compare_at_price_paise)) + '</s>' +
      '<span class="lms-price-off">' + pct + '% OFF</span>';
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

  /** Course card used in the public catalogue. */
  function cardHtml(course) {
    var slug = course.slug || '';
    var href = '/course/?slug=' + encodeURIComponent(slug);
    var learnHref = '/learn/?course=' + encodeURIComponent(slug);
    var isFree = !(Number(course.price_paise) > 0);
    var cta = '';
    if (course.enrolled) {
      cta = '<a class="btn btn-primary btn-sm" href="' + learnHref + '">Continue learning</a>';
    } else if (isFree) {
      cta = '<a class="btn btn-primary btn-sm" href="/contact/?course=' + encodeURIComponent(slug) + '">Enquire</a>';
    } else {
      cta = '<button class="btn btn-primary btn-sm" type="button" data-buy="' + esc(slug) + '">Buy now</button>';
    }

    var meta = '';
    if (course.duration_label) meta += '<span class="lms-meta-pill">' + metaIcon('clock') + esc(course.duration_label) + '</span>';
    meta += '<span class="lms-meta-pill">' + metaIcon('layers') + esc(Number(course.chapter_count) || 0) + ' chapter' + (Number(course.chapter_count) === 1 ? '' : 's') + '</span>';
    meta += '<span class="lms-meta-pill">' + metaIcon('play') + esc(Number(course.lesson_count) || 0) + ' lesson' + (Number(course.lesson_count) === 1 ? '' : 's') + '</span>';

    return '' +
      '<article class="lms-course-card">' +
        thumbHtml(course) +
        '<div class="lms-course-body">' +
          '<h3 class="lms-course-title"><a href="' + href + '">' + esc(course.title) + '</a></h3>' +
          '<p class="lms-course-desc">' + esc(course.short_description || '') + '</p>' +
          '<div class="lms-course-meta">' + meta + '</div>' +
          '<div class="lms-course-foot">' +
            '<div class="lms-price"><span class="lms-price-row"><strong>' + (isFree ? 'Free' : esc(priceLabel(course.price_paise))) + '</strong>' + (isFree ? '' : offerHtml(course)) + '</span><small>' + (isFree ? 'Enrolment by Oltrix' : 'One-time payment') + '</small></div>' +
            '<div class="lms-course-actions">' +
              '<a class="btn btn-ghost btn-sm" href="' + href + '">View course</a>' +
              cta +
            '</div>' +
          '</div>' +
        '</div>' +
      '</article>';
  }

  function buyAlert(type, message) {
    return '<div class="lms-alert lms-alert-' + type + '" role="' + (type === 'error' ? 'alert' : 'status') + '">' + esc(message) + '</div>';
  }

  /** Runs the purchase flow and pipes its status into an optional message box. */
  function startPurchase(slug, button, msgEl) {
    return LMS_CHECKOUT.purchase(slug, {
      button: button || null,
      onStatus: function (event, detail) {
        if (!msgEl) return;
        if (event === 'opening') {
          msgEl.innerHTML = '';
        } else if (event === 'verifying') {
          msgEl.innerHTML = buyAlert('info', 'Verifying your payment\u2026');
        } else if (event === 'paid') {
          msgEl.innerHTML = buyAlert('success', 'Payment successful. Opening your course\u2026');
        } else if (event === 'pending') {
          msgEl.innerHTML = buyAlert('warn', 'Payment received. It is being confirmed \u2013 your access will unlock automatically.');
        } else if (event === 'cancelled') {
          msgEl.innerHTML = buyAlert('info', 'Checkout closed. You have not been charged \u2013 you can buy anytime.');
        } else if (event === 'error') {
          msgEl.innerHTML = buyAlert('error', (detail && detail.message) || 'The payment could not be completed. Please try again.');
        }
      }
    });
  }

  /* ====================================================================== */
  /* CATALOGUE SECTION ( /courses )                                         */
  /* ====================================================================== */
  function launchingSoon() {
    return '' +
      '<div class="lms-empty">' +
        '<div class="lms-empty-icon" aria-hidden="true">' +
          '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>' +
        '</div>' +
        '<h3>Online courses are launching soon</h3>' +
        '<p>We are putting the finishing touches on our self-paced online courses. In the meantime, <a href="/contact/">talk to us</a> about upcoming batches.</p>' +
      '</div>';
  }

  async function initCatalogue(host) {
    if (!LMS.isConfigured()) {
      host.innerHTML = launchingSoon();
      return;
    }

    host.innerHTML = LMS.loadingBlock('Loading online courses\u2026');

    if (!host.dataset.lmsBound) {
      host.dataset.lmsBound = '1';
      host.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-buy]');
        if (btn && host.contains(btn)) {
          startPurchase(btn.getAttribute('data-buy'), btn, null);
          return;
        }
        var retry = e.target.closest('[data-catalogue-retry]');
        if (retry) initCatalogue(host);
      });
    }

    try {
      var courses = await LMS.rpc('get_public_courses');
      if (!Array.isArray(courses) || courses.length === 0) {
        host.innerHTML = launchingSoon();
        return;
      }
      host.innerHTML = '' +
        '<div class="lms-course-grid">' + courses.map(cardHtml).join('') + '</div>' +
        '<p class="lms-form-note" style="margin-top:1.1rem">Prices are in Indian Rupees and include all taxes. Payments are processed securely by Razorpay. By buying you agree to our <a href="/terms">Terms</a> and <a href="/refund">Refund policy</a>.</p>';

      var auto = await LMS_CHECKOUT.consumeAutoBuy();
      if (auto) {
        var autoBtn = host.querySelector('[data-buy="' + auto + '"]');
        if (autoBtn) startPurchase(auto, autoBtn, null);
      }
    } catch (err) {
      host.innerHTML = '' +
        '<div class="lms-alert lms-alert-error" role="alert">We could not load the online courses right now. ' +
          '<button type="button" class="btn-link" data-catalogue-retry>Try again</button>' +
        '</div>';
    }
  }

  /* ====================================================================== */
  /* COURSE DETAIL ( /course/?slug=... )                                    */
  /* ====================================================================== */
  function notFoundHtml() {
    return '' +
      '<div class="lms-empty">' +
        '<div class="lms-empty-icon" aria-hidden="true">' +
          '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/></svg>' +
        '</div>' +
        '<h2>Course not found</h2>' +
        '<p>This course may have been moved or is not published yet.</p>' +
        '<div class="lms-empty-action"><a class="btn btn-primary" href="/courses#online-courses">Browse online courses</a></div>' +
      '</div>';
  }

  function renderDetail(course) {
    var slug = course.slug;
    var learnHref = '/learn/?course=' + encodeURIComponent(slug);
    var isFree = !(Number(course.price_paise) > 0);
    var totalDuration = Number(course.total_duration_seconds) || 0;

    var facts = '';
    if (course.level) facts += '<span class="tag">' + esc(course.level) + '</span>';
    if (course.duration_label) facts += '<span class="tag">' + esc(course.duration_label) + '</span>';
    facts += '<span class="tag">' + esc(Number(course.chapter_count) || 0) + (Number(course.chapter_count) === 1 ? ' chapter' : ' chapters') + '</span>';
    facts += '<span class="tag">' + esc(Number(course.lesson_count) || 0) + (Number(course.lesson_count) === 1 ? ' lesson' : ' lessons') + '</span>';
    if (totalDuration > 0) facts += '<span class="tag">' + esc(LMS.duration(totalDuration)) + ' of video</span>';

    var cover = '';
    var img = LMS.safeImageUrl(course.thumbnail_url);
    if (img) {
      cover = '<div class="course-cover"><img src="' + esc(img) + '" alt="" onerror="this.parentNode.remove()"></div>';
    }

    var paragraphs = String(course.description || '').split(/\n{2,}/).map(function (p) { return p.trim(); }).filter(Boolean);
    var descHtml = paragraphs.length
      ? paragraphs.map(function (p) { return '<p>' + esc(p).replace(/\n/g, '<br>') + '</p>'; }).join('')
      : '<p class="lms-muted">Full course details will be added here soon.</p>';

    var chapters = Array.isArray(course.chapters) ? course.chapters : [];
    var curriculumHtml = chapters.length
      ? chapters.map(function (ch) {
          var lessons = Array.isArray(ch.lessons) ? ch.lessons : [];
          var lessonRows = lessons.map(function (l, idx) {
            var dur = LMS.duration(l.duration_seconds);
            return '' +
              '<li>' +
                '<span class="curr-num">' + (idx + 1) + '</span>' +
                '<span class="curr-title">' + esc(l.title) + '</span>' +
                (dur ? '<span class="curr-dur">' + esc(dur) + '</span>' : '') +
              '</li>';
          }).join('');
          if (!lessons.length) lessonRows = '<li><span class="curr-title lms-muted">Lessons are being added.</span></li>';
          return '' +
            '<div class="curr-chapter">' +
              '<div class="curr-head"><h3>' + esc(ch.title) + '</h3><span>' + lessons.length + (lessons.length === 1 ? ' lesson' : ' lessons') + '</span></div>' +
              '<ol class="curr-lessons">' + lessonRows + '</ol>' +
            '</div>';
        }).join('')
      : '<div class="lms-empty" style="padding:1.75rem 1rem"><p>The curriculum for this course is being finalised.</p></div>';

    var buyArea = '';
    if (course.enrolled) {
      buyArea = '' +
        '<div class="lms-alert lms-alert-success" role="status">You are enrolled in this course.</div>' +
        '<a class="btn btn-primary" href="' + learnHref + '">Start learning</a>' +
        '<a class="btn btn-ghost" href="/dashboard/courses/">Go to My Courses</a>';
    } else if (isFree) {
      buyArea = '' +
        '<a class="btn btn-primary" href="/contact/?course=' + encodeURIComponent(slug) + '">Contact us to enrol</a>' +
        '<p class="lms-buy-note">Enrolment for this course is handled by our team.</p>';
    } else {
      buyArea = '' +
        '<button class="btn btn-primary" type="button" id="detail-buy" data-buy="' + esc(slug) + '">Buy now \u00b7 ' + esc(LMS.money(course.price_paise)) + '</button>' +
        '<p class="lms-buy-note">Secure payment via Razorpay (UPI, cards, net banking). Before paying you will create a free account &ndash; or sign in if you already have one. By buying you agree to our <a href="/terms">Terms</a> and <a href="/refund">Refund policy</a>.</p>';
    }

    var priceBlock = course.enrolled
      ? '<div class="lms-buy-price"><strong>Enrolled</strong><span>You have full access</span></div>'
      : '<div class="lms-buy-price"><strong>' + esc(priceLabel(course.price_paise)) + '</strong>' + (isFree ? '' : offerHtml(course)) + '<span>' + (isFree ? '' : 'One-time payment \u00b7 lifetime access') + '</span></div>';

    return '' +
      '<section class="course-detail-head">' +
        '<div class="container">' +
          '<div class="course-hero">' +
            '<div class="course-hero-main">' +
              '<nav class="breadcrumb" aria-label="Breadcrumb">' +
                '<a href="/">Home</a>' +
                '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>' +
                '<a href="/courses#online-courses">Online courses</a>' +
                '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>' +
                '<span aria-current="page">' + esc(course.title) + '</span>' +
              '</nav>' +
              '<h1>' + esc(course.title) + '</h1>' +
              '<p class="course-lead">' + esc(course.short_description || '') + '</p>' +
              '<div class="course-facts">' + facts + '</div>' +
              cover +
            '</div>' +
            '<aside class="lms-buy-card" aria-label="Enrol in this course">' +
              priceBlock +
              buyArea +
              '<div class="lms-buy-msg" data-buy-msg></div>' +
              '<ul class="lms-trust">' +
                '<li>' + checkIcon() + '<span>Chapter-wise video lessons you can watch at your own pace</span></li>' +
                '<li>' + checkIcon() + '<span>Downloadable notes and practice files</span></li>' +
                '<li>' + checkIcon() + '<span>Progress saved automatically on every device</span></li>' +
                '<li>' + checkIcon() + '<span>Instant access as soon as your payment is confirmed</span></li>' +
              '</ul>' +
            '</aside>' +
          '</div>' +
        '</div>' +
      '</section>' +
      '<section class="section">' +
        '<div class="container">' +
          '<div class="course-body-grid">' +
            '<div class="course-description">' +
              '<div class="section-head" style="margin-bottom:1rem"><p class="eyebrow">About this course</p><h2 style="font-size:clamp(1.5rem,2.6vw,2rem)">What you will learn</h2></div>' +
              descHtml +
            '</div>' +
            '<div>' +
              '<div class="section-head" style="margin-bottom:1rem"><p class="eyebrow">Curriculum</p><h2 style="font-size:clamp(1.5rem,2.6vw,2rem)">Course outline</h2></div>' +
              curriculumHtml +
            '</div>' +
          '</div>' +
        '</div>' +
      '</section>';
  }

  async function initDetail(host) {
    if (!LMS.isConfigured()) {
      host.innerHTML = LMS.setupBanner();
      return;
    }

    var slug = (LMS.param('slug') || LMS.param('course') || '').trim().toLowerCase();
    if (!slug) {
      host.innerHTML = '<div class="container" style="padding-top:3rem">' + notFoundHtml() + '</div>';
      return;
    }

    host.innerHTML = '<div class="container" style="padding-top:3rem">' + LMS.loadingBlock('Loading course\u2026') + '</div>';

    if (!host.dataset.lmsBound) {
      host.dataset.lmsBound = '1';
      host.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-buy]');
        if (btn && host.contains(btn)) {
          startPurchase(btn.getAttribute('data-buy'), btn, host.querySelector('[data-buy-msg]'));
          return;
        }
        var retry = e.target.closest('[data-detail-retry]');
        if (retry) initDetail(host);
      });
    }

    var course = null;
    try {
      course = await LMS.rpc('get_public_course', { p_slug: slug });
    } catch (err) {
      host.innerHTML = '<div class="container" style="padding-top:3rem"><div class="lms-alert lms-alert-error" role="alert">We could not load this course right now. ' +
        '<button type="button" class="btn-link" data-detail-retry>Try again</button></div></div>';
      return;
    }

    if (!course || !course.slug) {
      host.innerHTML = '<div class="container" style="padding-top:3rem">' + notFoundHtml() + '</div>';
      return;
    }

    document.title = course.title + ' - Oltrix Education';
    var metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc && course.short_description) metaDesc.setAttribute('content', course.short_description);

    host.innerHTML = renderDetail(course);

    // Coming back from sign-in with ?buy=<slug>: start checkout automatically.
    var auto = await LMS_CHECKOUT.consumeAutoBuy();
    if (auto === slug) {
      var buyBtn = host.querySelector('[data-buy="' + slug + '"]');
      if (buyBtn) startPurchase(slug, buyBtn, host.querySelector('[data-buy-msg]'));
    }
  }

  /* ---- boot ---------------------------------------------------------------- */
  function boot() {
    // The course detail page (/course/) gets its header/footer from layout.js;
    // the catalogue section on /courses uses the static site header instead.
    if (window.OltrixLayout && document.getElementById('lms-header')) {
      OltrixLayout.mount({ active: 'courses' });
    }
    var catalogueHost = document.querySelector('[data-lms-catalogue]');
    if (catalogueHost) initCatalogue(catalogueHost);
    var detailHost = document.querySelector('[data-course-detail]');
    if (detailHost) initDetail(detailHost);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  window.LMS_CATALOGUE = {
    cardHtml: cardHtml,
    priceLabel: priceLabel,
    discountPercent: discountPercent,
    offerHtml: offerHtml,
    startPurchase: startPurchase,
    thumbHtml: thumbHtml
  };
})();
