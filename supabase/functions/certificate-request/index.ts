// POST /functions/v1/certificate-request
//   { course: "<slug>", full_name, email, mobile }
// Verifies the student's enrolment and that every chapter is completed, stores
// the application (one per student + course) and notifies admin@oltrix.in by
// email through Resend when RESEND_API_KEY is configured. Applications are
// always visible in /admin/certificates/ so nothing is lost if email is not
// configured yet.
import { jsonResponse, preflight, errorResponse, isOriginAllowed } from '../_shared/http.ts';
import { allowedOrigins, serviceClient, getAuthUser, readJson, env } from '../_shared/supabase.ts';
import { allChaptersCompleted } from '../_shared/gating.ts';
import { normalizeCertificateInput, buildCertificateEmail } from '../_shared/certificates.ts';

const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

function applicationOut(row: any) {
  return {
    id: row.id,
    full_name: row.full_name,
    email: row.email,
    mobile: row.mobile,
    status: row.status,
    email_sent: !!row.email_sent,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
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
  if (!user) return errorResponse(req, origins, 401, 'not_authenticated', 'Please sign in to continue.');

  const body = await readJson(req);
  const slug = typeof body?.course === 'string' ? body.course.trim().toLowerCase() : '';
  if (!slug || !SLUG_RE.test(slug)) return errorResponse(req, origins, 400, 'invalid_course', 'Invalid course.');

  const { data: course, error: courseErr } = await svc
    .from('courses')
    .select('id, slug, title')
    .eq('slug', slug)
    .maybeSingle();
  if (courseErr) {
    console.error('course lookup failed', courseErr.message);
    return errorResponse(req, origins, 500, 'lookup_failed', 'Could not load the course.');
  }
  if (!course) return errorResponse(req, origins, 404, 'course_not_found', 'Course not found.');

  // 1. Enrolment is required.
  const { data: enrolment, error: enrolErr } = await svc
    .from('course_enrolments')
    .select('id')
    .eq('user_id', user.id)
    .eq('course_id', course.id)
    .maybeSingle();
  if (enrolErr) {
    console.error('enrolment lookup failed', enrolErr.message);
    return errorResponse(req, origins, 500, 'lookup_failed', 'Could not verify access.');
  }
  if (!enrolment) return errorResponse(req, origins, 403, 'not_enrolled', 'You are not enrolled in this course.');

  // 2. Every published non-intro chapter must be completed.
  const [chsRes, lessonsRes, progRes] = await Promise.all([
    svc.from('chapters').select('id, is_intro').eq('course_id', course.id).eq('is_published', true),
    svc.from('lessons').select('id, chapter_id').eq('course_id', course.id).eq('is_published', true),
    svc.from('lesson_progress').select('lesson_id').eq('user_id', user.id).eq('course_id', course.id).eq('completed', true),
  ]);
  if (chsRes.error || lessonsRes.error || progRes.error) {
    console.error('completion lookup failed', chsRes.error?.message, lessonsRes.error?.message, progRes.error?.message);
    return errorResponse(req, origins, 500, 'lookup_failed', 'Could not verify course completion.');
  }
  const realChapters = (chsRes.data || []).filter((c: any) => !c.is_intro);
  const realChapterIds = new Set(realChapters.map((c: any) => String(c.id)));
  const realLessons = (lessonsRes.data || []).filter((l: any) => realChapterIds.has(String(l.chapter_id)));
  const completed = new Set<string>((progRes.data || []).map((r: any) => String(r.lesson_id)));

  if (!allChaptersCompleted(realChapters, realLessons, completed)) {
    return errorResponse(req, origins, 403, 'not_completed', 'Complete all chapters before applying for your certificate.');
  }

  // 3. Validate the submitted details.
  const validated = normalizeCertificateInput(body);
  if (!validated.ok) {
    return errorResponse(req, origins, 400, 'invalid_input', validated.error, { field: validated.field });
  }
  const form = validated.value;

  // 4. One application per student + course. A rejected application may be resubmitted.
  const { data: existing, error: existingErr } = await svc
    .from('certificate_applications')
    .select('id, user_id, course_id, full_name, email, mobile, status, email_sent, email_error, created_at, updated_at')
    .eq('user_id', user.id)
    .eq('course_id', course.id)
    .maybeSingle();
  if (existingErr) {
    console.error('application lookup failed', existingErr.message);
    return errorResponse(req, origins, 500, 'lookup_failed', 'Could not load your application.');
  }

  if (existing && existing.status !== 'rejected') {
    return jsonResponse(req, origins, {
      ok: true,
      already_submitted: true,
      email_notified: !!existing.email_sent,
      application: applicationOut(existing),
    });
  }

  let application: any;
  if (existing) {
    const upd = await svc
      .from('certificate_applications')
      .update({
        full_name: form.full_name,
        email: form.email,
        mobile: form.mobile,
        status: 'pending',
        email_sent: false,
        email_error: null,
      })
      .eq('id', existing.id)
      .select('id, full_name, email, mobile, status, email_sent, email_error, created_at, updated_at')
      .single();
    if (upd.error) {
      console.error('application update failed', upd.error.message);
      return errorResponse(req, origins, 500, 'save_failed', 'Could not save your application. Please try again.');
    }
    application = upd.data;
  } else {
    const ins = await svc
      .from('certificate_applications')
      .insert({
        user_id: user.id,
        course_id: course.id,
        full_name: form.full_name,
        email: form.email,
        mobile: form.mobile,
      })
      .select('id, full_name, email, mobile, status, email_sent, email_error, created_at, updated_at')
      .single();
    if (ins.error) {
      console.error('application insert failed', ins.error.message);
      return errorResponse(req, origins, 500, 'save_failed', 'Could not save your application. Please try again.');
    }
    application = ins.data;
  }

  // 5. Notify admin@oltrix.in through Resend when configured.
  const resendKey = env('RESEND_API_KEY');
  const notifyEmail = env('CERTIFICATE_NOTIFY_EMAIL') || 'admin@oltrix.in';
  const fromEmail = env('CERTIFICATE_FROM_EMAIL') || 'Oltrix Education <onboarding@resend.dev>';
  const origin = req.headers.get('origin');
  const adminUrl = (origin && origins.includes(origin) ? origin : 'https://oltrix.in') + '/admin/certificates/';

  let emailSent = false;
  let emailError: string | null = null;

  if (!resendKey) {
    emailError = 'email_not_configured';
  } else {
    const mail = buildCertificateEmail({
      application,
      courseTitle: course.title,
      courseSlug: course.slug,
      studentEmail: user.email || '',
      studentId: user.id,
      adminUrl,
    });
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: fromEmail,
          to: [notifyEmail],
          reply_to: form.email,
          subject: mail.subject,
          html: mail.html,
          text: mail.text,
        }),
      });
      const payload = await res.json().catch(() => null);
      if (res.ok && payload && (payload.id || payload.message)) {
        emailSent = true;
      } else {
        const detail = payload?.message || payload?.error?.message || payload?.error || `status ${res.status}`;
        emailError = String(detail).slice(0, 300);
      }
    } catch (e) {
      emailError = String(e instanceof Error ? e.message : e).slice(0, 300);
    }
    if (!emailSent) console.error('certificate notification email failed', emailError);
  }

  // Always record the outcome (including 'email_not_configured') so the admin
  // Certificates page shows the true delivery state.
  try {
    await svc
      .from('certificate_applications')
      .update({ email_sent: emailSent, email_error: emailError })
      .eq('id', application.id);
    application.email_sent = emailSent;
    application.email_error = emailError;
  } catch (e) {
    console.error('could not record email status', String(e));
  }

  return jsonResponse(req, origins, {
    ok: true,
    already_submitted: false,
    email_notified: emailSent,
    email_configured: !!resendKey,
    application: applicationOut(application),
  });
});
