import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { reportRoutes } from '../src/routes/reports.js';
import { errorHandler } from '../src/lib/errors.js';

test('reports aggregate order totals and restrict audit access', async () => {
  const db = {
    order: { findMany: async ({ where }) => { assert.equal(where.createdAt.gte.toISOString(), '2026-01-01T18:30:00.000Z'); assert.equal(where.createdAt.lt.toISOString(), '2026-01-02T18:30:00.000Z'); return [
      { id: '1', status: 'PLACED', kind: 'REGULAR', totalPaise: 12900, deliveryPaise: 2900, deliveryDate: new Date('2026-01-03'), paymentMethod: 'CASH_ON_DELIVERY', items: [{ productId: 'a', productName: 'Chicken', quantity: 2, lineTotalPaise: 10000, product: { category: 'CHICKEN' } }] },
      { id: '2', status: 'CANCELLED', kind: 'REGULAR', totalPaise: 5000, deliveryPaise: 0, deliveryDate: new Date('2026-01-03'), paymentMethod: 'CASH_ON_DELIVERY', items: [{ productId: 'a', productName: 'Chicken', quantity: 1, lineTotalPaise: 5000, product: { category: 'CHICKEN' } }] },
    ]; } },
    offalDailyStock: { findMany: async () => [{ allocated: 12, sold: 3, product: { name: 'Liver' } }] },
    paymentCheckout: { findMany: async () => [{ status: 'REFUNDED', amountPaise: 5000 }] },
    adminAudit: { findMany: async ({ take }) => Array.from({ length: take ?? 30 }, (_, i) => ({ id: String(i) })), count: async () => 30 },
  };
  const auth = { authenticate: (req, res, next) => req.headers.authorization ? next() : res.sendStatus(401), admin: (req, res, next) => req.headers.authorization === 'admin' ? next() : res.sendStatus(403) };
  const app = express(); app.use('/reports', reportRoutes(db, auth)); app.use(errorHandler); const server = app.listen(0);
  try {
    const url = `http://127.0.0.1:${server.address().port}/reports`, q = '?from=2026-01-02&to=2026-01-02';
    assert.equal((await fetch(url + q)).status, 401); assert.equal((await fetch(url + q, { headers: { authorization: 'customer' } })).status, 403);
    const report = await (await fetch(url + q, { headers: { authorization: 'admin' } })).json();
    assert.equal(report.data.sales.revenuePaise, 12900); assert.equal(report.data.products[0].revenuePaise, 10000); assert.equal(report.data.categories[0].units, 2); assert.equal(report.data.stock[0].sold, 3); assert.equal(report.data.deliveries.length, 2); assert.equal(report.data.payments[0].status, 'REFUNDED');
    assert.equal((await fetch(url + '/audit' + q, { headers: { authorization: 'admin' }, method: 'PATCH' })).status, 404);
    const page = await (await fetch(url + '/audit' + q, { headers: { authorization: 'admin' } })).json(); const full = await (await fetch(url + '/audit-export' + q, { headers: { authorization: 'admin' } })).json();
    assert.equal(page.data.items.length, 25); assert.equal(full.data.items.length, 30);
  } finally { server.close(); }
});
