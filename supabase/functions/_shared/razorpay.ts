// Razorpay signature verification + webhook normalisation (pure, testable).
import { hmacSha256Hex, timingSafeEqualHex } from './crypto.ts';

export interface PaymentSignatureInput {
  orderId: string;
  paymentId: string;
  signature: string;
  keySecret: string;
}

/**
 * Razorpay Checkout handshake:
 * expected = HMAC_SHA256(key_secret, razorpay_order_id + "|" + razorpay_payment_id)
 */
export async function verifyPaymentSignature(input: PaymentSignatureInput): Promise<boolean> {
  const { orderId, paymentId, signature, keySecret } = input;
  if (!orderId || !paymentId || !signature || !keySecret) return false;
  const expected = await hmacSha256Hex(keySecret, `${orderId}|${paymentId}`);
  return timingSafeEqualHex(expected, signature);
}

export interface WebhookSignatureInput {
  rawBody: string;
  signature: string | null;
  webhookSecret: string;
}

/** Razorpay webhooks: X-Razorpay-Signature = HMAC_SHA256(webhook_secret, raw_body). */
export async function verifyWebhookSignature(input: WebhookSignatureInput): Promise<boolean> {
  const { rawBody, signature, webhookSecret } = input;
  if (!signature || !webhookSecret || typeof rawBody !== 'string') return false;
  const expected = await hmacSha256Hex(webhookSecret, rawBody);
  return timingSafeEqualHex(expected, signature);
}

export interface RazorpayPaymentLike {
  id?: string;
  order_id?: string;
  amount?: number;
  currency?: string;
  status?: string;
  method?: string | null;
  error_code?: string | null;
  error_description?: string | null;
}

export interface ExpectedOrder {
  orderId: string;
  amountPaise: number;
  currency: string;
}

/**
 * Server-side sanity check of the payment object fetched from Razorpay's API
 * (or received in a verified webhook). Never trust the browser callback alone.
 */
export function validatePaymentAgainstOrder(
  payment: RazorpayPaymentLike,
  order: ExpectedOrder,
): { ok: boolean; reason?: string } {
  if (!payment || !payment.id) return { ok: false, reason: 'missing_payment_id' };
  if (payment.order_id !== order.orderId) return { ok: false, reason: 'order_mismatch' };
  if (payment.amount !== order.amountPaise) return { ok: false, reason: 'amount_mismatch' };
  if ((payment.currency || 'INR').toUpperCase() !== order.currency.toUpperCase()) {
    return { ok: false, reason: 'currency_mismatch' };
  }
  return { ok: true };
}

export type NormalizedEventKind = 'paid' | 'authorized' | 'failed' | 'refund' | 'other';

export interface NormalizedWebhook {
  kind: NormalizedEventKind;
  orderId: string | null;
  paymentId: string | null;
  amountPaise: number | null;
  currency: string | null;
  method: string | null;
  refundAmountPaise: number | null;
  status: string | null;
  failureReason: string | null;
}

function asRecord(value: unknown): Record<string, any> {
  return value && typeof value === 'object' ? (value as Record<string, any>) : {};
}

function asInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : null;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/** Extract the fields our database needs from a verified Razorpay webhook body. */
export function normalizeWebhookEvent(eventType: string, body: unknown): NormalizedWebhook {
  const payload = asRecord(asRecord(body).payload);
  const payment = asRecord(asRecord(payload.payment).entity);
  const order = asRecord(asRecord(payload.order).entity);
  const refund = asRecord(asRecord(payload.refund).entity);

  const base: NormalizedWebhook = {
    kind: 'other',
    orderId: null,
    paymentId: null,
    amountPaise: null,
    currency: null,
    method: null,
    refundAmountPaise: null,
    status: null,
    failureReason: null,
  };

  if (eventType === 'payment.captured' || eventType === 'order.paid') {
    return {
      ...base,
      kind: 'paid',
      orderId: asString(payment.order_id) ?? asString(order.id),
      paymentId: asString(payment.id),
      amountPaise: asInt(payment.amount) ?? asInt(order.amount_paid) ?? asInt(order.amount),
      currency: asString(payment.currency) ?? asString(order.currency),
      method: asString(payment.method),
      status: asString(payment.status),
    };
  }

  if (eventType === 'payment.authorized') {
    return {
      ...base,
      kind: 'authorized',
      orderId: asString(payment.order_id),
      paymentId: asString(payment.id),
      amountPaise: asInt(payment.amount),
      currency: asString(payment.currency),
      method: asString(payment.method),
      status: asString(payment.status),
    };
  }

  if (eventType === 'payment.failed') {
    const description = asString(payment.error_description);
    const code = asString(payment.error_code);
    return {
      ...base,
      kind: 'failed',
      orderId: asString(payment.order_id),
      paymentId: asString(payment.id),
      amountPaise: asInt(payment.amount),
      currency: asString(payment.currency),
      method: asString(payment.method),
      status: asString(payment.status),
      failureReason: [code, description].filter(Boolean).join(': ') || 'Payment failed',
    };
  }

  if (eventType === 'refund.processed' || eventType === 'refund.created') {
    return {
      ...base,
      kind: 'refund',
      paymentId: asString(refund.payment_id),
      amountPaise: asInt(refund.amount),
      refundAmountPaise: asInt(refund.amount),
      currency: asString(refund.currency),
      status: asString(refund.status),
    };
  }

  return base;
}
