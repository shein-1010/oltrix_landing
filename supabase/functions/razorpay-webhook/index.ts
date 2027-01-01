// POST /functions/v1/razorpay-webhook
// Public endpoint called by Razorpay. No user JWT - authenticity comes from the
// X-Razorpay-Signature HMAC of the RAW body. Processing is idempotent.
import { jsonResponse, preflight } from '../_shared/http.ts';
import { serviceClient, env } from '../_shared/supabase.ts';
import { verifyWebhookSignature, normalizeWebhookEvent } from '../_shared/razorpay.ts';
import { sha256Hex } from '../_shared/crypto.ts';

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return preflight(req, []);
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });

  const webhookSecret = env('RAZORPAY_WEBHOOK_SECRET');
  if (!webhookSecret) {
    console.error('RAZORPAY_WEBHOOK_SECRET is not set');
    return new Response('Webhook not configured', { status: 500 });
  }

  // Signature must be checked against the raw, unparsed body.
  const rawBody = await req.text();
  const signature = req.headers.get('x-razorpay-signature');
  const valid = await verifyWebhookSignature({ rawBody, signature, webhookSecret });
  if (!valid) {
    console.warn('razorpay webhook: invalid signature');
    return new Response('Invalid signature', { status: 401 });
  }

  let body: any;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return new Response('Invalid JSON', { status: 400 });
  }
  const eventType = typeof body?.event === 'string' ? body.event : '';
  if (!eventType) return new Response('Missing event type', { status: 400 });

  // Razorpay sends a unique event id header; fall back to a body hash so that
  // redeliveries without the header are still deduplicated.
  const headerEventId = (req.headers.get('x-razorpay-event-id') || '').trim();
  const eventId = (headerEventId || (await sha256Hex(rawBody))).slice(0, 200);

  const event = normalizeWebhookEvent(eventType, body);
  if (event.kind === 'other') {
    return jsonResponse(req, [], { received: true, outcome: 'ignored_unhandled_event' });
  }

  let svc;
  try {
    svc = serviceClient();
  } catch (e) {
    console.error('service client error', String(e));
    return new Response('Server not configured', { status: 500 });
  }

  const { data, error } = await svc.rpc('apply_payment_webhook', {
    p_event_id: eventId,
    p_event_type: eventType,
    p_order_id: event.orderId,
    p_payment_id: event.paymentId,
    p_amount_paise: event.amountPaise,
    p_currency: event.currency,
    p_method: event.method,
    p_refund_amount_paise: event.refundAmountPaise,
    p_status: event.status,
    p_failure_reason: event.failureReason,
    p_payload: body,
  });
  if (error) {
    // Return 500 so Razorpay retries; the transaction was rolled back.
    console.error('apply_payment_webhook failed', error.message);
    return new Response('Processing failed', { status: 500 });
  }

  return jsonResponse(req, [], { received: true, outcome: data?.outcome ?? 'ok' });
});
