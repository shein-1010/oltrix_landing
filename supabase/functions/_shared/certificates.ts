// Certificate application validation + admin notification email helpers.
// Pure functions - no Deno or Node APIs - so they run in Deno and `node --test`.

export interface CertificateForm {
  full_name: string;
  email: string;
  mobile: string;
}

export type CertificateValidation =
  | { ok: true; value: CertificateForm }
  | { ok: false; field: 'full_name' | 'email' | 'mobile'; error: string };

const CONTROL_RE = /[\u0000-\u001f\u007f]/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function normalizeCertificateInput(raw: Record<string, unknown> | null | undefined): CertificateValidation {
  const fullName = String(raw?.full_name ?? '').replace(/\s+/g, ' ').trim();
  if (
    fullName.length < 2 || fullName.length > 120 || CONTROL_RE.test(fullName) ||
    !/\p{L}/u.test(fullName) || !/^[\p{L}\p{M} .'\-]+$/u.test(fullName)
  ) {
    return { ok: false, field: 'full_name', error: 'Enter your full name as it should appear on the certificate (2-120 characters).' };
  }

  const email = String(raw?.email ?? '').trim();
  if (email.length < 5 || email.length > 254 || CONTROL_RE.test(email) || !EMAIL_RE.test(email)) {
    return { ok: false, field: 'email', error: 'Enter a valid email address.' };
  }

  const rawMobile = String(raw?.mobile ?? '').trim();
  const cleaned = rawMobile.replace(/[\s\-().]/g, '');
  const mobile = cleaned.startsWith('+') ? '+' + cleaned.slice(1).replace(/\D/g, '') : cleaned.replace(/\D/g, '');
  const digits = mobile.startsWith('+') ? mobile.slice(1) : mobile;
  if (CONTROL_RE.test(rawMobile) || !/^\d{10,15}$/.test(digits)) {
    return { ok: false, field: 'mobile', error: 'Enter a valid mobile number (10-15 digits, with country code if outside India).' };
  }

  return { ok: true, value: { full_name: fullName, email, mobile } };
}

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface CertificateEmailApplication {
  id: string;
  full_name: string;
  email: string;
  mobile: string;
  created_at?: string | null;
}

export interface CertificateEmailInput {
  application: CertificateEmailApplication;
  courseTitle: string;
  courseSlug: string;
  studentEmail?: string;
  studentId?: string;
  adminUrl?: string;
}

export interface BuiltCertificateEmail {
  subject: string;
  html: string;
  text: string;
}

export function buildCertificateEmail(input: CertificateEmailInput): BuiltCertificateEmail {
  const app = input.application;
  const courseTitle = input.courseTitle || input.courseSlug || 'Course';
  const subject = `Certificate application - ${app.full_name} - ${courseTitle}`;

  const rows: Array<[string, string]> = [
    ['Full name', app.full_name],
    ['Email', app.email],
    ['Mobile', app.mobile],
    ['Course', `${courseTitle} (${input.courseSlug})`],
    ['Account email', input.studentEmail || '-'],
    ['Student user id', input.studentId || '-'],
    ['Application id', app.id],
    ['Submitted at', app.created_at || new Date().toISOString()],
  ];

  const html = [
    '<div style="font-family:Arial,Helvetica,sans-serif;color:#0f172a;line-height:1.55">',
    '<h2 style="margin:0 0 6px;color:#1d4ed8">New certificate application</h2>',
    `<p style="margin:0 0 16px">A student completed <strong>${escapeHtml(courseTitle)}</strong> and applied for a certificate. Please email the certificate within 3 days.</p>`,
    '<table cellpadding="8" cellspacing="0" style="border-collapse:collapse;border:1px solid #e2e8f0;font-size:14px">',
    rows.map(([label, value]) =>
      `<tr><td style="background:#f8fafc;border:1px solid #e2e8f0;font-weight:bold;white-space:nowrap">${escapeHtml(label)}</td>` +
      `<td style="border:1px solid #e2e8f0">${escapeHtml(value)}</td></tr>`
    ).join(''),
    '</table>',
    input.adminUrl
      ? `<p style="margin:16px 0 0"><a href="${escapeHtml(input.adminUrl)}" style="color:#1d4ed8">Open Certificates in the admin dashboard</a></p>`
      : '',
    '</div>',
  ].join('');

  const text = [
    'New certificate application',
    '',
    'A student completed the course and applied for a certificate. Please email the certificate within 3 days.',
    '',
    ...rows.map(([label, value]) => `${label}: ${value}`),
    input.adminUrl ? `\nAdmin dashboard: ${input.adminUrl}` : '',
  ].join('\n');

  return { subject, html, text };
}
