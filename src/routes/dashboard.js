import { Router } from 'express';
import { z } from 'zod';
import { indiaDay, serverNow } from '../lib/time.js';

const OFFSET = 330 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;
const dateOnly = z.iso.date();

function utcStart(date) { return new Date(Date.parse(`${date}T00:00:00.000Z`) - OFFSET); }
function isoDate(value) { return value.toISOString().slice(0, 10); }
function dateRange(query, now) {
  const today = indiaDay(now);
  const defaultTo = isoDate(today);
  const defaultFrom = isoDate(new Date(today.getTime() - 6 * DAY));
  const from = query.from || defaultFrom;
  const to = query.to || defaultTo;
  const fromDate = utcStart(from);
  const toDate = new Date(utcStart(to).getTime() + DAY);
  if (fromDate >= toDate) throw new z.ZodError([]);
  return { from, to, fromDate, toDate, today };
}

export function dashboardRoutes(db, auth) {
  const router = Router();
  router.get('/', auth.authenticate, auth.admin, async (req, res) => {
    const query = z.object({ from: dateOnly.optional(), to: dateOnly.optional() }).parse(req.query);
    const now = await serverNow(db);
    const range = dateRange(query, now);
    const tomorrow = new Date(range.today.getTime() + DAY);
    const [orders, products, stock] = await Promise.all([
      db.order.findMany({ where: { createdAt: { gte: range.fromDate, lt: range.toDate } }, include: { items: true }, orderBy: { createdAt: 'desc' } }),
      db.product.findMany({ select: { id: true, name: true, category: true, pricePaise: true, unitLabel: true } }),
      db.offalDailyStock.findMany({ where: { saleDate: range.today }, include: { product: { select: { id: true, name: true } } } }),
    ]);
    const productMap = new Map(products.map((product) => [product.id, product]));
    const validOrders = orders.filter((order) => order.status !== 'CANCELLED');
    const createdOn = (order) => isoDate(new Date(order.createdAt.getTime() + OFFSET));
    const todayKey = isoDate(range.today);
    const tomorrowKey = isoDate(tomorrow);
    const salesTrend = [];
    for (let cursor = new Date(Date.parse(`${range.from}T00:00:00.000Z`)); cursor <= new Date(Date.parse(`${range.to}T00:00:00.000Z`)); cursor = new Date(cursor.getTime() + DAY)) {
      const key = isoDate(cursor);
      const dayOrders = validOrders.filter((order) => createdOn(order) === key);
      salesTrend.push({ date: key, orders: dayOrders.length, revenuePaise: dayOrders.reduce((sum, order) => sum + order.totalPaise, 0) });
    }
    const statusCounts = Object.fromEntries(['PLACED', 'CONFIRMED', 'PACKING', 'READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED'].map((status) => [status, orders.filter((order) => order.status === status).length]));
    const categoryTotals = new Map();
    for (const order of validOrders) for (const item of order.items) {
      const category = productMap.get(item.productId)?.category || 'OTHER';
      const record = categoryTotals.get(category) || { category, units: 0, revenuePaise: 0 };
      record.units += item.quantity; record.revenuePaise += item.lineTotalPaise; categoryTotals.set(category, record);
    }
    const remaining = (item) => Math.max(0, item.allocated - item.sold);
    const offalStock = stock.map((item) => ({ productId: item.productId, name: item.product.name, allocated: item.allocated, sold: item.sold, remaining: remaining(item) }));
    const lowStock = offalStock.filter((item) => item.remaining <= 10).sort((a, b) => a.remaining - b.remaining);
    const recentOrders = orders.slice(0, 10).map((order) => ({ id: order.id, kind: order.kind, status: order.status, paymentMethod: order.paymentMethod, totalPaise: order.totalPaise, deliveryDate: order.deliveryDate, createdAt: order.createdAt, itemCount: order.items.reduce((sum, item) => sum + item.quantity, 0) }));
    res.json({ data: {
      range: { from: range.from, to: range.to },
      summary: {
        todayOrders: orders.filter((order) => createdOn(order) === todayKey).length,
        tomorrowRegularOrders: orders.filter((order) => order.kind === 'REGULAR' && isoDate(order.deliveryDate) === tomorrowKey).length,
        todayOffalOrders: orders.filter((order) => order.kind === 'OFFAL' && isoDate(order.deliveryDate) === todayKey).length,
        revenuePaise: validOrders.reduce((sum, order) => sum + order.totalPaise, 0),
        pendingOrders: orders.filter((order) => order.status !== 'DELIVERED' && order.status !== 'CANCELLED').length,
        lowStockProducts: lowStock.length,
      },
      salesTrend, statusCounts, categoryTotals: [...categoryTotals.values()].sort((a, b) => b.revenuePaise - a.revenuePaise), offalStock, lowStock, recentOrders,
    } });
  });
  return router;
}
