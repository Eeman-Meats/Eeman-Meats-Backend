import { Router } from 'express';
import { z } from 'zod';
import { ApiError } from '../lib/errors.js';
const DAY = 86400000, OFFSET = 330 * 60000;
export function reportRoutes(db, auth) {
  const router = Router(); router.use(auth.authenticate, auth.admin);
  router.get(['/audit-export', '/stock-audit-export'], async (req, res) => {
    const q = z.object({ from: z.iso.date(), to: z.iso.date(), actorId: z.uuid().optional() }).parse(req.query);
    const start = new Date(`${q.from}T00:00:00Z`), end = new Date(`${q.to}T00:00:00Z`);
    if (end < start || end - start > 365 * DAY) throw new ApiError(400, 'INVALID_RANGE', 'Choose a date range of at most 366 days.');
    const where = { createdAt: { gte: new Date(start.getTime() - OFFSET), lt: new Date(end.getTime() + DAY - OFFSET) }, ...(q.actorId && { actorId: q.actorId }) };
    const stock = req.path === '/stock-audit-export';
    const items = stock ? await db.offalStockAudit.findMany({ where, include: { actor: { select: { id: true, name: true } }, product: { select: { name: true } } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] }) : await db.adminAudit.findMany({ where, include: { actor: { select: { id: true, name: true } } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
    res.set('Cache-Control', 'no-store').json({ data: { items, total: items.length } });
  });
  router.get('/', async (req, res) => {
    const { from, to } = z.object({ from: z.iso.date(), to: z.iso.date() }).parse(req.query);
    const start = new Date(`${from}T00:00:00Z`), end = new Date(`${to}T00:00:00Z`);
    if (end < start || end - start > 365 * DAY) throw new ApiError(400, 'INVALID_RANGE', 'Choose a date range of at most 366 days.');
    const createdAt = { gte: new Date(start.getTime() - OFFSET), lt: new Date(end.getTime() + DAY - OFFSET) };
    const [orders, stock, checkouts] = await Promise.all([
      db.order.findMany({ where: { createdAt }, select: { id: true, status: true, kind: true, totalPaise: true, deliveryPaise: true, deliveryDate: true, paymentMethod: true, createdAt: true, items: { select: { productId: true, productName: true, quantity: true, lineTotalPaise: true, product: { select: { category: true } } } } } }),
      db.offalDailyStock.findMany({ where: { saleDate: { gte: start, lte: end } }, select: { saleDate: true, allocated: true, sold: true, product: { select: { name: true } } } }),
      db.paymentCheckout.findMany({ where: { createdAt }, select: { id: true, status: true, kind: true, amountPaise: true, createdAt: true } }),
    ]);
    const valid = orders.filter((o) => o.status !== 'CANCELLED'), products = new Map(), categories = new Map();
    for (const order of valid) for (const item of order.items) { for (const [map, key] of [[products, item.productName], [categories, item.product.category]]) { const row = map.get(key) || { name: key, units: 0, revenuePaise: 0 }; row.units += item.quantity; row.revenuePaise += item.lineTotalPaise; map.set(key, row); } }
    res.json({ data: { from, to, sales: { orders: valid.length, revenuePaise: valid.reduce((n,o) => n + o.totalPaise, 0) }, products: [...products.values()], categories: [...categories.values()], stock, deliveries: orders.map(({ id, kind, status, deliveryDate, totalPaise, deliveryPaise }) => ({ id, kind, status, deliveryDate, totalPaise, deliveryPaise })), payments: checkouts } });
  });
  router.get('/audit', async (req, res) => {
    const q = z.object({ from: z.iso.date(), to: z.iso.date(), actorId: z.uuid().optional(), offset: z.coerce.number().int().min(0).default(0), limit: z.coerce.number().int().min(1).max(100).default(25) }).parse(req.query);
    const start = new Date(`${q.from}T00:00:00Z`), end = new Date(`${q.to}T00:00:00Z`); if (end < start || end - start > 365 * DAY) throw new ApiError(400, 'INVALID_RANGE', 'Choose a date range of at most 366 days.');
    const where = { createdAt: { gte: new Date(start.getTime() - OFFSET), lt: new Date(end.getTime() + DAY - OFFSET) }, ...(q.actorId && { actorId: q.actorId }) };
    const [items, total] = await Promise.all([db.adminAudit.findMany({ where, include: { actor: { select: { id: true, name: true } } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: q.offset, take: q.limit }), db.adminAudit.count({ where })]);
    res.json({ data: { items, total, offset: q.offset, limit: q.limit } });
  });
  router.get('/stock-audit', async (req, res) => {
    const q = z.object({ from: z.iso.date(), to: z.iso.date(), actorId: z.uuid().optional(), offset: z.coerce.number().int().min(0).default(0), limit: z.coerce.number().int().min(1).max(100).default(25) }).parse(req.query);
    const start = new Date(`${q.from}T00:00:00Z`), end = new Date(`${q.to}T00:00:00Z`); if (end < start || end - start > 365 * DAY) throw new ApiError(400, 'INVALID_RANGE', 'Choose a date range of at most 366 days.');
    const where = { createdAt: { gte: new Date(start.getTime() - OFFSET), lt: new Date(end.getTime() + DAY - OFFSET) }, ...(q.actorId && { actorId: q.actorId }) };
    const [items, total] = await Promise.all([db.offalStockAudit.findMany({ where, include: { actor: { select: { id: true, name: true } }, product: { select: { name: true } } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: q.offset, take: q.limit }), db.offalStockAudit.count({ where })]);
    res.json({ data: { items, total, offset: q.offset, limit: q.limit } });
  });
  return router;
}
