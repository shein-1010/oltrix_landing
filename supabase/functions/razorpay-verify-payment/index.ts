// POST /functions/v1/razorpay-verify-payment
// Body (verify): { razorpay_order_id, razorpay_payment_id, razorpay_signature }
// Body (cancel): { action: 'cancel', razorpay_order_id }
//
// Verifies the checkout signature, independently confirms the payment with
// Razorpay's API and only then marks it paid + enrols the student.
import { jsonResponse, preflight, errorResponse, isOriginAllowed } from '../_shared/http.ts';
import { allowedOrigins, serviceClient, getAuthUser, readJson, env } from '../_shared/supabase.ts';
import { verifyPaymentSignature, validatePaymentAgainstOrder } from '../_shared/razorpay.ts';

const RZP_API = 'https://api.razorpay.com/v1';
const ID_RE = /^[A-Za-z0-9_\-]{6,80}$/;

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
  if (!body) return errorResponse(req, origins, 400, 'invalid_request', 'Invalid request.');

  const orderId = typeof body.razorpay_order_id === 'string' ? body.razorpay_order_id.trim() : '';
  if (!orderId || !ID_RE.test(orderId)) {
    return errorResponse(req, origins, 400, 'invalid_order', 'Invalid order id.');
  }

  // ---- Checkout was closed without paying ---------------------------------
  if (body.action === 'cancel') {
    const { error } = await svc.rpc('cancel_course_payment', { p_order_id: orderId, p_user_id: user.id });
    if (error) console.error('cancel_course_payment failed', error.message);
    return jsonResponse(req, origins, { status: 'cancelled' });
  }

  const paymentId = typeof body.razorpay_payment_id === 'string' ? body.razorpay_payment_id.trim() : '';
  const signature = typeof body.razorpay_signature === 'string' ? body.razorpay_signature.trim() : '';
  if (!paymentId || !ID_RE.test(paymentId) || !/^[0-9a-fA-F]{64}$/.test(signature)) {
    return errorResponse(req, origins, 400, 'invalid_payment', 'Invalid payment details.');
  }

  // 1. Load the payment row; it must belong to the signed-in student.
  const { data: payment, error: payErr } = await svc
    .from('payments')
    .select('id, user_id, course_id, amount_paise, currency, status, razorpay_order_id')
    .eq('razorpay_order_id', orderId)
    .eq('user_id', user.id)
    .maybeSingle();
  if (payErr) {
    console.error('payment lookup failed', payErr.message);
    return errorResponse(req, origins, 500, 'lookup_failed', 'Could not load the payment.');
  }
  if (!payment) return errorResponse(req, origins, 404, 'order_not_found', 'Payment order not found.');

  const { data: course } = await svc
    .from('courses')
    .select('slug')
    .eq('id', payment.course_id)
    .maybeSingle();

  // Idempotent: already confirmed (by webhook or an earlier verification).
  if (payment.status === 'paid') {
    return jsonResponse(req, origins, { status: 'paid', course_slug: course?.slug ?? null, already: true });
  }
  if (payment.status === 'refunded') {
    return errorResponse(req, origins, 409, 'payment_refunded', 'This payment has been refunded.');
  }

  // 2. Verify the Razorpay checkout signature (HMAC-SHA256, server-side).
  const signatureOk = await verifyPaymentSignature({
    orderId,
    paymentId,
    signature,
    keySecret,
  });
  if (!signatureOk) {
    return errorResponse(req, origins, 400, 'invalid_signature', 'Payment signature verification failed.');
  }

  // 3. Independently confirm with Razorpay: status, order, amount and currency.
  const basicAuth = btoa(`${keyId}:${keySecret}`);
  let rzp: any = null;
  let rzpStatus = 0;
  try {
    const rzpRes = await fetch(`${RZP_API}/payments/${encodeURIComponent(paymentId)}`, {
      headers: { Authorization: `Basic ${basicAuth}` },
    });
    rzpStatus = rzpRes.status;
    rzp = await rzpRes.json().catch(() => null);
  } catch (e) {
    console.error('razorpay payment fetch failed', String(e));
    return errorResponse(req, origins, 502, 'gateway_unreachable', 'Could not confirm the payment right now. Please retry.');
  }
  if (rzpStatus === 404 || !rzp?.id) {
    return errorResponse(req, origins, 400, 'payment_not_found', 'Payment not found at Razorpay.');
  }
  if (rzpStatus < 200 || rzpStatus >= 300) {
    return errorResponse(req, origins, 502, 'gateway_error', 'Could not confirm the payment right now. Please retry.');
  }

  const check = validatePaymentAgainstOrder(rzp, {
    orderId,
    amountPaise: payment.amount_paise,
    currency: payment.currency,
  });
  if (!check.ok) {
    console.error('razorpay payment mismatch', check.reason, paymentId);
    return errorResponse(req, origins, 400, 'payment_mismatch', 'Payment details do not match this order.');
  }

  // 4. Act on the authoritative payment status from Razorpay.
  if (rzp.status === 'failed') {
    const reason = [rzp.error_code, rzp.error_description].filter(Boolean).join(': ') || 'Payment failed';
    await svc.rpc('mark_course_payment_failed', {
      p_order_id: orderId,
      p_payment_id: paymentId,
      p_reason: reason,
    });
    return errorResponse(req, origins, 402, 'payment_failed', 'The payment failed. No money was captured - you can try again.', {
      status: 'failed',
    });
  }

  if (rzp.status === 'authorized') {
    // Money is only authorised, not captured: do NOT grant access yet.
    await svc.rpc('mark_course_payment_pending', {
      p_order_id: orderId,
      p_payment_id: paymentId,
      p_method: rzp.method ?? null,
    });
    return jsonResponse(req, origins, { status: 'pending', message: 'Payment received and awaiting confirmation.' });
  }

  if (rzp.status !== 'captured') {
    return jsonResponse(req, origins, { status: 'pending', message: 'Payment is still being processed.' });
  }

  // 5. Captured + verified: mark paid and enrol atomically in the database.
  const { data: result, error: confirmErr } = await svc.rpc('confirm_course_payment', {
    p_order_id: orderId,
    p_payment_id: paymentId,
    p_amount_paise: rzp.amount,
    p_currency: rzp.currency,
    p_method: rzp.method ?? null,
    p_signature: signature,
    p_verified_via: 'verify',
  });
  if (confirmErr) {
    console.error('confirm_course_payment failed', confirmErr.message);
    return errorResponse(req, origins, 500, 'confirmation_failed', 'Could not confirm the payment. Please retry.');
  }
  if (result?.ok && (result.outcome === 'paid' || result.outcome === 'already_paid')) {
    return jsonResponse(req, origins, { status: 'paid', course_slug: course?.slug ?? null });
  }
  console.error('confirm_course_payment rejected', result?.outcome);
  return errorResponse(req, origins, 409, 'payment_conflict', 'This payment could not be applied to your order. Please contact support.');
});
