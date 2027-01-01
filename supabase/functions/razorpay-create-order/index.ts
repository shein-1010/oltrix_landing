// POST /functions/v1/razorpay-create-order  { slug }
// Creates (or reuses) a Razorpay order for the signed-in student.
// The price ALWAYS comes from the database - never from the browser.
import { jsonResponse, preflight, errorResponse, isOriginAllowed } from '../_shared/http.ts';
import { allowedOrigins, serviceClient, getAuthUser, readJson, env } from '../_shared/supabase.ts';
import { randomId } from '../_shared/crypto.ts';

const RZP_API = 'https://api.razorpay.com/v1';
const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const MAX_OPEN_ORDERS_PER_10_MIN = 12;

Deno.serve(async (req: Request) => {
  const origins = allowedOrigins();
  if (req.method === 'OPTIONS') return preflight(req, origins);
  if (req.method !== 'POST') return errorResponse(req, origins, 405, 'method_not_allowed', 'Method not allowed');
  if (!isOriginAllowed(req.headers.get('origin'), origins)) {
    return errorResponse(req, origins, 403, 'origin_not_allowed', 'Origin not allowed');
  }

  const keyId = env('RAZORPAY_KEY_ID');
  const keySecret = env('RAZORPAY_KEY_SECRET');
  if (!keyId || !keySecret) {
    return errorResponse(req, origins, 500, 'payments_not_configured', 'Payments are not configured yet.');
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
  const slug = typeof body?.slug === 'string' ? body.slug.trim().toLowerCase() : '';
  if (!slug || slug.length > 80 || !SLUG_RE.test(slug)) {
    return errorResponse(req, origins, 400, 'invalid_course', 'Invalid course.');
  }

  // 1. Price + availability come from the database.
  const { data: course, error: courseErr } = await svc
    .from('courses')
    .select('id, slug, title, price_paise, currency, is_published')
    .eq('slug', slug)
    .maybeSingle();
  if (courseErr) {
    console.error('course lookup failed', courseErr.message);
    return errorResponse(req, origins, 500, 'lookup_failed', 'Could not load the course.');
  }
  if (!course) return errorResponse(req, origins, 404, 'course_not_found', 'Course not found.');

  // 2. Already enrolled? Nothing to pay.
  const { data: enrolment } = await svc
    .from('course_enrolments')
    .select('id')
    .eq('user_id', user.id)
    .eq('course_id', course.id)
    .maybeSingle();
  if (enrolment) return jsonResponse(req, origins, { already_enrolled: true, slug: course.slug });

  if (!course.is_published) {
    return errorResponse(req, origins, 404, 'course_unavailable', 'This course is not available for purchase.');
  }
  if (!Number.isInteger(course.price_paise) || course.price_paise <= 0) {
    return errorResponse(req, origins, 400, 'not_purchasable', 'This course cannot be purchased online.');
  }
  if (course.currency !== 'INR') {
    return errorResponse(req, origins, 400, 'unsupported_currency', 'Unsupported currency.');
  }

  // 3. Simple abuse guard: limit order creation per student.
  const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const { count } = await svc
    .from('payments')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', user.id)
    .gte('created_at', tenMinutesAgo);
  if ((count ?? 0) >= MAX_OPEN_ORDERS_PER_10_MIN) {
    return errorResponse(req, origins, 429, 'too_many_requests', 'Too many payment attempts. Please wait a few minutes.');
  }

  const prefill = {
    name: typeof user.user_metadata?.full_name === 'string' ? user.user_metadata.full_name : '',
    email: user.email ?? '',
  };
  const checkoutBase = {
    key_id: keyId,
    amount: course.price_paise,
    currency: course.currency,
    name: 'Oltrix Education',
    description: course.title,
    prefill,
  };

  // 4. Reuse a recent open order for the same student + course + amount.
  const thirtyMinutesAgo = new Date(Date.now() - 30 * 60 * 1000).toISOString();
  const { data: openPayment } = await svc
    .from('payments')
    .select('razorpay_order_id')
    .eq('user_id', user.id)
    .eq('course_id', course.id)
    .in('status', ['created', 'pending'])
    .eq('amount_paise', course.price_paise)
    .not('razorpay_order_id', 'is', null)
    .gte('created_at', thirtyMinutesAgo)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (openPayment?.razorpay_order_id) {
    return jsonResponse(req, origins, { ...checkoutBase, order_id: openPayment.razorpay_order_id, reused: true });
  }

  // 5. Create the Razorpay order server-side with the DB amount.
  const paymentRowId = randomId();
  const receipt = `oltrix_${paymentRowId.replace(/-/g, '').slice(0, 24)}`;
  const basicAuth = btoa(`${keyId}:${keySecret}`);

  let rzpRes: Response;
  try {
    rzpRes = await fetch(`${RZP_API}/orders`, {
      method: 'POST',
      headers: { Authorization: `Basic ${basicAuth}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        amount: course.price_paise,
        currency: course.currency,
        receipt,
        notes: { course_id: course.id, course_slug: course.slug, user_id: user.id },
        payment_capture: 1,
      }),
    });
  } catch (e) {
    console.error('razorpay unreachable', String(e));
    return errorResponse(req, origins, 502, 'gateway_unreachable', 'Payment gateway is unreachable. Please try again.');
  }

  const order = await rzpRes.json().catch(() => null);
  if (
    !rzpRes.ok ||
    !order?.id ||
    order.amount !== course.price_paise ||
    String(order.currency || '').toUpperCase() !== course.currency
  ) {
    console.error('razorpay order create failed', rzpRes.status, order?.error?.description ?? '');
    return errorResponse(req, origins, 502, 'order_create_failed', 'Could not start the payment. Please try again.');
  }

  // 6. Persist the pending payment BEFORE returning the order to the browser.
  const { error: insertErr } = await svc.from('payments').insert({
    id: paymentRowId,
    user_id: user.id,
    course_id: course.id,
    razorpay_order_id: order.id,
    amount_paise: course.price_paise,
    currency: course.currency,
    status: 'created',
  });
  if (insertErr) {
    console.error('payment insert failed', insertErr.message);
    return errorResponse(req, origins, 500, 'payment_record_failed', 'Could not record the payment. Please try again.');
  }

  return jsonResponse(req, origins, { ...checkoutBase, order_id: order.id });
});
