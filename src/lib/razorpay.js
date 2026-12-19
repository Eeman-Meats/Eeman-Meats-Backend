import { createHmac, timingSafeEqual } from 'node:crypto';

function matches(expected, supplied) {
  if (typeof supplied !== 'string' || !/^[a-fA-F0-9]{64}$/.test(supplied)) return false;
  return timingSafeEqual(expected, Buffer.from(supplied, 'hex'));
}

// Use the order id stored by the server, never an id trusted from the client.
export function verifyCheckoutSignature({ storedOrderId, paymentId, signature, keySecret }) {
  if (![storedOrderId, paymentId, keySecret].every((value) => typeof value === 'string' && value.length > 0)) return false;
  const digest = createHmac('sha256', keySecret).update(`${storedOrderId}|${paymentId}`, 'utf8').digest();
  return matches(digest, signature);
}

// The raw request bytes must be used, before JSON parsing.
export function verifyWebhookSignature({ rawBody, signature, webhookSecret }) {
  if (!Buffer.isBuffer(rawBody) || typeof webhookSecret !== 'string' || !webhookSecret) return false;
  const digest = createHmac('sha256', webhookSecret).update(rawBody).digest();
  return matches(digest, signature);
}

export function isCapturedExpectedPayment(payment, { orderId, amountPaise }) {
  return Boolean(payment && payment.order_id === orderId && payment.status === 'captured' && payment.captured === true && payment.currency === 'INR' && payment.amount === amountPaise && payment.amount_refunded === 0);
}

// Server-only client. The mobile app must never receive the key secret.
export function createRazorpayClient({ keyId, keySecret, request = fetch }) {
  if (!keyId || !keySecret) throw new Error('Razorpay credentials are not configured.');
  async function call(path, options = {}) {
    let response;
    try {
      response = await request(`https://api.razorpay.com/v1${path}`, {
        ...options,
        signal: AbortSignal.timeout(15000),
        headers: { Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`, 'Content-Type': 'application/json', ...(options.headers || {}) },
      });
    } catch { throw new Error('Razorpay request failed or timed out; reconcile before retrying.'); }
    if (!response.ok) throw new Error(`Razorpay request failed with HTTP ${response.status}.`);
    try { return await response.json(); } catch { throw new Error('Razorpay returned an invalid response.'); }
  }
  return {
    createOrder({ amountPaise, receipt }) {
      if (!Number.isSafeInteger(amountPaise) || amountPaise < 100 || !/^[A-Za-z0-9_-]{1,40}$/.test(receipt)) throw new Error('Invalid Razorpay order.');
      return call('/orders', { method: 'POST', body: JSON.stringify({ amount: amountPaise, currency: 'INR', receipt }) });
    },
    refundPayment(paymentId, amountPaise, idempotencyKey) {
      if (!/^pay_[A-Za-z0-9]+$/.test(paymentId) || !Number.isSafeInteger(amountPaise) || amountPaise < 100 || !/^[A-Za-z0-9_-]{10,}$/.test(idempotencyKey)) throw new Error('Invalid refund request.');
      return call(`/payments/${paymentId}/refund`, { method: 'POST', headers: { 'X-Refund-Idempotency': idempotencyKey }, body: JSON.stringify({ amount: amountPaise, receipt: idempotencyKey }) });
    },
    fetchPayment(paymentId) {
      if (!/^pay_[A-Za-z0-9]+$/.test(paymentId)) throw new Error('Invalid Razorpay payment ID.');
      return call(`/payments/${paymentId}`, { method: 'GET' });
    },
  };
}
