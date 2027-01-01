// Vimeo video helpers shared by the Edge Functions.
// Pure functions - no Deno or Node APIs - so they run in Deno and in `node --test`.

export const VIMEO_API_BASE = 'https://api.vimeo.com';
export const VIMEO_UPLOAD_CHUNK_BYTES = 20 * 1024 * 1024; // 20 MiB (multiple of 5 MiB, Vimeo's tus minimum unit)
export const MAX_VIDEO_BYTES = 2 * 1024 * 1024 * 1024; // 2 GiB safety cap; real limits depend on the Vimeo plan
export const DEFAULT_EMBED_DOMAINS = ['oltrix.in', 'www.oltrix.in'];

const NUMERIC_ID_RE = /^\d{1,15}$/;
const API_URI_RE = /^\/videos\/(\d{1,15})$/;
const VIDEO_URL_RE = /^https?:\/\/(?:www\.|player\.)?vimeo\.com\/(?:(?:manage\/)?videos?\/)?(\d{1,15})(?:[/?#].*)?$/i;

/** Accept a numeric Vimeo video ID, an API URI (`/videos/123`) or a Vimeo URL. */
export function parseVimeoVideoId(input: unknown): string | null {
  if (typeof input === 'number' && Number.isInteger(input) && input > 0) return String(input);
  const raw = typeof input === 'string' ? input.trim() : '';
  if (!raw) return null;
  if (NUMERIC_ID_RE.test(raw)) return raw;
  const uri = raw.match(API_URI_RE);
  if (uri) return uri[1];
  const url = raw.match(VIDEO_URL_RE);
  return url ? url[1] : null;
}

/**
 * Normalise the comma/space-separated list of domains a lesson video may be
 * embedded on. Falls back to the Oltrix domains when nothing valid is given.
 */
export function parseEmbedDomains(value?: string | null): string[] {
  const list = (value || '')
    .split(/[\s,]+/)
    .map((part) =>
      part
        .trim()
        .toLowerCase()
        .replace(/^https?:\/\//, '')
        .replace(/\/.*$/, '')
        .replace(/:\d+$/, '')
        .replace(/^\*\./, ''),
    )
    .filter((d) => d && /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(d));
  const source = list.length ? list : DEFAULT_EMBED_DOMAINS;
  return Array.from(new Set(source));
}

/**
 * Vimeo privacy settings for a lesson video:
 *  - view: 'disable'   -> "Embed only": hidden on Vimeo and not playable there.
 *  - embed: 'whitelist' + embed_domains -> only embeddable on our domains.
 */
export function vimeoLockPayload(domains: string[]) {
  const safe = Array.from(new Set((domains || []).map((d) => String(d).trim().toLowerCase()).filter(Boolean)));
  return {
    privacy: { view: 'disable', embed: 'whitelist' },
    embed_domains: safe.length ? safe : [...DEFAULT_EMBED_DOMAINS],
  };
}

export function isVimeoLocked(video: any): boolean {
  return video?.privacy?.view === 'disable' && video?.privacy?.embed === 'whitelist';
}

/** Body for POST /me/videos with the tus upload approach. */
export function buildVimeoCreatePayload(params: { name?: string | null; sizeBytes: number; domains: string[] }) {
  const size = Math.trunc(Number(params.sizeBytes));
  if (!Number.isFinite(size) || size <= 0) throw new Error('Invalid video size');
  if (size > MAX_VIDEO_BYTES) throw new Error('Video is too large');
  const name = String(params.name || 'Lesson video').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Lesson video';
  return {
    upload: { approach: 'tus', size },
    name,
    ...vimeoLockPayload(params.domains),
  };
}

const VIMEO_ERROR_MESSAGES: Record<string, string> = {
  uploading_error: 'Vimeo could not receive the uploaded file. Try uploading it again.',
  transcoding_error: 'Vimeo could not process this video. Try uploading it again, ideally as an MP4 (H.264 + AAC).',
  quota_exceeded: 'The Vimeo account upload or storage quota is full.',
  total_cap_exceeded: 'The Vimeo account storage limit is full.',
  unavailable: 'Vimeo marked this video as unavailable. Check the video in your Vimeo account.',
  failed: 'Vimeo could not process this video.',
};

export function pickVimeoThumbnail(video: any): string | null {
  const sizes = video?.picture?.sizes || video?.pictures?.sizes;
  if (!Array.isArray(sizes) || !sizes.length) return null;
  const withLink = sizes.filter((s: any) => s && typeof s.link === 'string' && s.link);
  if (!withLink.length) return null;
  const sorted = withLink.slice().sort((a: any, b: any) => (Number(a.width) || 0) - (Number(b.width) || 0));
  const ideal = sorted.find((s: any) => (Number(s.width) || 0) >= 640) || sorted[sorted.length - 1];
  return typeof ideal.link === 'string' ? ideal.link : null;
}

/** Compact, UI-friendly summary of a Vimeo video object (GET /videos/{id}). */
export function summarizeVimeoVideo(video: any) {
  const providerStatus = String(video?.status || '').toLowerCase() || null;
  const ready = providerStatus === 'available';
  const failed = !!providerStatus && Object.prototype.hasOwnProperty.call(VIMEO_ERROR_MESSAGES, providerStatus);
  const state = ready ? 'ready' : failed ? 'error' : providerStatus === 'uploading' ? 'uploading' : 'processing';
  const duration = Number(video?.duration);
  return {
    video_uid: parseVimeoVideoId(video?.uri) || (typeof video?.uri === 'string' ? video.uri.replace(/^\/videos\//, '') : null),
    state,
    ready,
    provider_status: providerStatus,
    duration_seconds: Number.isFinite(duration) && duration > 0 ? Math.round(duration) : 0,
    thumbnail_url: pickVimeoThumbnail(video),
    locked: isVimeoLocked(video),
    privacy_view: video?.privacy?.view ?? null,
    privacy_embed: video?.privacy?.embed ?? null,
    error: failed ? VIMEO_ERROR_MESSAGES[providerStatus!] : null,
  };
}

/** Player iframe URL for a lesson video (keeps Vimeo's `h=` hash when present). */
export function buildVimeoEmbedUrl(videoId: string, playerEmbedUrl?: string | null): string {
  const id = parseVimeoVideoId(videoId);
  if (!id) throw new Error('Invalid Vimeo video id');
  const base =
    typeof playerEmbedUrl === 'string' && /^https:\/\/player\.vimeo\.com\/video\/\d+/i.test(playerEmbedUrl)
      ? playerEmbedUrl
      : `https://player.vimeo.com/video/${id}`;
  const url = new URL(base);
  url.searchParams.set('dnt', '1');
  url.searchParams.set('autopause', '0');
  url.searchParams.set('title', '0');
  url.searchParams.set('byline', '0');
  url.searchParams.set('portrait', '0');
  return url.toString();
}
