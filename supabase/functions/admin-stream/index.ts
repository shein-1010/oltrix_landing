// POST /functions/v1/admin-stream  (admin only) - YouTube lesson videos
// Action:
//   { action: 'attach-video', url }  (url = YouTube link or 11-character ID)
//       -> { provider: 'youtube', video_uid, state: 'ready', ready: true,
//            thumbnail_url, watch_url }
// Validates the YouTube ID and returns the stored value + preview metadata.
// No video processing happens here: admins upload the lesson to YouTube as
// Unlisted (embedding allowed) and attach its link/ID to the lesson.
import { jsonResponse, preflight, errorResponse, isOriginAllowed } from '../_shared/http.ts';
import { allowedOrigins, serviceClient, getAuthUser, isAdminUser, readJson } from '../_shared/supabase.ts';
import { parseYouTubeId, summarizeYouTubeVideo } from '../_shared/youtube.ts';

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

  const body = await readJson(req);
  const action = typeof body?.action === 'string' ? body.action : '';
  if (action !== 'attach-video') {
    return errorResponse(req, origins, 400, 'invalid_action', 'Unknown action.');
  }

  const raw = typeof body?.url === 'string'
    ? body.url
    : (typeof body?.uid === 'string' ? body.uid : (typeof body?.video === 'string' ? body.video : ''));
  const videoId = parseYouTubeId(raw);
  if (!videoId) {
    return errorResponse(req, origins, 400, 'invalid_url', 'Enter a valid YouTube video link or 11-character video ID.');
  }

  return jsonResponse(req, origins, summarizeYouTubeVideo(videoId));
});
