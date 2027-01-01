// Unit tests for Vimeo video helpers (IDs, privacy lock, embed URL, status).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseVimeoVideoId,
  parseEmbedDomains,
  vimeoLockPayload,
  isVimeoLocked,
  buildVimeoCreatePayload,
  pickVimeoThumbnail,
  summarizeVimeoVideo,
  buildVimeoEmbedUrl,
  MAX_VIDEO_BYTES,
  VIMEO_UPLOAD_CHUNK_BYTES,
  DEFAULT_EMBED_DOMAINS,
} from '../supabase/functions/_shared/vimeo.ts';

test('parseVimeoVideoId accepts numeric ids, API uris and Vimeo links', () => {
  assert.equal(parseVimeoVideoId('123456789'), '123456789');
  assert.equal(parseVimeoVideoId(' 987654321 '), '987654321');
  assert.equal(parseVimeoVideoId(123456789), '123456789');
  assert.equal(parseVimeoVideoId('/videos/123456789'), '123456789');
  assert.equal(parseVimeoVideoId('https://vimeo.com/123456789'), '123456789');
  assert.equal(parseVimeoVideoId('https://vimeo.com/123456789/abcdef1234'), '123456789');
  assert.equal(parseVimeoVideoId('https://player.vimeo.com/video/123456789?h=abc'), '123456789');
  assert.equal(parseVimeoVideoId('https://vimeo.com/manage/videos/123456789'), '123456789');
  assert.equal(parseVimeoVideoId('https://vimeo.com/channels/staffpicks/123'), null);
  for (const bad of ['', 'abc', '12a', 'https://example.com/123456789', '<script>', null, undefined, {}, 0, -5, 1.5]) {
    assert.equal(parseVimeoVideoId(bad), null, String(bad));
  }
});

test('parseEmbedDomains normalises values and falls back to the Oltrix domains', () => {
  assert.deepEqual(parseEmbedDomains(''), DEFAULT_EMBED_DOMAINS);
  assert.deepEqual(parseEmbedDomains(null), DEFAULT_EMBED_DOMAINS);
  assert.deepEqual(parseEmbedDomains('***'), DEFAULT_EMBED_DOMAINS);
  assert.deepEqual(parseEmbedDomains('https://oltrix.in/, http://www.oltrix.in:8080, *.example.com, oltrix.in'), [
    'oltrix.in',
    'www.oltrix.in',
    'example.com',
  ]);
  assert.deepEqual(parseEmbedDomains('localhost:5501, 127.0.0.1'), ['localhost', '127.0.0.1']);
  assert.deepEqual(parseEmbedDomains('bad_domain!, good.in'), ['good.in']);
});

test('vimeoLockPayload locks videos to embed-only on the allowed domains', () => {
  const payload = vimeoLockPayload(['oltrix.in', 'www.oltrix.in']);
  assert.deepEqual(payload, {
    privacy: { view: 'disable', embed: 'whitelist' },
    embed_domains: ['oltrix.in', 'www.oltrix.in'],
  });
  assert.equal(isVimeoLocked({ privacy: { view: 'disable', embed: 'whitelist' } }), true);
  assert.equal(isVimeoLocked({ privacy: { view: 'unlisted', embed: 'whitelist' } }), false);
  assert.equal(isVimeoLocked({ privacy: { view: 'disable', embed: 'public' } }), false);
  assert.equal(isVimeoLocked({}), false);
  // Never returns an empty whitelist (that would lock everyone out).
  assert.deepEqual(vimeoLockPayload([]).embed_domains, DEFAULT_EMBED_DOMAINS);
});

test('buildVimeoCreatePayload builds a tus upload request with privacy settings', () => {
  const payload = buildVimeoCreatePayload({ name: '  Pivot   tables  ', sizeBytes: 1_500_000, domains: ['oltrix.in'] });
  assert.deepEqual(payload, {
    upload: { approach: 'tus', size: 1_500_000 },
    name: 'Pivot tables',
    privacy: { view: 'disable', embed: 'whitelist' },
    embed_domains: ['oltrix.in'],
  });
  assert.equal(buildVimeoCreatePayload({ name: '', sizeBytes: 5, domains: [] }).name, 'Lesson video');
  assert.equal(buildVimeoCreatePayload({ name: 'x'.repeat(400), sizeBytes: 5, domains: [] }).name.length, 120);
  assert.throws(() => buildVimeoCreatePayload({ sizeBytes: 0, domains: [] }));
  assert.throws(() => buildVimeoCreatePayload({ sizeBytes: -1, domains: [] }));
  assert.throws(() => buildVimeoCreatePayload({ sizeBytes: MAX_VIDEO_BYTES + 1, domains: [] }));
  assert.equal(buildVimeoCreatePayload({ sizeBytes: MAX_VIDEO_BYTES, domains: [] }).upload.size, MAX_VIDEO_BYTES);
  assert.equal(VIMEO_UPLOAD_CHUNK_BYTES % (5 * 1024 * 1024), 0);
});

test('pickVimeoThumbnail chooses a mid-sized thumbnail', () => {
  const video = {
    picture: {
      sizes: [
        { width: 100, height: 75, link: 'https://i.vimeocdn.com/a_100x75' },
        { width: 640, height: 360, link: 'https://i.vimeocdn.com/a_640x360' },
        { width: 1280, height: 720, link: 'https://i.vimeocdn.com/a_1280x720' },
      ],
    },
  };
  assert.equal(pickVimeoThumbnail(video), 'https://i.vimeocdn.com/a_640x360');
  assert.equal(pickVimeoThumbnail({ picture: { sizes: [{ width: 100, link: 'https://i.vimeocdn.com/small' }] } }), 'https://i.vimeocdn.com/small');
  assert.equal(pickVimeoThumbnail({}), null);
  assert.equal(pickVimeoThumbnail({ pictures: { sizes: [{ link: '' }] } }), null);
});

test('summarizeVimeoVideo maps Vimeo statuses to the admin vocabulary', () => {
  const ready = summarizeVimeoVideo({
    uri: '/videos/123456789',
    status: 'available',
    duration: 612.4,
    privacy: { view: 'disable', embed: 'whitelist' },
    picture: { sizes: [{ width: 640, link: 'https://i.vimeocdn.com/a_640x360' }] },
  });
  assert.deepEqual(ready, {
    video_uid: '123456789',
    state: 'ready',
    ready: true,
    provider_status: 'available',
    duration_seconds: 612,
    thumbnail_url: 'https://i.vimeocdn.com/a_640x360',
    locked: true,
    privacy_view: 'disable',
    privacy_embed: 'whitelist',
    error: null,
  });

  const processing = summarizeVimeoVideo({ uri: '/videos/1', status: 'transcoding', duration: 0, privacy: {} });
  assert.equal(processing.ready, false);
  assert.equal(processing.state, 'processing');
  assert.equal(processing.locked, false);
  assert.equal(processing.error, null);

  const uploading = summarizeVimeoVideo({ uri: '/videos/1', status: 'uploading' });
  assert.equal(uploading.state, 'uploading');
  assert.equal(uploading.ready, false);

  assert.equal(summarizeVimeoVideo({ uri: '/videos/1', status: 'processing' }).state, 'processing');
  assert.equal(summarizeVimeoVideo({ uri: '/videos/1', status: 'transcode_starting' }).state, 'processing');
  for (const status of ['uploading_error', 'transcoding_error', 'quota_exceeded', 'total_cap_exceeded', 'unavailable', 'failed']) {
    const failed = summarizeVimeoVideo({ uri: '/videos/1', status });
    assert.equal(failed.state, 'error', status);
    assert.equal(failed.ready, false, status);
    assert.ok(failed.error, status);
  }
});

test('buildVimeoEmbedUrl keeps the private hash and applies player params', () => {
  const url = new URL(
    buildVimeoEmbedUrl('123456789', 'https://player.vimeo.com/video/123456789?h=abcdef&badge=0'),
  );
  assert.equal(url.origin + url.pathname, 'https://player.vimeo.com/video/123456789');
  assert.equal(url.searchParams.get('h'), 'abcdef');
  assert.equal(url.searchParams.get('badge'), '0');
  assert.equal(url.searchParams.get('dnt'), '1');
  assert.equal(url.searchParams.get('autopause'), '0');
  assert.equal(url.searchParams.get('title'), '0');
  assert.equal(url.searchParams.get('byline'), '0');
  assert.equal(url.searchParams.get('portrait'), '0');

  const fallback = new URL(buildVimeoEmbedUrl('987654321', null));
  assert.equal(fallback.href.startsWith('https://player.vimeo.com/video/987654321?'), true);
  // Untrusted player URLs from other hosts are ignored.
  const ignored = new URL(buildVimeoEmbedUrl('987654321', 'https://evil.example/video/987654321'));
  assert.equal(ignored.host, 'player.vimeo.com');
  assert.throws(() => buildVimeoEmbedUrl('not-an-id'));
});
