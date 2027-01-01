// POST /functions/v1/stream-playback  { lesson_id }
// Verifies the student's enrolment (or admin role) and sequential chapter
// unlocking, then returns the YouTube video ID + embed URL for the lesson.
// Lesson videos live on YouTube as Unlisted (or Public) with embedding allowed;
// the ID is only ever handed to signed-in, enrolled students. Playback happens
// inside the LMS's own overlay player (learn.js), not on youtube.com.
import { jsonResponse, preflight, errorResponse, isOriginAllowed } from '../_shared/http.ts';
import { allowedOrigins, serviceClient, getAuthUser, readJson } from '../_shared/supabase.ts';
import { buildYouTubeEmbedUrl, parseYouTubeId } from '../_shared/youtube.ts';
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
  const videoId = parseYouTubeId(lesson.video_uid);
  if (!videoId) {
    return errorResponse(req, origins, 404, 'no_video', 'This lesson does not have a video yet.');
  }

  const requestedOrigin = req.headers.get('origin') || '';
  const embedUrl = buildYouTubeEmbedUrl(videoId, requestedOrigin || null);
  const duration = Number(lesson.duration_seconds) > 0 ? Math.round(Number(lesson.duration_seconds)) : 0;

  return jsonResponse(req, origins, {
    provider: 'youtube',
    video_id: videoId,
    embed_url: embedUrl,
    duration_seconds: duration,
  });
});
