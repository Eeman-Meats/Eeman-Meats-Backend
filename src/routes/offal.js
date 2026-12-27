import { Router } from 'express';
import { z } from 'zod';
import { ApiError } from '../lib/errors.js';
import { reservedPieces, lockStock } from '../lib/reservations.js';
import { saleWindow, serverNow, indiaDay, offalTestMode } from '../lib/time.js';

const stockInput = z.object({ productId: z.uuid(), saleDate: z.iso.date(), allocated: z.number().int().min(0).max(1000000) }).strict();

export function offalRoutes(db, auth) {
  const router = Router();
  const stockDate = z.object({ date: z.iso.date() });
  router.get('/stock', auth.authenticate, auth.admin, async (req, res) => {
    const { date } = stockDate.parse(req.query);
    const saleDate = new Date(`${date}T00:00:00.000Z`);
    const products = await db.product.findMany({ where: { category: 'OFFAL', active: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, unitLabel: true } });
    const rows = await db.offalDailyStock.findMany({ where: { saleDate } });
    const result = products.map((product) => { const row = rows.find((item) => item.productId === product.id); return { productId: product.id, name: product.name, unitLabel: product.unitLabel, allocated: row?.allocated ?? null, sold: row?.sold ?? 0, remaining: row ? Math.max(0, row.allocated - row.sold) : null, status: !row ? 'UNAVAILABLE' : row.allocated - row.sold > 0 ? 'AVAILABLE' : 'SOLD_OUT', lastUpdatedAt: row?.updatedAt ?? null }; });
    res.json({ data: { saleDate: date, products: result, window: saleWindow(await serverNow(db)) } });
  });
  router.get('/stock/audit', auth.authenticate, auth.admin, async (req, res) => {
    const { date } = stockDate.parse(req.query); const audits = await db.offalStockAudit.findMany({ where: { saleDate: new Date(`${date}T00:00:00.000Z`) }, include: { product: { select: { name: true } }, actor: { select: { name: true, phone: true } } }, orderBy: { createdAt: 'desc' }, take: 200 });
    res.json({ data: audits });
  });
  router.get('/overview', async (_req, res) => {
    const now = await serverNow(db);
    const window = saleWindow(now);
    res.set('Cache-Control', 'no-store');
    if (!window.open) return res.json({ data: { serverNow: now, saleDate: window.date.toISOString().slice(0, 10), open: false, opensAt: window.nextOpen, closesAt: null, products: [] } });
    const products = await db.product.findMany({ where: { category: 'OFFAL', active: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }], select: { id: true, name: true, imageUrl: true, unitLabel: true, pricePaise: true, customizationOptions: true, customizationRequired: true, specialRequestEnabled: true } });
    const ids = products.map((p) => p.id);
    const orderWhere = { kind: 'OFFAL', status: { in: ['PLACED', 'DELIVERED'] }, createdAt: { gte: window.start, lte: now } };
    const [stock, lines, reservations] = await Promise.all([
      db.offalDailyStock.findMany({ where: { saleDate: window.date, productId: { in: ids } } }),
      db.orderItem.findMany({ where: { productId: { in: ids }, order: orderWhere }, select: { productId: true, quantity: true, order: { select: { id: true, createdAt: true } } } }),
      db.stockReservation.findMany({ where: { saleDate: window.date, productId: { in: ids }, expiresAt: { gt: now }, checkout: { status: { in: ['INITIALIZING', 'PENDING'] } } }, select: { productId: true, quantity: true } }),
    ]);
    const counts = new Map();
    for (const line of lines) {
      const value = counts.get(line.productId) || { orderCount: 0, unitsSold: 0, recentUnits: 0, lastOrderedAt: null };
      value.orderCount += 1;
      value.unitsSold += line.quantity;
      if (line.order.createdAt.getTime() > now.getTime() - 15 * 60 * 1000) value.recentUnits += line.quantity;
      if (!value.lastOrderedAt || value.lastOrderedAt < line.order.createdAt) value.lastOrderedAt = line.order.createdAt;
      counts.set(line.productId, value);
    }
    const items = products.map((product) => {
      const record = stock.find((s) => s.productId === product.id);
      const remaining = record ? Math.max(0, record.allocated - record.sold - reservations.filter((r) => r.productId === product.id).reduce((sum, r) => sum + r.quantity, 0)) : null;
      return { ...product, status: record ? (remaining > 0 ? 'AVAILABLE' : 'SOLD_OUT') : 'UNAVAILABLE', remaining, activity: counts.get(product.id) || { orderCount: 0, unitsSold: 0, recentUnits: 0, lastOrderedAt: null } };
    });
    const best = (field) => [...items].filter((p) => p.activity[field] > 0).sort((a, b) => b.activity[field] - a.activity[field] || a.id.localeCompare(b.id))[0]?.id || null;
    res.json({ data: { serverNow: now, saleDate: window.date.toISOString().slice(0, 10), open: true, opensAt: window.start, closesAt: window.end, products: items, mostOrderedProductId: best('orderCount'), fastestSellingProductId: best('recentUnits'), fastestSellingWindowMinutes: 15 } });
  });
  // The future admin client can configure quantities; do not publish an unauthenticated setter.
  router.put('/stock', auth.authenticate, auth.admin, async (req, res) => {
    const input = stockInput.parse(req.body);
    const date = new Date(`${input.saleDate}T00:00:00.000Z`);
    if (date.toISOString().slice(0, 10) !== input.saleDate) throw new ApiError(400, 'INVALID_DATE', 'Invalid sale date.');
    const now = await serverNow(db);
    if (indiaDay(now).getTime() !== date.getTime() || (!offalTestMode && (now < new Date(date.getTime() + (60 - 330) * 60 * 1000) || now >= new Date(date.getTime() + (9 * 60 - 330) * 60 * 1000)))) throw new ApiError(409, 'STOCK_UPLOAD_CLOSED', 'Today’s offal stock can be uploaded from 1:00 AM until 9:00 AM India time.');
    if (date < indiaDay(now)) throw new ApiError(400, 'PAST_DATE', 'Stock cannot be set for a past date.');
    const product = await db.product.findUnique({ where: { id: input.productId } });
    if (!product || product.category !== 'OFFAL' || product.unit !== 'PIECE') throw new ApiError(400, 'INVALID_PRODUCT', 'Select an offal product sold by piece.');
    const result = await db.$transaction(async (tx) => {
      // Serialize admin edits and successful orders for the same sale day.
      await lockStock(tx, input.productId, input.saleDate);
      const reserved = await reservedPieces(tx, input.productId, input.saleDate);
      const existing = await tx.offalDailyStock.findUnique({ where: { productId_saleDate: { productId: input.productId, saleDate: date } } });
      if (existing && input.allocated < existing.sold + reserved) throw new ApiError(409, 'BELOW_SOLD', 'Daily quantity cannot be lower than the quantity already ordered or reserved.');
      const result = await tx.offalDailyStock.upsert({ where: { productId_saleDate: { productId: input.productId, saleDate: date } }, update: { allocated: input.allocated }, create: { productId: input.productId, saleDate: date, allocated: input.allocated } });
      await tx.offalStockAudit.create({ data: { productId: input.productId, saleDate: date, allocatedBefore: existing?.allocated ?? 0, allocatedAfter: input.allocated, actorId: req.user.id } });
      return result;
    });
    res.json({ data: result });
  });
  router.post('/stock/bulk', auth.authenticate, auth.admin, async (req, res) => {
    const input = z.object({ saleDate: z.iso.date(), items: z.array(z.object({ productId: z.uuid(), allocated: z.number().int().min(0).max(1000000) })).min(1).max(200) }).parse(req.body);
    const date = new Date(`${input.saleDate}T00:00:00.000Z`); const now = await serverNow(db);
    if (indiaDay(now).getTime() !== date.getTime() || (!offalTestMode && (now < new Date(date.getTime() + (60 - 330) * 60 * 1000) || now >= new Date(date.getTime() + (9 * 60 - 330) * 60 * 1000)))) throw new ApiError(409, 'STOCK_UPLOAD_CLOSED', 'Today’s offal stock can be uploaded from 1:00 AM until 9:00 AM India time.');
    const result = await db.$transaction(async (tx) => { const saved = []; for (const item of input.items) { await lockStock(tx, item.productId, input.saleDate); const product = await tx.product.findUnique({ where: { id: item.productId } }); if (!product || product.category !== 'OFFAL' || product.unit !== 'PIECE') throw new ApiError(400, 'INVALID_PRODUCT', 'Every item must be an offal product sold by piece.'); const existing = await tx.offalDailyStock.findUnique({ where: { productId_saleDate: { productId: item.productId, saleDate: date } } }); const reserved = await reservedPieces(tx, item.productId, input.saleDate); if (item.allocated < (existing?.sold ?? 0) + reserved) throw new ApiError(409, 'BELOW_SOLD', `${product.name} cannot be reduced below sold or reserved pieces.`); const stock = await tx.offalDailyStock.upsert({ where: { productId_saleDate: { productId: item.productId, saleDate: date } }, update: { allocated: item.allocated }, create: { productId: item.productId, saleDate: date, allocated: item.allocated } }); await tx.offalStockAudit.create({ data: { productId: item.productId, saleDate: date, allocatedBefore: existing?.allocated ?? 0, allocatedAfter: item.allocated, actorId: req.user.id } }); saved.push(stock); } return saved; });
    res.json({ data: result });
  });
  return router;
}
