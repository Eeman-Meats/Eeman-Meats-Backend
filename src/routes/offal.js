import { Router } from 'express';
import { z } from 'zod';
import { ApiError } from '../lib/errors.js';
import { reservedPieces, lockStock } from '../lib/reservations.js';
import { saleWindow, serverNow, indiaDay } from '../lib/time.js';

const stockInput = z.object({ productId: z.uuid(), saleDate: z.iso.date(), allocated: z.number().int().min(0).max(1000000) }).strict();

export function offalRoutes(db, auth) {
  const router = Router();
  router.get('/overview', async (_req, res) => {
    const now = await serverNow(db);
    const window = saleWindow(now);
    res.set('Cache-Control', 'no-store');
    if (!window.open) return res.json({ data: { serverNow: now, saleDate: window.date.toISOString().slice(0, 10), open: false, opensAt: window.nextOpen, closesAt: null, products: [] } });
    const products = await db.product.findMany({ where: { category: 'OFFAL', active: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }], select: { id: true, name: true, imageUrl: true, unitLabel: true, pricePaise: true, breedSource: true } });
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
    const categoryTotals = Object.values(items.reduce((groups, item) => {
      const key = item.breedSource || 'UNASSIGNED';
      const group = groups[key] || { breedSource: key, remaining: 0, availableSkus: 0, soldOutSkus: 0, unavailableSkus: 0 };
      if (item.remaining != null) group.remaining += item.remaining;
      if (item.status === 'AVAILABLE') group.availableSkus += 1;
      else if (item.status === 'SOLD_OUT') group.soldOutSkus += 1;
      else group.unavailableSkus += 1;
      groups[key] = group;
      return groups;
    }, {}));
    res.json({ data: { serverNow: now, saleDate: window.date.toISOString().slice(0, 10), open: true, opensAt: window.start, closesAt: window.end, products: items, categoryTotals, mostOrderedProductId: best('orderCount'), fastestSellingProductId: best('recentUnits'), fastestSellingWindowMinutes: 15 } });
  });
  // The future admin client can configure quantities; do not publish an unauthenticated setter.
  router.put('/stock', auth.authenticate, auth.admin, async (req, res) => {
    const input = stockInput.parse(req.body);
    const date = new Date(`${input.saleDate}T00:00:00.000Z`);
    if (date.toISOString().slice(0, 10) !== input.saleDate) throw new ApiError(400, 'INVALID_DATE', 'Invalid sale date.');
    const now = await serverNow(db);
    if (indiaDay(now).getTime() !== date.getTime() || now < new Date(date.getTime() + (60 - 330) * 60 * 1000) || now >= new Date(date.getTime() + (9 * 60 - 330) * 60 * 1000)) throw new ApiError(409, 'STOCK_UPLOAD_CLOSED', 'Today’s offal stock can be uploaded from 1:00 AM until 9:00 AM India time.');
    if (date < indiaDay(now)) throw new ApiError(400, 'PAST_DATE', 'Stock cannot be set for a past date.');
    const product = await db.product.findUnique({ where: { id: input.productId } });
    if (!product || product.category !== 'OFFAL' || product.unit !== 'PIECE') throw new ApiError(400, 'INVALID_PRODUCT', 'Select an offal product sold by piece.');
    const result = await db.$transaction(async (tx) => {
      // Serialize admin edits and successful orders for the same sale day.
      await lockStock(tx, input.productId, input.saleDate);
      const reserved = await reservedPieces(tx, input.productId, input.saleDate);
      const existing = await tx.offalDailyStock.findUnique({ where: { productId_saleDate: { productId: input.productId, saleDate: date } } });
      if (existing && input.allocated < existing.sold + reserved) throw new ApiError(409, 'BELOW_SOLD', 'Daily quantity cannot be lower than the quantity already ordered or reserved.');
      return tx.offalDailyStock.upsert({ where: { productId_saleDate: { productId: input.productId, saleDate: date } }, update: { allocated: input.allocated }, create: { productId: input.productId, saleDate: date, allocated: input.allocated } });
    });
    res.json({ data: result });
  });
  return router;
}
