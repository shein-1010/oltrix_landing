// POST /functions/v1/admin-stream  (admin only) - Vimeo video management
// Actions:
//   { action: 'create-upload', file_name, size_bytes, title? }
//       -> { upload_url, video_uid, chunk_size, privacy_locked }
//          (creates a Vimeo video record locked to embed-only + domain whitelist
//           and returns a one-time tus upload link for the browser)
//   { action: 'video-status', uid }      -> status + enforces the privacy lock
//   { action: 'attach-video', uid }      -> status + re-applies the privacy lock
//   { action: 'delete-video', uid }
import { jsonResponse, preflight, errorResponse, isOriginAllowed } from '../_shared/http.ts';
import { allowedOrigins, serviceClient, getAuthUser, isAdminUser, readJson, env } from '../_shared/supabase.ts';
import {
  VIMEO_API_BASE,
  VIMEO_UPLOAD_CHUNK_BYTES,
  MAX_VIDEO_BYTES,
  buildVimeoCreatePayload,
  isVimeoLocked,
  parseEmbedDomains,
  parseVimeoVideoId,
  summarizeVimeoVideo,
  vimeoLockPayload,
} from '../_shared/vimeo.ts';

const VIDEO_FIELDS = 'uri,name,status,duration,picture,pictures,privacy,player_embed_url,link';

function vimeoConfig() {
  const token = env('VIMEO_ACCESS_TOKEN');
  const domains = parseEmbedDomains(env('VIMEO_EMBED_DOMAINS'));
  return { token, domains, ok: !!token };
}

async function vimeoFetch(token: string, path: string, init: RequestInit = {}) {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.vimeo.*+json;version=3.4',
    ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    ...(init.headers as Record<string, string> | undefined),
  };
  const res = await fetch(`${VIMEO_API_BASE}${path}`, { ...init, headers });
  const json = res.status === 204 ? null : await res.json().catch(() => null);
  return { res, json };
}

function vimeoErrorDetail(json: any): string {
  if (!json) return '';
  const parts: string[] = [];
  if (typeof json.error === 'string') parts.push(json.error);
  if (typeof json.developer_message === 'string') parts.push(json.developer_message);
  if (typeof json.message === 'string') parts.push(json.message);
  if (Array.isArray(json.validation_errors)) {
    for (const v of json.validation_errors) {
      if (v && v.message) parts.push(String(v.message));
    }
  }
  return parts.join(' - ').replace(/\s+/g, ' ').trim().slice(0, 220);
}

function privacyHint(detail: string): string {
  return (
    'Could not lock the video to domain-restricted playback' +
    (detail ? ': ' + detail : '.') +
    ' Check that your Vimeo plan supports domain-level privacy (embed whitelist) and that VIMEO_EMBED_DOMAINS is valid.'
  );
}

Deno.serve(async (req: Request) => {
  const origins = allowedOrigins();
  if (req.method === 'OPTIONS') return preflight(req, origins);
  if (req.method !== 'POST') return errorResponse(req, origins, 405, 'method_not_allowed', 'Method not allowed');
  if (!isOriginAllowed(req.headers.get('origin'), origins)) {
    return errorResponse(req, origins, 403, 'origin_not_allowed', 'Origin not allowed');
  }

  let svc;
  try {
    svc = serviceClient();
  } catch (e) {
    console.error('service client error', String(e));
    return errorResponse(req, origins, 500, 'server_not_configured', 'Server is not configured.');
  }

  const user = await getAuthUser(req, svc);
  if (!user) return errorResponse(req, origins, 401, 'not_authenticated', 'Please sign in.');
  if (!(await isAdminUser(svc, user.id))) {
    return errorResponse(req, origins, 403, 'not_admin', 'Administrator access required.');
  }

  const vimeo = vimeoConfig();
  if (!vimeo.ok) {
    return errorResponse(req, origins, 500, 'stream_not_configured', 'Vimeo is not configured on the server.');
  }
  const { token, domains } = vimeo;

  const body = await readJson(req);
  const action = typeof body?.action === 'string' ? body.action : '';

  // ---- create-upload -------------------------------------------------------
  if (action === 'create-upload') {
    const size = Number(body?.size_bytes);
    if (!Number.isFinite(size) || size <= 0) {
      return errorResponse(req, origins, 400, 'invalid_size', 'Invalid video size.');
    }
    if (size > MAX_VIDEO_BYTES) {
      return errorResponse(req, origins, 400, 'invalid_size', 'Videos must be 2 GB or smaller. Split longer recordings into separate lessons.');
    }
    const rawName =
      typeof body?.title === 'string' && body.title.trim()
        ? body.title
        : typeof body?.file_name === 'string' && body.file_name.trim()
          ? body.file_name.replace(/\.[^.]+$/, '')
          : 'Lesson video';
    let payload;
    try {
      payload = buildVimeoCreatePayload({ name: rawName, sizeBytes: size, domains });
    } catch {
      return errorResponse(req, origins, 400, 'invalid_size', 'Invalid video size.');
    }

    try {
      const { res, json } = await vimeoFetch(token, '/me/videos', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const uploadUrl = typeof json?.upload?.upload_link === 'string' ? json.upload.upload_link : '';
      const videoId = parseVimeoVideoId(json?.uri);
      if (!res.ok || !uploadUrl || !videoId) {
        console.error('vimeo create-upload failed', res.status, JSON.stringify(json ?? {}).slice(0, 500));
        const detail = vimeoErrorDetail(json);
        if (res.status === 401) {
          return errorResponse(req, origins, 502, 'vimeo_auth_failed', 'Vimeo rejected the access token. Check VIMEO_ACCESS_TOKEN.');
        }
        const low = detail.toLowerCase();
        if (res.status === 403 || /whitelist|embed[_ ]?domain|domain[- ]level|privacy\.embed/i.test(low)) {
          return errorResponse(req, origins, 502, 'privacy_failed', privacyHint(detail));
        }
        return errorResponse(req, origins, 502, 'upload_create_failed', 'Could not start the video upload' + (detail ? ': ' + detail : '.'));
      }
      return jsonResponse(req, origins, {
        upload_url: uploadUrl,
        video_uid: videoId,
        chunk_size: VIMEO_UPLOAD_CHUNK_BYTES,
        privacy_locked: true,
      });
    } catch (e) {
      console.error('vimeo create-upload error', String(e));
      return errorResponse(req, origins, 502, 'upload_create_failed', 'Could not reach Vimeo.');
    }
  }

  // ---- video-id actions ----------------------------------------------------
  const uid = parseVimeoVideoId(body?.uid);
  if (!uid) return errorResponse(req, origins, 400, 'invalid_uid', 'Enter a valid Vimeo video ID or link.');

  if (action === 'video-status' || action === 'attach-video') {
    try {
      const { res, json } = await vimeoFetch(token, `/videos/${uid}?fields=${VIDEO_FIELDS}`, { method: 'GET' });
      if (res.status === 404 || (res.ok && !json?.uri)) {
        return errorResponse(req, origins, 404, 'video_not_found', 'Video not found in Vimeo.');
      }
      if (!res.ok) {
        console.error('vimeo video lookup failed', res.status, JSON.stringify(json ?? {}).slice(0, 400));
        if (res.status === 401) {
          return errorResponse(req, origins, 502, 'vimeo_auth_failed', 'Vimeo rejected the access token. Check VIMEO_ACCESS_TOKEN.');
        }
        return errorResponse(req, origins, 502, 'stream_error', 'Vimeo returned an error.');
      }

      let video = json;
      // Every playable lesson video must be embed-only and locked to our domains,
      // so the video cannot be played on vimeo.com or embedded on any other site.
      const mustLock = action === 'attach-video' || !isVimeoLocked(video);
      if (mustLock) {
        const lock = await vimeoFetch(token, `/videos/${uid}`, {
          method: 'PATCH',
          body: JSON.stringify(vimeoLockPayload(domains)),
        });
        if (!lock.res.ok) {
          console.error('vimeo lock failed', uid, lock.res.status, JSON.stringify(lock.json ?? {}).slice(0, 400));
          const detail = vimeoErrorDetail(lock.json);
          if (lock.res.status === 401) {
            return errorResponse(req, origins, 502, 'vimeo_auth_failed', 'Vimeo rejected the access token. Check VIMEO_ACCESS_TOKEN.');
          }
          return errorResponse(req, origins, 502, 'lock_failed', privacyHint(detail));
        }
        if (lock.json && typeof lock.json === 'object' && lock.json.uri && lock.json.privacy) {
          video = lock.json;
        } else {
          const after = await vimeoFetch(token, `/videos/${uid}?fields=${VIDEO_FIELDS}`, { method: 'GET' });
          if (after.res.ok && after.json && after.json.uri) video = after.json;
          else video = { ...video, privacy: { ...(video.privacy || {}), view: 'disable', embed: 'whitelist' } };
        }
      }
      return jsonResponse(req, origins, summarizeVimeoVideo(video));
    } catch (e) {
      console.error('vimeo video action error', String(e));
      return errorResponse(req, origins, 502, 'stream_error', 'Could not reach Vimeo.');
    }
  }

  if (action === 'delete-video') {
    try {
      const { res, json } = await vimeoFetch(token, `/videos/${uid}`, { method: 'DELETE' });
      if (!res.ok && res.status !== 404) {
        console.error('vimeo delete failed', res.status, JSON.stringify(json ?? {}).slice(0, 400));
        return errorResponse(req, origins, 502, 'delete_failed', 'Could not delete the video from Vimeo.');
      }
      return jsonResponse(req, origins, { deleted: true, uid });
    } catch (e) {
      console.error('vimeo delete error', String(e));
      return errorResponse(req, origins, 502, 'stream_error', 'Could not reach Vimeo.');
    }
  }

  return errorResponse(req, origins, 400, 'invalid_action', 'Unknown action.');
});
