// YouTube lesson-video helpers shared by the Edge Functions and the admin UI.
// Pure functions - no Deno or Node APIs - so they run in Deno and in `node --test`.
//
// Lesson videos live on YouTube as Unlisted (or Public) videos with embedding
// allowed. Only the 11-character video ID is stored in lessons.video_uid, and
// stream-playback hands it only to signed-in, enrolled students whose chapter
// is unlocked.

export const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;
export const YOUTUBE_EMBED_HOST = 'https://www.youtube-nocookie.com';
export const YOUTUBE_WATCH_BASE = 'https://www.youtube.com/watch?v=';
export const YOUTUBE_THUMB_BASE = 'https://i.ytimg.com/vi/';

/** Player parameters shared by the embed URL builder and the LMS player. */
export const YOUTUBE_PLAYER_PARAMS: Readonly<Record<string, string>> = {
  autoplay: '0',
  controls: '0',
  rel: '0',
  modestbranding: '1',
  playsinline: '1',
  enablejsapi: '1',
  disablekb: '1',
  fs: '0',
  iv_load_policy: '3',
  cc_load_policy: '0',
};

export function isValidYouTubeId(value: unknown): value is string {
  return typeof value === 'string' && YOUTUBE_ID_RE.test(value);
}

function normalizeHost(hostname: string): string {
  return hostname
    .toLowerCase()
    .replace(/^www\./, '')
    .replace(/^m\./, '')
    .replace(/^music\./, '')
    .replace(/^gaming\./, '');
}

/**
 * Accept an 11-character YouTube video ID or any common YouTube URL:
 *   https://www.youtube.com/watch?v=<id>
 *   https://youtu.be/<id>
 *   https://www.youtube.com/shorts/<id>
 *   https://www.youtube.com/live/<id>
 *   https://www.youtube.com/embed/<id>
 *   https://www.youtube-nocookie.com/embed/<id>
 * Returns the ID or null.
 */
export function parseYouTubeId(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  let raw = input.trim();
  if (!raw) return null;
  if (YOUTUBE_ID_RE.test(raw)) return raw;

  raw = raw.replace(/^[<"'\s]+|[>"'\s]+$/g, '');
  if (!raw) return null;

  // Tolerate links pasted without a scheme (youtu.be/<id>, youtube.com/watch?v=...).
  if (/^(?:www\.|m\.|music\.|gaming\.)?youtu(?:be\.com|\.be)\//i.test(raw)) {
    raw = 'https://' + raw;
  }

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;

  const host = normalizeHost(url.hostname);
  if (host === 'youtu.be') {
    const id = url.pathname.split('/').filter(Boolean)[0] || '';
    return isValidYouTubeId(id) ? id : null;
  }
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const v = url.searchParams.get('v');
    if (v && isValidYouTubeId(v)) return v;
    const parts = url.pathname.split('/').filter(Boolean);
    if (
      parts.length >= 2 &&
      ['shorts', 'embed', 'live', 'v'].includes(parts[0].toLowerCase()) &&
      isValidYouTubeId(parts[1])
    ) {
      return parts[1];
    }
  }
  return null;
}

/** Return a clean http(s) origin (scheme + host + optional port) or null. */
export function normalizeOrigin(origin?: string | null): string | null {
  const raw = typeof origin === 'string' ? origin.trim() : '';
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.pathname !== '/' || url.search || url.hash) return null;
  return url.origin;
}

/**
 * Privacy-enhanced YouTube embed URL (youtube-nocookie.com). The LMS draws its
 * own overlay controls on top of the iframe, so YouTube controls are off.
 */
export function buildYouTubeEmbedUrl(videoId: string, origin?: string | null): string {
  const id = parseYouTubeId(videoId);
  if (!id) throw new Error('Invalid YouTube video id');
  const url = new URL(`/embed/${id}`, YOUTUBE_EMBED_HOST);
  for (const [key, value] of Object.entries(YOUTUBE_PLAYER_PARAMS)) {
    url.searchParams.set(key, value);
  }
  const cleanOrigin = normalizeOrigin(origin);
  if (cleanOrigin) url.searchParams.set('origin', cleanOrigin);
  return url.toString();
}

export function youtubeThumbnailUrl(videoId: string): string {
  const id = parseYouTubeId(videoId);
  if (!id) throw new Error('Invalid YouTube video id');
  return `${YOUTUBE_THUMB_BASE}${id}/hqdefault.jpg`;
}

export function youtubeWatchUrl(videoId: string): string {
  const id = parseYouTubeId(videoId);
  if (!id) throw new Error('Invalid YouTube video id');
  return `${YOUTUBE_WATCH_BASE}${id}`;
}

/** Compact, UI-friendly summary returned after attaching a YouTube video. */
export function summarizeYouTubeVideo(videoId: string) {
  const id = parseYouTubeId(videoId);
  if (!id) throw new Error('Invalid YouTube video id');
  return {
    provider: 'youtube',
    video_uid: id,
    state: 'ready',
    ready: true,
    thumbnail_url: youtubeThumbnailUrl(id),
    watch_url: youtubeWatchUrl(id),
  };
}
