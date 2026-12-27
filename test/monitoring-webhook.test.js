import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import express from 'express';
import { paymentWebhook } from '../src/routes/payments.js';

test('signed failed attempt is recorded idempotently without changing checkout status', async () => {
  const records = new Map();
  const db = { paymentCheckout: { findUnique: async () => ({ id: 'checkout-id', status: 'PENDING' }) }, paymentFailure: { upsert: async ({ where, create }) => { if (!records.has(where.paymentId)) records.set(where.paymentId, create); } } };
  const app = express(); app.post('/webhook', ...paymentWebhook(db, { razorpayKeyId: 'test', razorpayKeySecret: 'test', razorpayWebhookSecret: 'secret', razorpayClient: {} }));
  const server = app.listen(0);
  try {
    const body = JSON.stringify({ event: 'payment.failed', payload: { payment: { entity: { id: 'pay_Test1', order_id: 'order_Test1', status: 'failed', error_code: 'BAD_REQUEST_ERROR' } } } });
    const signature = createHmac('sha256', 'secret').update(body).digest('hex');
    const send = (sig) => fetch(`http://127.0.0.1:${server.address().port}/webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': sig }, body });
    assert.equal((await send(signature)).status, 204); assert.equal((await send(signature)).status, 204);
    assert.equal(records.size, 1); assert.equal(records.get('pay_Test1').errorCode, 'BAD_REQUEST_ERROR');
    assert.equal((await send('0'.repeat(64))).status, 400); assert.equal(records.size, 1);
  } finally { server.close(); }
});
