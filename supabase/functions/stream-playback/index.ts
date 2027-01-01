// POST /functions/v1/stream-playback  { lesson_id }
// Verifies the student's enrolment, then returns a Vimeo player embed URL for
// the lesson video. Videos live on Vimeo as "Embed only" (hidden on vimeo.com)
// and are restricted to the Oltrix domains (domain-level privacy), so the
// hosted video cannot be played on Vimeo or embedded on any other site. The
// video id is only ever handed to signed-in, enrolled students.
import { jsonResponse, preflight, errorResponse, isOriginAllowed } from '../_shared/http.ts';
import { allowedOrigins, serviceClient, getAuthUser, readJson, env } from '../_shared/supabase.ts';
import { VIMEO_API_BASE, buildVimeoEmbedUrl, parseVimeoVideoId } from '../_shared/vimeo.ts';
import { isChapterUnlockedForUser } from '../_shared/gating.ts';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
  if (!user) return errorResponse(req, origins, 401, 'not_authenticated', 'Please sign in to continue.');

  const body = await readJson(req);
  const lessonId = typeof body?.lesson_id === 'string' ? body.lesson_id.trim() : '';
  if (!UUID_RE.test(lessonId)) return errorResponse(req, origins, 400, 'invalid_lesson', 'Invalid lesson.');

  // 1. Lesson must exist and be published (chapter + lesson), unless admin.
  const { data: lesson, error: lessonErr } = await svc
    .from('lessons')
    .select('id, course_id, video_uid, duration_seconds, is_published, chapters(id, is_published, position, is_intro)')
    .eq('id', lessonId)
    .maybeSingle();
  if (lessonErr) {
    console.error('lesson lookup failed', lessonErr.message);
    return errorResponse(req, origins, 500, 'lookup_failed', 'Could not load the lesson.');
  }
  if (!lesson) return errorResponse(req, origins, 404, 'lesson_not_found', 'Lesson not found.');

  const { data: adminRow } = await svc
    .from('admin_roles')
    .select('user_id')
    .eq('user_id', user.id)
    .maybeSingle();
  const isAdmin = !!adminRow;
  const chapter: any = Array.isArray(lesson.chapters) ? lesson.chapters[0] : lesson.chapters;
  if (!isAdmin && (!lesson.is_published || !chapter?.is_published)) {
    return errorResponse(req, origins, 404, 'lesson_not_found', 'Lesson not found.');
  }

  // 2. Enrolment check - the core access control for video.
  if (!isAdmin) {
    const { data: enrolment, error: enrolErr } = await svc
      .from('course_enrolments')
      .select('id')
      .eq('user_id', user.id)
      .eq('course_id', lesson.course_id)
      .maybeSingle();
    if (enrolErr) {
      console.error('enrolment lookup failed', enrolErr.message);
      return errorResponse(req, origins, 500, 'lookup_failed', 'Could not verify access.');
    }
    if (!enrolment) {
      return errorResponse(req, origins, 403, 'not_enrolled', 'You are not enrolled in this course.');
    }

    // 2b. Sequential chapter unlocking: earlier chapters must be completed.
    if (chapter?.id && !chapter.is_intro) {
      const gate = await isChapterUnlockedForUser(svc, {
        userId: user.id,
        courseId: lesson.course_id,
        chapterId: chapter.id,
        isIntro: false,
      });
      if (gate.error) {
        console.error('unlock check failed', gate.error);
        return errorResponse(req, origins, 500, 'lookup_failed', 'Could not verify chapter access.');
      }
      if (!gate.unlocked) {
        return errorResponse(req, origins, 403, 'chapter_locked', 'Complete the previous chapter to unlock this lesson.');
      }
    }
  }

  if (!lesson.video_uid) {
    return errorResponse(req, origins, 404, 'no_video', 'This lesson does not have a video yet.');
  }
  const videoId = parseVimeoVideoId(lesson.video_uid);
  if (!videoId) {
    return errorResponse(req, origins, 404, 'no_video', 'This lesson does not have a video yet.');
  }

  const token = env('VIMEO_ACCESS_TOKEN');
  if (!token) {
    return errorResponse(req, origins, 500, 'stream_not_configured', 'Video streaming is not configured yet.');
  }

  // 3. Ask Vimeo for the player embed URL (keeps the `h=` hash when present)
  //    and make sure the video has finished processing.
  let vimeoRes: Response;
  let video: any = null;
  try {
    vimeoRes = await fetch(
      `${VIMEO_API_BASE}/videos/${videoId}?fields=uri,status,duration,privacy,player_embed_url,link`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.vimeo.*+json;version=3.4',
        },
      },
    );
    video = await vimeoRes.json().catch(() => null);
  } catch (e) {
    console.error('vimeo video lookup error', String(e));
    return errorResponse(req, origins, 502, 'lookup_failed', 'Could not prepare the video. Please try again.');
  }

  if (vimeoRes.status === 404) {
    return errorResponse(req, origins, 404, 'video_not_found', 'This lesson video is not available yet.');
  }
  if (!vimeoRes.ok || !video?.uri) {
    console.error('vimeo video lookup failed', vimeoRes.status, JSON.stringify(video ?? {}).slice(0, 400));
    return errorResponse(req, origins, 502, 'lookup_failed', 'Could not prepare the video. Please try again.');
  }
  if (String(video.status || '').toLowerCase() !== 'available') {
    return errorResponse(req, origins, 409, 'video_processing', 'This video is still being processed. Please try again in a few minutes.');
  }

  let embedUrl = '';
  try {
    embedUrl = buildVimeoEmbedUrl(videoId, typeof video.player_embed_url === 'string' ? video.player_embed_url : null);
  } catch (e) {
    console.error('vimeo embed url error', String(e));
    return errorResponse(req, origins, 500, 'embed_failed', 'Could not prepare the video. Please try again.');
  }

  const duration =
    Number(lesson.duration_seconds) > 0
      ? Math.round(Number(lesson.duration_seconds))
      : Math.max(0, Math.round(Number(video.duration) || 0));

  return jsonResponse(req, origins, {
    provider: 'vimeo',
    video_id: videoId,
    embed_url: embedUrl,
    duration_seconds: duration,
  });
});
