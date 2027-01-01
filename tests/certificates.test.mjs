// Unit tests for certificate application validation + admin notification email.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeCertificateInput,
  buildCertificateEmail,
  escapeHtml,
} from '../supabase/functions/_shared/certificates.ts';

test('accepts a valid certificate application and normalises whitespace', () => {
  const res = normalizeCertificateInput({
    full_name: '  Anjali   Menon ',
    email: ' anjali@example.com ',
    mobile: '+91 98765-43210',
  });
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.value.full_name, 'Anjali Menon');
    assert.equal(res.value.email, 'anjali@example.com');
    assert.equal(res.value.mobile, '+919876543210');
  }
});

test('accepts plain 10-digit Indian mobile numbers', () => {
  const res = normalizeCertificateInput({ full_name: 'Rahul', email: 'rahul@example.co.in', mobile: '9876543210' });
  assert.equal(res.ok, true);
  if (res.ok) assert.equal(res.value.mobile, '9876543210');
});

test('rejects invalid names', () => {
  for (const full_name of ['', 'A', '12345', '   ', 'An<script>']) {
    const res = normalizeCertificateInput({ full_name, email: 'a@b.co', mobile: '9876543210' });
    assert.equal(res.ok, false, full_name);
    if (!res.ok) assert.equal(res.field, 'full_name');
  }
});

test('rejects invalid emails', () => {
  for (const email of ['', 'not-an-email', 'a@b', 'a b@c.com', 'a@b.c']) {
    const res = normalizeCertificateInput({ full_name: 'Anjali Menon', email, mobile: '9876543210' });
    assert.equal(res.ok, false, email);
    if (!res.ok) assert.equal(res.field, 'email');
  }
});

test('rejects invalid mobile numbers', () => {
  for (const mobile of ['', '12345', 'abcdefghij', '1234567890123456', '98765 4321a']) {
    const res = normalizeCertificateInput({ full_name: 'Anjali Menon', email: 'a@b.co', mobile });
    assert.equal(res.ok, false, mobile);
    if (!res.ok) assert.equal(res.field, 'mobile');
  }
});

test('handles missing input object', () => {
  const res = normalizeCertificateInput(null);
  assert.equal(res.ok, false);
  if (!res.ok) assert.equal(res.field, 'full_name');
});

test('escapeHtml escapes markup', () => {
  assert.equal(escapeHtml('<b>"A" & \'B\'</b>'), '&lt;b&gt;&quot;A&quot; &amp; &#39;B&#39;&lt;/b&gt;');
});

test('buildCertificateEmail addresses the admin and includes the student details safely', () => {
  const mail = buildCertificateEmail({
    application: {
      id: 'f0000000-0000-4000-8000-000000000001',
      full_name: 'Anjali <Menon>',
      email: 'anjali@example.com',
      mobile: '+919876543210',
      created_at: '2026-12-31T12:00:00Z',
    },
    courseTitle: 'Advanced Excel',
    courseSlug: 'advanced-excel',
    studentEmail: 'anjali@example.com',
    studentId: 'u1',
    adminUrl: 'https://oltrix.in/admin/certificates/',
  });
  assert.match(mail.subject, /Certificate application/);
  assert.match(mail.subject, /Anjali <Menon>/);
  assert.match(mail.subject, /Advanced Excel/);
  assert.match(mail.html, /Anjali &lt;Menon&gt;/);
  assert.doesNotMatch(mail.html, /<Menon>/);
  assert.match(mail.html, /anjali@example\.com/);
  assert.match(mail.html, /\+919876543210/);
  assert.match(mail.html, /within 3 days/i);
  assert.match(mail.html, /https:\/\/oltrix\.in\/admin\/certificates\//);
  assert.match(mail.text, /Full name: Anjali <Menon>/);
  assert.match(mail.text, /Mobile: \+919876543210/);
  assert.match(mail.text, /Course: Advanced Excel \(advanced-excel\)/);
});
