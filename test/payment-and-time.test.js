import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { deliveryDate } from '../src/lib/time.js';
import { verifyCheckoutSignature, verifyWebhookSignature, isCapturedExpectedPayment } from '../src/lib/razorpay.js';

test('regular delivery date changes at midnight in India', () => {
  assert.equal(deliveryDate(new Date('2026-12-16T18:29:59.999Z'), 'REGULAR').toISOString(), '2026-12-17T00:00:00.000Z');
  assert.equal(deliveryDate(new Date('2026-12-16T18:30:00.000Z'), 'REGULAR').toISOString(), '2026-12-18T00:00:00.000Z');
});
test('Razorpay signatures and payment properties are checked', () => {
  const secret = 'test-secret'; const payload = Buffer.from('{"event":"payment.captured"}');
  const signature = createHmac('sha256', secret).update('order_123|pay_123').digest('hex');
  assert.equal(verifyCheckoutSignature({ storedOrderId:'order_123', paymentId:'pay_123', signature, keySecret:secret }), true);
  assert.equal(verifyCheckoutSignature({ storedOrderId:'order_OTHER', paymentId:'pay_123', signature, keySecret:secret }), false);
  assert.equal(verifyCheckoutSignature({ storedOrderId:'order_123', paymentId:'pay_123', signature:'bad', keySecret:secret }), false);
  const webhookSignature = createHmac('sha256', secret).update(payload).digest('hex');
  assert.equal(verifyWebhookSignature({ rawBody:payload, signature:webhookSignature, webhookSecret:secret }), true);
  assert.equal(verifyWebhookSignature({ rawBody:Buffer.from('{}'), signature:webhookSignature, webhookSecret:secret }), false);
  const payment = { order_id:'order_123', status:'captured', captured:true, currency:'INR', amount:12000, amount_refunded:0 };
  assert.equal(isCapturedExpectedPayment(payment, { orderId:'order_123', amountPaise:12000 }), true);
  assert.equal(isCapturedExpectedPayment({ ...payment, amount:1 }, { orderId:'order_123', amountPaise:12000 }), false);
  assert.equal(isCapturedExpectedPayment({ ...payment, status:'authorized' }, { orderId:'order_123', amountPaise:12000 }), false);
});

test('Razorpay client sends server-calculated amount and does not expose secrets in errors', async () => {
  const { createRazorpayClient } = await import('../src/lib/razorpay.js');
  let sent;
  const client = createRazorpayClient({ keyId:'test-key', keySecret:'test-private-secret', request:async (url, options) => { sent={ url, options }; return { ok:true, json:async () => ({ id:'order_123' }) }; } });
  await client.createOrder({ amountPaise:15000, receipt:'receipt_123' });
  assert.equal(sent.url,'https://api.razorpay.com/v1/orders');
  assert.deepEqual(JSON.parse(sent.options.body),{ amount:15000, currency:'INR', receipt:'receipt_123' });
  assert.throws(() => client.fetchPayment('../untrusted'), /Invalid Razorpay payment ID/);
  const failing = createRazorpayClient({ keyId:'test-key', keySecret:'test-private-secret', request:async () => { throw new Error('test-private-secret'); } });
  await assert.rejects(() => failing.fetchPayment('pay_123'), /request failed or timed out/);
});
