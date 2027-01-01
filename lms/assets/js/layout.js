/* Oltrix Education LMS - shared chrome (header / footer / dashboard sidebars).
   Reuses the exact classes from /style.css so every LMS page looks like the
   rest of oltrix.in. No dependencies. */
(function () {
  'use strict';

  var BRAND = '' +
    '<a class="brand" href="/" aria-label="Oltrix Education - home">' +
      '<img class="brand-mark" src="/favicon.png" alt="" width="34" height="36">' +
      '<span class="brand-text"><span class="brand-name">Oltrix</span><span class="brand-sub">Education</span></span>' +
    '</a>';

  var NAV_LINKS = [
    { id: 'home', label: 'Home', href: '/' },
    { id: 'courses', label: 'Courses', href: '/courses' },
    { id: 'about', label: 'About', href: '/about' },
    { id: 'contact', label: 'Contact', href: '/contact' }
  ];

  function header(active) {
    var links = NAV_LINKS.map(function (l) {
      var on = l.id === active;
      return '<a class="nav-link' + (on ? ' is-active' : '') + '" href="' + l.href + '"' +
        (on ? ' aria-current="page"' : '') + '>' + l.label + '</a>';
    }).join('');

    return '' +
      '<a class="skip-link" href="#main">Skip to content</a>' +
      '<header class="site-header" data-header>' +
        '<div class="container header-inner">' +
          BRAND +
          '<nav class="site-nav" id="site-nav" aria-label="Main navigation">' +
            links +
            '<span class="lms-auth-slot" id="lms-auth-slot">' +
              '<a class="nav-link" href="/login">Sign in</a>' +
              '<a class="btn btn-primary nav-cta" href="/register">Get started</a>' +
            '</span>' +
          '</nav>' +
          '<button class="nav-toggle" type="button" aria-expanded="false" aria-controls="site-nav" aria-label="Open menu">' +
            '<span></span><span></span><span></span>' +
          '</button>' +
        '</div>' +
      '</header>';
  }

  var FOOTER = '' +
    '<footer class="site-footer">' +
      '<div class="container">' +
        '<div class="footer-grid">' +
          '<div class="footer-brand">' +
            BRAND +
            '<p>Practical, career-focused training in data, AI and analytics. Built around real projects and working mentors.</p>' +
          '</div>' +
          '<div class="footer-col">' +
            '<h4>Explore</h4>' +
            '<ul>' +
              '<li><a href="/">Home</a></li>' +
              '<li><a href="/courses">Courses</a></li>' +
              '<li><a href="/courses#online-courses">Learn online</a></li>' +
              '<li><a href="/about">About</a></li>' +
              '<li><a href="/contact">Contact</a></li>' +
            '</ul>' +
          '</div>' +
          '<div class="footer-col">' +
            '<h4>Programs</h4>' +
            '<ul>' +
              '<li><a href="/courses#ai-engineer">AI Engineer</a></li>' +
              '<li><a href="/courses#data-science">Data Science</a></li>' +
              '<li><a href="/courses#machine-learning">Machine Learning &amp; AI</a></li>' +
              '<li><a href="/courses#data-analytics">Data Analytics</a></li>' +
              '<li><a href="/courses#power-bi">Power BI</a></li>' +
              '<li><a href="/courses#sql">SQL</a></li>' +
            '</ul>' +
          '</div>' +
          '<div class="footer-col">' +
            '<h4>Contact</h4>' +
            '<ul>' +
              '<li><a href="mailto:contact@oltrix.in">contact@oltrix.in</a></li>' +
              '<li><a href="https://wa.me/918289903410" target="_blank" rel="noopener">+91 82899 03410</a></li>' +
              '<li>Perambra, Kozhikode</li>' +
              '<li><a href="https://oltrix.in">oltrix.in</a></li>' +
            '</ul>' +
          '</div>' +
        '</div>' +
        '<div class="footer-bottom">' +
          '<p>&copy; <span data-year>2026</span> Oltrix Education. All rights reserved.</p>' +
          '<div class="footer-legal">' +
            '<a href="/terms">Terms</a>' +
            '<a href="/privacy">Privacy</a>' +
            '<a href="/refund">Refunds</a>' +
            '<a href="/contact">Contact</a>' +
          '</div>' +
        '</div>' +
      '</div>' +
    '</footer>';

  var STUDENT_LINKS = [
    { id: 'overview', label: 'Overview', href: '/dashboard', icon: 'grid' },
    { id: 'courses', label: 'My Courses', href: '/dashboard/courses', icon: 'book' },
    { id: 'progress', label: 'Learning Progress', href: '/dashboard/progress', icon: 'chart' },
    { id: 'profile', label: 'My Profile', href: '/profile', icon: 'user' },
    { id: 'payments', label: 'Payment History', href: '/payment-history', icon: 'card' }
  ];

  var ADMIN_LINKS = [
    { id: 'overview', label: 'Overview', href: '/admin', icon: 'grid' },
    { id: 'courses', label: 'Courses', href: '/admin/courses', icon: 'book' },
    { id: 'chapters', label: 'Chapters', href: '/admin/chapters', icon: 'list' },
    { id: 'lessons', label: 'Lessons & Videos', href: '/admin/lessons', icon: 'play' },
    { id: 'materials', label: 'Learning Materials', href: '/admin/materials', icon: 'file' },
    { id: 'students', label: 'Students', href: '/admin/students', icon: 'users' },
    { id: 'payments', label: 'Payments', href: '/admin/payments', icon: 'card' },
    { id: 'certificates', label: 'Certificates', href: '/admin/certificates', icon: 'award' },
    { id: 'admins', label: 'Admins', href: '/admin/admins', icon: 'shield' }
  ];

  var ICONS = {
    grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>',
    chart: '<path d="M3 3v18h18"/><path d="M7 16v-3M11 16V9M15 16v-5M19 16V6"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    card: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13"/><path d="M3 6h.01M3 12h.01M3 18h.01"/>',
    play: '<circle cx="12" cy="12" r="10"/><path d="m10 8 6 4-6 4V8z"/>',
    file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/>',
    users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    award: '<circle cx="12" cy="8" r="6"/><path d="M15.5 13 17 22l-5-3-5 3 1.5-9"/>',
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>'
  };

  function icon(name) {
    return '<svg class="lms-ico" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICONS[name] || '') + '</svg>';
  }

  function sideLinks(links, active) {
    return links.map(function (l) {
      var on = l.id === active;
      return '<a class="lms-side-link' + (on ? ' is-active' : '') + '" href="' + l.href + '"' +
        (on ? ' aria-current="page"' : '') + '>' + icon(l.icon) + '<span>' + l.label + '</span></a>';
    }).join('');
  }

  function sideUserBlock() {
    return '' +
      '<div class="lms-side-user" data-side-user>' +
        '<span class="lms-avatar" data-side-avatar aria-hidden="true">&#9679;</span>' +
        '<span class="lms-side-user-text">' +
          '<strong data-side-name>Student</strong>' +
          '<span data-side-email></span>' +
        '</span>' +
      '</div>';
  }

  function studentSide(active) {
    return '' +
      '<aside class="lms-side" aria-label="Student dashboard">' +
        sideUserBlock() +
        '<nav class="lms-side-nav" aria-label="Dashboard sections">' +
          sideLinks(STUDENT_LINKS, active) +
          '<button type="button" class="lms-side-link lms-side-logout" data-logout>' + icon('logout') + '<span>Logout</span></button>' +
        '</nav>' +
      '</aside>';
  }

  function adminSide(active) {
    return '' +
      '<aside class="lms-side lms-side-admin" aria-label="Admin dashboard">' +
        '<div class="lms-admin-tag">Administrator</div>' +
        sideUserBlock() +
        '<nav class="lms-side-nav" aria-label="Admin sections">' +
          sideLinks(ADMIN_LINKS, active) +
          '<a class="lms-side-link lms-side-subtle" href="/dashboard">' + icon('user') + '<span>Student dashboard</span></a>' +
          '<a class="lms-side-link lms-side-subtle" href="/">' + icon('book') + '<span>View website</span></a>' +
          '<button type="button" class="lms-side-link lms-side-logout" data-logout>' + icon('logout') + '<span>Logout</span></button>' +
        '</nav>' +
      '</aside>';
  }

  function mount(opts) {
    opts = opts || {};
    var headerHost = document.getElementById('lms-header');
    if (headerHost) headerHost.innerHTML = header(opts.active || '');
    var footerHost = document.getElementById('lms-footer');
    if (footerHost) footerHost.innerHTML = FOOTER;
    if (opts.side === 'student') {
      var s = document.getElementById('lms-side');
      if (s) s.innerHTML = studentSide(opts.sideActive || '');
    }
    if (opts.side === 'admin') {
      var a = document.getElementById('lms-side');
      if (a) a.innerHTML = adminSide(opts.sideActive || '');
    }
    // Bind the freshly injected header and fill the auth slot / sidebar user.
    if (window.LMS && typeof window.LMS.initChrome === 'function') window.LMS.initChrome();
  }

  window.OltrixLayout = { mount: mount, header: header, footer: FOOTER, studentSide: studentSide, adminSide: adminSide };
})();
