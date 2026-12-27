import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { dashboardRoutes } from '../src/routes/dashboard.js';
import { errorHandler } from '../src/lib/errors.js';

test('dashboard accounts for every order status and applies the selected India-time range', async () => {
  const statuses = ['PLACED', 'CONFIRMED', 'PACKING', 'READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED'];
  const orders = statuses.map((status, i) => ({ id: String(i), kind: 'REGULAR', status, paymentMethod: 'CASH_ON_DELIVERY', totalPaise: 10000, deliveryDate: new Date('2026-12-17T00:00:00Z'), createdAt: new Date('2026-12-16T06:00:00Z'), items: [] }));
  const db = { $queryRaw: async () => [{ now: new Date('2026-12-16T07:00:00Z') }], order: { findMany: async ({ where }) => { assert.equal(where.createdAt.gte.toISOString(), '2026-12-15T18:30:00.000Z'); assert.equal(where.createdAt.lt.toISOString(), '2026-12-16T18:30:00.000Z'); return orders; } }, product: { findMany: async () => [] }, offalDailyStock: { findMany: async () => [] } };
  const auth = { authenticate: (_req, _res, next) => next(), admin: (_req, _res, next) => next() };
  const app = express(); app.use('/dashboard', dashboardRoutes(db, auth)); app.use(errorHandler); const server = app.listen(0);
  try { const response = await fetch(`http://127.0.0.1:${server.address().port}/dashboard?from=2026-12-16&to=2026-12-16`); assert.equal(response.status, 200); const { data } = await response.json(); assert.equal(data.summary.pendingOrders, 5); assert.equal(data.summary.revenuePaise, 60000); assert.equal(Object.values(data.statusCounts).reduce((sum, value) => sum + value, 0), 7); assert.equal(data.statusCounts.CONFIRMED, 1); }
  finally { server.close(); }
});
