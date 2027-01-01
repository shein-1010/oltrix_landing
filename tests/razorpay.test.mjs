// Unit tests for the pure Razorpay helpers (run: node --test tests/).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import {
  verifyPaymentSignature,
  verifyWebhookSignature,
  validatePaymentAgainstOrder,
  normalizeWebhookEvent,
} from '../supabase/functions/_shared/razorpay.ts';

const KEY_SECRET = 'test_secret_key';
const WEBHOOK_SECRET = 'test_webhook_secret';

const hmacHex = (secret, msg) => createHmac('sha256', secret).update(msg).digest('hex');

test('verifyPaymentSignature accepts a valid Razorpay checkout signature', async () => {
  const orderId = 'order_ABC123xyz';
  const paymentId = 'pay_XYZ987abc';
  const signature = hmacHex(KEY_SECRET, `${orderId}|${paymentId}`);
  assert.equal(
    await verifyPaymentSignature({ orderId, paymentId, signature, keySecret: KEY_SECRET }),
    true,
  );
});

test('verifyPaymentSignature rejects tampered / missing / wrong-secret signatures', async () => {
  const orderId = 'order_ABC123xyz';
  const paymentId = 'pay_XYZ987abc';
  const signature = hmacHex(KEY_SECRET, `${orderId}|${paymentId}`);

  assert.equal(
    await verifyPaymentSignature({ orderId, paymentId: 'pay_other', signature, keySecret: KEY_SECRET }),
    false,
  );
  assert.equal(
    await verifyPaymentSignature({ orderId, paymentId, signature, keySecret: 'wrong_secret' }),
    false,
  );
  assert.equal(await verifyPaymentSignature({ orderId, paymentId, signature, keySecret: '' }), false);
  assert.equal(await verifyPaymentSignature({ orderId, paymentId, signature: '', keySecret: KEY_SECRET }), false);
  assert.equal(await verifyPaymentSignature({ orderId, paymentId, signature: 'zz', keySecret: KEY_SECRET }), false);
  // signature of a different message
  const other = hmacHex(KEY_SECRET, `${orderId}|${paymentId}x`);
  assert.equal(await verifyPaymentSignature({ orderId, paymentId, signature: other, keySecret: KEY_SECRET }), false);
});

test('verifyWebhookSignature checks HMAC over the raw body', async () => {
  const rawBody = '{"event":"payment.captured","payload":{"payment":{"entity":{"id":"pay_1"}}}}';
  const signature = hmacHex(WEBHOOK_SECRET, rawBody);
  assert.equal(await verifyWebhookSignature({ rawBody, signature, webhookSecret: WEBHOOK_SECRET }), true);
  // a re-formatted JSON body is a different byte string -> must fail, as Razorpay requires the raw body
  const reformatted = JSON.stringify(JSON.parse(rawBody), null, 2);
  assert.notEqual(reformatted, rawBody);
  assert.equal(await verifyWebhookSignature({ rawBody: reformatted, signature, webhookSecret: WEBHOOK_SECRET }), false);
  assert.equal(await verifyWebhookSignature({ rawBody, signature: null, webhookSecret: WEBHOOK_SECRET }), false);
  assert.equal(await verifyWebhookSignature({ rawBody, signature, webhookSecret: 'nope' }), false);
});

test('validatePaymentAgainstOrder enforces order, amount and currency', () => {
  const order = { orderId: 'order_1', amountPaise: 9900, currency: 'INR' };
  const good = { id: 'pay_1', order_id: 'order_1', amount: 9900, currency: 'INR', status: 'captured' };
  assert.deepEqual(validatePaymentAgainstOrder(good, order), { ok: true });
  assert.equal(validatePaymentAgainstOrder({ ...good, amount: 100 }, order).ok, false);
  assert.equal(validatePaymentAgainstOrder({ ...good, order_id: 'order_2' }, order).ok, false);
  assert.equal(validatePaymentAgainstOrder({ ...good, currency: 'USD' }, order).ok, false);
  assert.equal(validatePaymentAgainstOrder({ ...good, id: undefined }, order).ok, false);
});

test('normalizeWebhookEvent maps payment.captured / order.paid / failed / refund', () => {
  const captured = normalizeWebhookEvent('payment.captured', {
    event: 'payment.captured',
    payload: { payment: { entity: { id: 'pay_1', order_id: 'order_1', amount: 9900, currency: 'INR', status: 'captured', method: 'upi' } } },
  });
  assert.equal(captured.kind, 'paid');
  assert.equal(captured.orderId, 'order_1');
  assert.equal(captured.paymentId, 'pay_1');
  assert.equal(captured.amountPaise, 9900);
  assert.equal(captured.method, 'upi');

  const orderPaid = normalizeWebhookEvent('order.paid', {
    event: 'order.paid',
    payload: {
      order: { entity: { id: 'order_2', amount: 9900, amount_paid: 9900, currency: 'INR', status: 'paid' } },
      payment: { entity: { id: 'pay_2', order_id: 'order_2', amount: 9900, currency: 'INR', status: 'captured' } },
    },
  });
  assert.equal(orderPaid.kind, 'paid');
  assert.equal(orderPaid.orderId, 'order_2');
  assert.equal(orderPaid.paymentId, 'pay_2');

  const failed = normalizeWebhookEvent('payment.failed', {
    event: 'payment.failed',
    payload: { payment: { entity: { id: 'pay_3', order_id: 'order_3', amount: 9900, currency: 'INR', status: 'failed', error_code: 'BAD_REQUEST_ERROR', error_description: 'Insufficient funds' } } },
  });
  assert.equal(failed.kind, 'failed');
  assert.equal(failed.paymentId, 'pay_3');
  assert.match(failed.failureReason, /Insufficient funds/);

  const authorized = normalizeWebhookEvent('payment.authorized', {
    event: 'payment.authorized',
    payload: { payment: { entity: { id: 'pay_4', order_id: 'order_4', amount: 9900, currency: 'INR', status: 'authorized', method: 'card' } } },
  });
  assert.equal(authorized.kind, 'authorized');

  const refund = normalizeWebhookEvent('refund.processed', {
    event: 'refund.processed',
    payload: { refund: { entity: { id: 'rfnd_1', payment_id: 'pay_1', amount: 9900, currency: 'INR', status: 'processed' } } },
  });
  assert.equal(refund.kind, 'refund');
  assert.equal(refund.paymentId, 'pay_1');
  assert.equal(refund.refundAmountPaise, 9900);

  assert.equal(normalizeWebhookEvent('payment.downtime.started', {}).kind, 'other');
});
