// Unit tests for material upload rules, R2 presigning and CORS (node --test tests/).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getFileExtension,
  isAllowedResourceFile,
  sanitizeFileName,
  MAX_RESOURCE_BYTES,
} from '../supabase/functions/_shared/files.ts';
import { presignR2GetUrl } from '../supabase/functions/_shared/r2.ts';
import { parseAllowedOrigins, corsHeaders, isOriginAllowed } from '../supabase/functions/_shared/http.ts';

test('getFileExtension handles normal names, uppercase and paths', () => {
  assert.equal(getFileExtension('Notes.PDF'), 'pdf');
  assert.equal(getFileExtension('C:\\fakepath\\Chapter 1 Assignment.XLSX'), 'xlsx');
  assert.equal(getFileExtension('no-extension'), '');
  assert.equal(getFileExtension('.hidden'), '');
  assert.equal(getFileExtension('archive.tar.zip'), 'zip');
});

test('isAllowedResourceFile allows only the documented types under the size limit', () => {
  for (const name of ['a.pdf', 'b.xlsx', 'c.xls', 'd.csv', 'e.docx', 'f.pptx', 'g.zip']) {
    assert.equal(isAllowedResourceFile(name, 1024), true, name);
  }
  for (const name of ['a.exe', 'b.html', 'c.js', 'd.svg', 'e.mp4', 'f.pdf.exe', 'g']) {
    assert.equal(isAllowedResourceFile(name, 1024), false, name);
  }
  assert.equal(isAllowedResourceFile('a.pdf', 0), false);
  assert.equal(isAllowedResourceFile('a.pdf', -5), false);
  assert.equal(isAllowedResourceFile('a.pdf', MAX_RESOURCE_BYTES), true);
  assert.equal(isAllowedResourceFile('a.pdf', MAX_RESOURCE_BYTES + 1), false);
});

test('sanitizeFileName strips directories and unsafe characters', () => {
  assert.equal(sanitizeFileName('../../etc/passwd'), 'passwd');
  assert.equal(sanitizeFileName('Chapter 1 Notes (final).pdf'), 'Chapter_1_Notes_final.pdf');
  assert.equal(sanitizeFileName('a<b>c:d.xlsx'), 'abcd.xlsx');
  assert.equal(sanitizeFileName(''), 'file');
});

test('presignR2GetUrl produces an AWS SigV4 query-signed URL', async () => {
  const url = await presignR2GetUrl({
    accountId: 'acct123',
    accessKeyId: 'AKIDEXAMPLE',
    secretAccessKey: 'secret',
    bucket: 'oltrix-materials',
    key: 'courses/c1/lesson 1/notes.pdf',
    expiresInSeconds: 90,
    downloadFileName: 'Notes.pdf',
    now: new Date('2026-12-31T00:00:00Z'),
  });
  const parsed = new URL(url);
  assert.equal(parsed.origin, 'https://acct123.r2.cloudflarestorage.com');
  assert.equal(parsed.pathname, '/oltrix-materials/courses/c1/lesson%201/notes.pdf');
  assert.equal(parsed.searchParams.get('X-Amz-Algorithm'), 'AWS4-HMAC-SHA256');
  assert.equal(
    parsed.searchParams.get('X-Amz-Credential'),
    'AKIDEXAMPLE/20261231/auto/s3/aws4_request',
  );
  assert.equal(parsed.searchParams.get('X-Amz-Date'), '20261231T000000Z');
  assert.equal(parsed.searchParams.get('X-Amz-Expires'), '90');
  assert.equal(parsed.searchParams.get('X-Amz-SignedHeaders'), 'host');
  assert.equal(parsed.searchParams.get('response-content-disposition'), 'attachment; filename="Notes.pdf"');
  assert.match(parsed.searchParams.get('X-Amz-Signature') ?? '', /^[0-9a-f]{64}$/);
  // expires is clamped to <= 1 hour and >= 10 seconds
  const clamped = new URL(await presignR2GetUrl({
    accountId: 'acct123', accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'secret',
    bucket: 'b', key: 'k', expiresInSeconds: 999999, now: new Date('2026-12-31T00:00:00Z'),
  }));
  assert.equal(clamped.searchParams.get('X-Amz-Expires'), '3600');
  await assert.rejects(() => presignR2GetUrl({ accountId: '', accessKeyId: 'a', secretAccessKey: 'b', bucket: 'c', key: 'd' }));
});

test('CORS allow-list reflects only configured origins', () => {
  const allowed = parseAllowedOrigins('https://staging.oltrix.in, https://oltrix.in/');
  assert.ok(allowed.includes('https://oltrix.in'));
  assert.ok(allowed.includes('https://staging.oltrix.in'));
  assert.ok(!allowed.includes('https://oltrix.in/')); // normalised

  const okHeaders = corsHeaders('https://oltrix.in', allowed);
  assert.equal(okHeaders['Access-Control-Allow-Origin'], 'https://oltrix.in');

  const evil = corsHeaders('https://evil.example', allowed);
  assert.equal(evil['Access-Control-Allow-Origin'], undefined);
  assert.equal(isOriginAllowed('https://evil.example', allowed), false);
  assert.equal(isOriginAllowed('http://localhost:5501', allowed), true);
  assert.equal(isOriginAllowed(null, allowed), true); // server-to-server / curl
});
