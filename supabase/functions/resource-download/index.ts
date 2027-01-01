// POST /functions/v1/resource-download  { resource_id }
// Verifies enrolment (or admin), then returns a short-lived signed download URL.
// Direct object URLs are never exposed.
import { jsonResponse, preflight, errorResponse, isOriginAllowed } from '../_shared/http.ts';
import { allowedOrigins, serviceClient, getAuthUser, isAdminUser, readJson, env } from '../_shared/supabase.ts';
import { presignR2GetUrl } from '../_shared/r2.ts';
import { isChapterUnlockedForUser } from '../_shared/gating.ts';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SIGNED_URL_TTL_SECONDS = 90;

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
  const resourceId = typeof body?.resource_id === 'string' ? body.resource_id.trim() : '';
  if (!UUID_RE.test(resourceId)) return errorResponse(req, origins, 400, 'invalid_resource', 'Invalid resource.');

  const { data: resource, error: resErr } = await svc
    .from('lesson_resources')
    .select('id, course_id, chapter_id, lesson_id, file_name, file_path, storage_provider, file_ext')
    .eq('id', resourceId)
    .maybeSingle();
  if (resErr) {
    console.error('resource lookup failed', resErr.message);
    return errorResponse(req, origins, 500, 'lookup_failed', 'Could not load the resource.');
  }
  if (!resource) return errorResponse(req, origins, 404, 'resource_not_found', 'Resource not found.');

  const isAdmin = await isAdminUser(svc, user.id);
  if (!isAdmin) {
    // 1. Must be enrolled in the resource's course.
    const { data: enrolment, error: enrolErr } = await svc
      .from('course_enrolments')
      .select('id')
      .eq('user_id', user.id)
      .eq('course_id', resource.course_id)
      .maybeSingle();
    if (enrolErr) {
      console.error('enrolment lookup failed', enrolErr.message);
      return errorResponse(req, origins, 500, 'lookup_failed', 'Could not verify access.');
    }
    if (!enrolment) {
      return errorResponse(req, origins, 403, 'not_enrolled', 'You are not enrolled in this course.');
    }

    // 2. The target lesson or chapter must be published, and its chapter
    //    must be unlocked (earlier chapters completed).
    let targetChapterId = '';
    let targetIsIntro = false;
    if (resource.lesson_id) {
      const { data: lesson } = await svc
        .from('lessons')
        .select('is_published, chapter_id, chapters(id, is_published, is_intro)')
        .eq('id', resource.lesson_id)
        .maybeSingle();
      const chapter: any = Array.isArray(lesson?.chapters) ? lesson?.chapters[0] : lesson?.chapters;
      if (!lesson?.is_published || !chapter?.is_published) {
        return errorResponse(req, origins, 404, 'resource_not_found', 'Resource not found.');
      }
      targetChapterId = chapter?.id || lesson.chapter_id || '';
      targetIsIntro = !!chapter?.is_intro;
    } else if (resource.chapter_id) {
      const { data: chapter } = await svc
        .from('chapters')
        .select('is_published, is_intro')
        .eq('id', resource.chapter_id)
        .maybeSingle();
      if (!chapter?.is_published) {
        return errorResponse(req, origins, 404, 'resource_not_found', 'Resource not found.');
      }
      targetChapterId = resource.chapter_id;
      targetIsIntro = !!chapter.is_intro;
    }

    if (targetChapterId && !targetIsIntro) {
      const gate = await isChapterUnlockedForUser(svc, {
        userId: user.id,
        courseId: resource.course_id,
        chapterId: targetChapterId,
        isIntro: false,
      });
      if (gate.error) {
        console.error('unlock check failed', gate.error);
        return errorResponse(req, origins, 500, 'lookup_failed', 'Could not verify chapter access.');
      }
      if (!gate.unlocked) {
        return errorResponse(req, origins, 403, 'chapter_locked', 'Complete the previous chapter to unlock this material.');
      }
    }
  }

  // 3. Issue a short-lived signed URL.
  if (resource.storage_provider === 'r2') {
    const accountId = env('CLOUDFLARE_ACCOUNT_ID');
    const accessKeyId = env('CLOUDFLARE_R2_ACCESS_KEY_ID');
    const secretAccessKey = env('CLOUDFLARE_R2_SECRET_ACCESS_KEY');
    const bucket = env('CLOUDFLARE_R2_BUCKET');
    if (!accountId || !accessKeyId || !secretAccessKey || !bucket) {
      return errorResponse(req, origins, 500, 'storage_not_configured', 'File storage is not configured.');
    }
    try {
      const url = await presignR2GetUrl({
        accountId,
        accessKeyId,
        secretAccessKey,
        bucket,
        key: resource.file_path,
        expiresInSeconds: SIGNED_URL_TTL_SECONDS,
        downloadFileName: resource.file_name,
      });
      return jsonResponse(req, origins, {
        url,
        file_name: resource.file_name,
        file_ext: resource.file_ext,
        expires_in: SIGNED_URL_TTL_SECONDS,
      });
    } catch (e) {
      console.error('r2 presign failed', String(e));
      return errorResponse(req, origins, 500, 'download_failed', 'Could not prepare the download.');
    }
  }

  const bucket = env('SUPABASE_MATERIALS_BUCKET') || 'course-materials';
  const { data: signed, error: signErr } = await svc.storage
    .from(bucket)
    .createSignedUrl(resource.file_path, SIGNED_URL_TTL_SECONDS, { download: resource.file_name });
  if (signErr || !signed?.signedUrl) {
    console.error('storage signed url failed', signErr?.message ?? 'no url');
    return errorResponse(req, origins, 500, 'download_failed', 'Could not prepare the download.');
  }

  return jsonResponse(req, origins, {
    url: signed.signedUrl,
    file_name: resource.file_name,
    file_ext: resource.file_ext,
    expires_in: SIGNED_URL_TTL_SECONDS,
  });
});
