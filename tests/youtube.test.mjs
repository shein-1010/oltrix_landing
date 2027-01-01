// Unit tests for YouTube lesson-video helpers (ID parsing, embed URL, summary).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  YOUTUBE_ID_RE,
  YOUTUBE_PLAYER_PARAMS,
  isValidYouTubeId,
  parseYouTubeId,
  normalizeOrigin,
  buildYouTubeEmbedUrl,
  youtubeThumbnailUrl,
  youtubeWatchUrl,
  summarizeYouTubeVideo,
} from '../supabase/functions/_shared/youtube.ts';

test('parseYouTubeId accepts 11-character ids and common YouTube links', () => {
  assert.equal(parseYouTubeId('dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(parseYouTubeId('  dQw4w9WgXcQ  '), 'dQw4w9WgXcQ');
  assert.equal(parseYouTubeId('_-12345678A'), '_-12345678A');
  assert.equal(parseYouTubeId('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(parseYouTubeId('https://youtube.com/watch?v=dQw4w9WgXcQ&t=42s'), 'dQw4w9WgXcQ');
  assert.equal(parseYouTubeId('https://m.youtube.com/watch?feature=share&v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(parseYouTubeId('https://music.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(parseYouTubeId('https://youtu.be/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(parseYouTubeId('https://youtu.be/dQw4w9WgXcQ?si=abc123'), 'dQw4w9WgXcQ');
  assert.equal(parseYouTubeId('https://www.youtube.com/shorts/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(parseYouTubeId('https://www.youtube.com/live/dQw4w9WgXcQ?feature=share'), 'dQw4w9WgXcQ');
  assert.equal(parseYouTubeId('https://www.youtube.com/embed/dQw4w9WgXcQ?rel=0'), 'dQw4w9WgXcQ');
  assert.equal(parseYouTubeId('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(parseYouTubeId('youtu.be/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(parseYouTubeId('www.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(parseYouTubeId('<https://youtu.be/dQw4w9WgXcQ>'), 'dQw4w9WgXcQ');
  assert.equal(parseYouTubeId('"https://youtu.be/dQw4w9WgXcQ"'), 'dQw4w9WgXcQ');
});

test('parseYouTubeId rejects invalid ids, other hosts and non-strings', () => {
  for (const bad of [
    '',
    '   ',
    'short',
    'tooLongVideoId12',
    'dQw4w9WgXc!',
    'https://youtu.be/short',
    'https://www.youtube.com/watch?v=short',
    'https://www.youtube.com/watch?list=PL123',
    'https://www.youtube.com/channel/UC1234567890',
    'https://www.youtube.com/@somechannel',
    'https://example.com/watch?v=dQw4w9WgXcQ',
    'https://notyoutube.com/watch?v=dQw4w9WgXcQ',
    'javascript:alert(1)',
    '<script>alert(1)</script>',
    null,
    undefined,
    123,
    {},
  ]) {
    assert.equal(parseYouTubeId(bad), null, String(bad));
  }
  assert.equal(isValidYouTubeId('dQw4w9WgXcQ'), true);
  assert.equal(isValidYouTubeId('short'), false);
  assert.equal(YOUTUBE_ID_RE.test('dQw4w9WgXcQ'), true);
});

test('normalizeOrigin keeps clean http(s) origins only', () => {
  assert.equal(normalizeOrigin('https://oltrix.in'), 'https://oltrix.in');
  assert.equal(normalizeOrigin('https://oltrix.in/'), 'https://oltrix.in');
  assert.equal(normalizeOrigin('http://127.0.0.1:5501'), 'http://127.0.0.1:5501');
  assert.equal(normalizeOrigin('https://oltrix.in/path'), null);
  assert.equal(normalizeOrigin('https://oltrix.in/?x=1'), null);
  assert.equal(normalizeOrigin('javascript:alert(1)'), null);
  assert.equal(normalizeOrigin(''), null);
  assert.equal(normalizeOrigin(null), null);
});

test('buildYouTubeEmbedUrl builds a privacy-enhanced embed URL with locked-down player params', () => {
  const url = new URL(buildYouTubeEmbedUrl('dQw4w9WgXcQ', 'https://oltrix.in'));
  assert.equal(url.origin + url.pathname, 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
  for (const [key, value] of Object.entries(YOUTUBE_PLAYER_PARAMS)) {
    assert.equal(url.searchParams.get(key), value, key);
  }
  assert.equal(url.searchParams.get('controls'), '0');
  assert.equal(url.searchParams.get('rel'), '0');
  assert.equal(url.searchParams.get('enablejsapi'), '1');
  assert.equal(url.searchParams.get('fs'), '0');
  assert.equal(url.searchParams.get('origin'), 'https://oltrix.in');

  // An invalid origin is simply omitted rather than trusted.
  const noOrigin = new URL(buildYouTubeEmbedUrl('dQw4w9WgXcQ', 'https://evil.example/path'));
  assert.equal(noOrigin.searchParams.get('origin'), null);

  // A full YouTube link is accepted too and normalised to the ID.
  const fromLink = new URL(buildYouTubeEmbedUrl('https://youtu.be/dQw4w9WgXcQ', 'http://127.0.0.1:5501'));
  assert.equal(fromLink.pathname, '/embed/dQw4w9WgXcQ');
  assert.equal(fromLink.searchParams.get('origin'), 'http://127.0.0.1:5501');

  assert.throws(() => buildYouTubeEmbedUrl('not-an-id'));
});

test('thumbnail, watch URL and attach summary helpers', () => {
  assert.equal(youtubeThumbnailUrl('dQw4w9WgXcQ'), 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');
  assert.equal(youtubeWatchUrl('dQw4w9WgXcQ'), 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.deepEqual(summarizeYouTubeVideo('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), {
    provider: 'youtube',
    video_uid: 'dQw4w9WgXcQ',
    state: 'ready',
    ready: true,
    thumbnail_url: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
    watch_url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  });
  assert.throws(() => summarizeYouTubeVideo('bad'));
  assert.throws(() => youtubeThumbnailUrl('bad'));
  assert.throws(() => youtubeWatchUrl('bad'));
});
