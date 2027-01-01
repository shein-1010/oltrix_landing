/* ============================================================================
   Oltrix Education LMS - Razorpay checkout flow
   ----------------------------------------------------------------------------
   1. Ensures the student is signed in. Signed-out buyers are sent to the
      sign-up page first (/register?next=...&buy=slug) - most buyers are new -
      and can switch to sign in from the link below the form.
   2. Asks the razorpay-create-order edge function for an order. The price is
      read from the database on the server - never from this page.
   3. Opens Razorpay Checkout (UPI, cards, netbanking, wallets).
   4. On success, asks razorpay-verify-payment to verify the signature and the
      payment with Razorpay's API before any access is granted.
   Exposes `window.LMS_CHECKOUT`.
   ========================================================================== */
(function () {
  'use strict';

  var RAZORPAY_SRC = 'https://checkout.razorpay.com/v1/checkout.js';
  var busy = false;

  function status(message, type) {
    if (window.LMS && LMS.toast) LMS.toast(message, type || 'info');
  }

  function withBuyParam(slug) {
    try {
      var url = new URL(window.location.href);
      url.searchParams.set('buy', slug);
      return url.pathname + '?' + url.searchParams.toString();
    } catch (e) {
      return window.location.pathname + '?buy=' + encodeURIComponent(slug);
    }
  }

  function goRegister(slug) {
    var next = withBuyParam(slug);
    window.location.assign('/register?next=' + encodeURIComponent(next));
  }

  function wait(ms) {
    return new Promise(function (resolve) { window.setTimeout(resolve, ms); });
  }

  /**
   * Called on pages that support "Buy now". If the student just came back
   * from signing in with ?buy=<slug>, strip the parameter and return the slug
   * so the page can start checkout automatically.
   */
  async function consumeAutoBuy() {
    var slug = '';
    try { slug = new URLSearchParams(window.location.search).get('buy') || ''; } catch (e) { slug = ''; }
    if (!slug || !LMS.isConfigured()) return '';
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) return '';
    var session = await LMS.getSession();
    if (!session) return '';
    try {
      var url = new URL(window.location.href);
      url.searchParams.delete('buy');
      window.history.replaceState({}, '', url.pathname + (url.search ? url.search : '') + url.hash);
    } catch (e) { /* ignore */ }
    return slug;
  }

  /**
   * Start a purchase. Resolves once Razorpay Checkout is open.
   * opts: { button, onStatus(event, detail) }
   *   events: 'opening' | 'verifying' | 'paid' | 'pending' | 'error' | 'cancelled' | 'enrolled'
   */
  async function purchase(slug, opts) {
    opts = opts || {};
    function emit(event, detail) {
      if (typeof opts.onStatus === 'function') {
        try { opts.onStatus(event, detail); } catch (e) { /* listener error */ }
      }
    }

    if (busy) return;
    if (!slug || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) {
      emit('error', { message: 'This course is not available for purchase.' });
      return;
    }
    if (!LMS.isConfigured()) {
      LMS.toast('Payments are not connected yet. Please add your Supabase keys to /lms/config.js.', 'error');
      emit('error', { message: 'not_configured' });
      return;
    }

    busy = true;
    var restore = LMS.setBusy(opts.button || null, true, 'Opening checkout\u2026');
    var finished = false;

    try {
      var session = await LMS.getSession();
      if (!session) {
        busy = false;
        restore();
        goRegister(slug);
        return;
      }

      emit('opening');
      var order = await LMS.callFn('razorpay-create-order', { slug: slug });

      if (order.already_enrolled) {
        finished = true;
        emit('enrolled');
        LMS.toast('You are already enrolled in this course.', 'success');
        window.location.assign('/learn/?course=' + encodeURIComponent(order.slug || slug));
        return;
      }
      if (!order.order_id || !order.key_id) throw new LMS.LmsError('bad_order', 'Could not start the payment. Please try again.');

      try {
        await LMS.loadScript(RAZORPAY_SRC);
      } catch (e) {
        throw new LMS.LmsError('gateway_unavailable', 'Could not load Razorpay Checkout. Please check your connection and try again.');
      }
      if (typeof window.Razorpay !== 'function') {
        throw new LMS.LmsError('gateway_unavailable', 'Could not load Razorpay Checkout. Please try again.');
      }

      var options = {
        key: order.key_id,
        amount: order.amount,
        currency: order.currency || 'INR',
        name: order.name || 'Oltrix Education',
        description: order.description || '',
        order_id: order.order_id,
        prefill: order.prefill || {},
        theme: { color: '#2563eb' },
        handler: function (response) {
          finished = true;
          busy = false;
          restore();
          if (!response || !response.razorpay_payment_id || !response.razorpay_signature) {
            emit('error', { message: 'The payment response was incomplete. If money was deducted, contact us with your payment id.' });
            return;
          }
          verifyAndFinish({
            razorpay_order_id: response.razorpay_order_id || order.order_id,
            razorpay_payment_id: response.razorpay_payment_id,
            razorpay_signature: response.razorpay_signature
          }, slug, emit);
        },
        modal: {
          ondismiss: function () {
            if (finished) return;
            finished = true;
            busy = false;
            restore();
            // Tell the server the student closed the checkout so the payment
            // shows up as "cancelled" in their payment history. Errors here are
            // harmless: the webhook remains the source of truth.
            LMS.callFn('razorpay-verify-payment', {
              action: 'cancel',
              razorpay_order_id: order.order_id
            }).catch(function () { /* ignore */ });
            emit('cancelled');
          }
        }
      };

      // Razorpay fires this on failed attempts without closing the modal; the
      // student can retry with another method inside the same checkout.
      options.payment_failed = function (response) {
        var desc = response && response.error && response.error.description
          ? response.error.description
          : 'The payment attempt failed.';
        status(desc + ' You can try again inside the checkout window.', 'error');
        emit('error', { message: desc, recoverable: true });
      };

      var rzp = new window.Razorpay(options);
      if (typeof rzp.on === 'function') {
        rzp.on('payment.failed', options.payment_failed);
      }
      rzp.open();
    } catch (err) {
      finished = true;
      busy = false;
      restore();
      if (err && err.code === 'not_authenticated') {
        goRegister(slug);
        return;
      }
      var msg = LMS.messageOf(err);
      status(msg, 'error');
      emit('error', { message: msg, code: err && err.code });
    }
  }

  async function verifyAndFinish(payload, slug, emit) {
    emit('verifying');
    status('Verifying your payment\u2026', 'info');
    var lastError = null;

    // Razorpay captures the payment immediately (payment_capture: 1). If the
    // capture is still in flight, retry a few times; the webhook is the
    // fallback and will grant access even if the student closes this page.
    for (var attempt = 0; attempt < 4; attempt++) {
      try {
        var res = await LMS.callFn('razorpay-verify-payment', payload);
        if (res && res.status === 'paid') {
          emit('paid');
          LMS.toast('Payment successful. Opening your course\u2026', 'success');
          window.location.assign('/dashboard/?purchase=success&course=' + encodeURIComponent(slug));
          return;
        }
        if (res && res.status === 'pending') {
          lastError = null;
          if (attempt < 3) await wait(2500);
          continue;
        }
        lastError = new LMS.LmsError('unexpected_status', 'Unexpected verification response.');
        break;
      } catch (err) {
        lastError = err;
        var code = err && err.code;
        // Permanent rejections - retrying will not help.
        if (code === 'invalid_signature' || code === 'payment_mismatch' || code === 'payment_not_found' ||
            code === 'order_not_found' || code === 'payment_conflict' || code === 'payment_refunded') {
          break;
        }
        // Transient network / gateway errors: wait and retry.
        if (code === 'not_authenticated') break;
        if (attempt < 3) await wait(2000);
      }
    }

    if (lastError && lastError.code !== 'payment_failed') {
      var msg = LMS.messageOf(lastError);
      status(msg, 'error');
      emit('error', { message: msg, code: lastError.code });
      return;
    }
    if (lastError && lastError.code === 'payment_failed') {
      status('The payment failed. No money was captured \u2013 you can try again.', 'error');
      emit('error', { message: 'payment_failed' });
      return;
    }

    // Still pending after retries: the webhook will confirm it shortly.
    emit('pending');
    LMS.toast('Payment received. It is being confirmed - this usually takes a few seconds.', 'info');
    window.location.assign('/dashboard/?purchase=pending&course=' + encodeURIComponent(slug));
  }

  window.LMS_CHECKOUT = {
    purchase: purchase,
    consumeAutoBuy: consumeAutoBuy
  };
})();
