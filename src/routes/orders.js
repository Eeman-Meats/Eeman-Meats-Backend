import { createHash } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { ApiError } from '../lib/errors.js';
import { reservedPieces, lockStock } from '../lib/reservations.js';
import { deliveryDate, indiaDay, saleWindow, serverNow, offalTestMode } from '../lib/time.js';

const inputSchema = z.object({
  addressId: z.uuid(),
  items: z.array(z.object({ productId: z.uuid(), quantity: z.number().int().min(1).max(100), note: z.string().trim().max(500).optional(), customizationOption: z.string().trim().max(40).optional() }).strict()).min(1).max(50),
  paymentMethod: z.literal('CASH_ON_DELIVERY'),
  note: z.string().trim().max(500).optional(),
}).strict().refine((body) => new Set(body.items.map((i) => i.productId)).size === body.items.length, { message: 'Each product may occur only once.' });

const orderStatuses = ['PLACED', 'CONFIRMED', 'PACKING', 'READY_FOR_DELIVERY', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED'];
const adminOrderQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(10000).default(0),
  kind: z.enum(['REGULAR', 'OFFAL']).optional(),
  status: z.enum(orderStatuses).optional(),
  deliveryDate: z.iso.date().optional(),
  paymentMethod: z.enum(['CASH_ON_DELIVERY', 'RAZORPAY']).optional(),
  paymentStatus: z.enum(['UNPAID', 'PENDING', 'PAID', 'REFUND_REQUIRED', 'REFUNDED']).optional(),
  search: z.string().trim().max(120).optional(),
});
const transitions = {
  PLACED: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['PACKING', 'CANCELLED'],
  PACKING: ['READY_FOR_DELIVERY'],
  READY_FOR_DELIVERY: ['OUT_FOR_DELIVERY'],
  OUT_FOR_DELIVERY: ['DELIVERED'],
  DELIVERED: [],
  CANCELLED: [],
};
function paymentStatus(status, method) {
  if (method === 'CASH_ON_DELIVERY') return 'UNPAID';
  if (status === 'CONFIRMED') return 'PAID';
  return status || 'PENDING';
}

function hashRequest(input) {
  return createHash('sha256').update(JSON.stringify({ addressId: input.addressId, paymentMethod: input.paymentMethod, note: input.note || '', items: [...input.items].sort((a, b) => a.productId.localeCompare(b.productId)) })).digest('hex');
}
function replay(order, hash) {
  if (order.requestHash !== hash) throw new ApiError(409, 'IDEMPOTENCY_MISMATCH', 'This idempotency key was already used for a different order.');
  const { requestHash: _, ...safe } = order;
  return safe;
}

export function orderRoutes(db, auth, config) {
  const router = Router();
  router.use(auth.authenticate);
  router.get('/admin-deliveries', auth.admin, async (req, res) => {
    const query = z.object({ date: z.iso.date().optional(), kind: z.enum(['REGULAR', 'OFFAL']).optional() }).parse(req.query);
    const date = query.date ? new Date(`${query.date}T00:00:00.000Z`) : indiaDay(await serverNow(db));
    const orders = await db.order.findMany({ where: { deliveryDate: date, ...(query.kind && { kind: query.kind }) }, select: { id: true, kind: true, status: true, deliveryDate: true, addressSnapshot: true, totalPaise: true, deliveryPaise: true, paymentMethod: true, items: { select: { productName: true, quantity: true, unitLabel: true, customizationOption: true, note: true } } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    const counts = { delivered: 0, pending: 0, cancelled: 0 };
    for (const order of orders) { if (order.status === 'DELIVERED') counts.delivered++; else if (order.status === 'CANCELLED') counts.cancelled++; else counts.pending++; }
    res.json({ data: { date: date.toISOString().slice(0, 10), window: '10:00 AM–12:00 PM', counts, totalPaise: orders.filter((o) => o.status !== 'CANCELLED').reduce((sum, o) => sum + o.totalPaise, 0), orders } });
  });
  router.get('/', async (req, res) => {
    const query = z.object({ limit: z.coerce.number().int().min(1).max(100).default(30), offset: z.coerce.number().int().min(0).max(10000).default(0) }).parse(req.query);
    const orders = await db.order.findMany({ where: { userId: req.user.id }, include: { items: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: query.limit, skip: query.offset });
    res.json({ data: orders.map(({ requestHash, ...order }) => order) });
  });
  router.get('/admin', auth.admin, async (req, res) => {
    const query = adminOrderQuery.parse(req.query);
    const where = {
      ...(query.kind && { kind: query.kind }),
      ...(query.status && { status: query.status }),
      ...(query.paymentMethod && { paymentMethod: query.paymentMethod }),
      ...(query.deliveryDate && { deliveryDate: new Date(`${query.deliveryDate}T00:00:00.000Z`) }),
      ...(query.search ? (z.uuid().safeParse(query.search).success ? { id: query.search } : { user: { phone: { contains: query.search } } }) : {}),
    };
    const [orders, total] = await Promise.all([
      db.order.findMany({ where, include: { items: true, user: { select: { name: true, phone: true } } }, orderBy: [{ deliveryDate: 'asc' }, { createdAt: 'asc' }], take: query.limit, skip: query.offset }),
      db.order.count({ where }),
    ]);
    const checkouts = await db.paymentCheckout.findMany({ where: { orderId: { in: orders.map((order) => order.id) } }, select: { orderId: true, status: true } });
    const paymentByOrder = new Map(checkouts.map((checkout) => [checkout.orderId, checkout.status]));
    const data = orders.map(({ requestHash, user, ...order }) => ({ ...order, customer: user, paymentStatus: paymentStatus(paymentByOrder.get(order.id), order.paymentMethod) })).filter((order) => !query.paymentStatus || order.paymentStatus === query.paymentStatus);
    res.json({ data, pagination: { total, limit: query.limit, offset: query.offset } });
  });
  router.get('/admin/:id', auth.admin, async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const order = await db.order.findUnique({ where: { id }, include: { items: true, user: { select: { name: true, phone: true } } } });
    if (!order) throw new ApiError(404, 'NOT_FOUND', 'Order not found.');
    const checkout = await db.paymentCheckout.findUnique({ where: { orderId: id }, select: { status: true, razorpayOrderId: true, paymentId: true, refundId: true } });
    const { requestHash: _, user, ...safe } = order;
    res.json({ data: { ...safe, customer: user, payment: checkout ? { ...checkout, paymentStatus: paymentStatus(checkout.status, order.paymentMethod) } : { paymentStatus: paymentStatus(undefined, order.paymentMethod) } } });
  });
  router.patch('/admin/:id/status', auth.admin, async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const { status } = z.object({ status: z.enum(orderStatuses) }).parse(req.body);
    const order = await db.order.findUnique({ where: { id }, select: { id: true, status: true } });
    if (!order) throw new ApiError(404, 'NOT_FOUND', 'Order not found.');
    if (!transitions[order.status].includes(status)) throw new ApiError(409, 'INVALID_STATUS_TRANSITION', `Cannot move an order from ${order.status} to ${status}.`);
    const updated = await db.$transaction(async (tx) => { const changed = await tx.order.updateMany({ where: { id, status: order.status }, data: { status } }); if (!changed.count) throw new ApiError(409, 'ORDER_CHANGED', 'Order status changed. Refresh and try again.'); await tx.adminAudit.create({ data: { actorId: req.user.id, action: 'ORDER_STATUS_CHANGED', targetId: id, before: { status: order.status }, after: { status } } }); return tx.order.findUniqueOrThrow({ where: { id }, include: { items: true } }); });
    const { requestHash: _, ...safe } = updated;
    res.json({ data: safe });
  });
  router.get('/:id', async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const order = await db.order.findFirst({ where: { id, userId: req.user.id }, include: { items: true } });
    if (!order) throw new ApiError(404, 'NOT_FOUND', 'Order not found.');
    const { requestHash, ...safe } = order;
    res.json({ data: safe });
  });
  router.post('/', async (req, res) => {
    const input = inputSchema.parse(req.body);
    const key = z.string().trim().min(8).max(100).parse(req.get('Idempotency-Key'));
    const requestHash = hashRequest(input);
    const findExisting = () => db.order.findUnique({ where: { userId_idempotencyKey: { userId: req.user.id, idempotencyKey: key } }, include: { items: true } });
    const previous = await findExisting();
    if (previous) return res.status(200).json({ data: replay(previous, requestHash), replayed: true });
    try {
      const result = await db.$transaction(async (tx) => {
        const now = await serverNow(tx);
        const address = await tx.address.findFirst({ where: { id: input.addressId, userId: req.user.id } });
        if (!address) throw new ApiError(400, 'INVALID_ADDRESS', 'Select one of your saved delivery addresses.');
        const products = await tx.product.findMany({ where: { id: { in: input.items.map((i) => i.productId) }, active: true } });
        if (products.length !== input.items.length) throw new ApiError(409, 'PRODUCT_UNAVAILABLE', 'One or more products are unavailable.');
        const hasOffal = products.some((p) => p.category === 'OFFAL');
        if (hasOffal && products.some((p) => p.category !== 'OFFAL')) throw new ApiError(400, 'MIXED_CART', 'Offal and regular products must be ordered separately.');
        const kind = hasOffal ? 'OFFAL' : 'REGULAR';
        const window = saleWindow(now);
        if (hasOffal && !window.open) throw new ApiError(409, 'OFFAL_CLOSED', 'Offal orders are open from 6:00 AM until 9:00 AM India time.');
        const byId = new Map(products.map((p) => [p.id, p]));
        const lines = [...input.items].sort((a, b) => a.productId.localeCompare(b.productId)).map((item) => {
          const p = byId.get(item.productId);
          if (item.customizationOption && (!p.customizationOptions.includes(item.customizationOption))) throw new ApiError(400, 'INVALID_CUSTOMIZATION', `${p.name} does not support that option.`);
          if (p.customizationOptions.length && p.customizationRequired && !item.customizationOption) throw new ApiError(400, 'CUSTOMIZATION_REQUIRED', `${p.name} requires a valid selection.`);
          if (!p.customizationOptions.length && item.customizationOption) throw new ApiError(400, 'INVALID_CUSTOMIZATION', `${p.name} does not support customization.`);
          if (p.category === 'OFFAL' && p.unit !== 'PIECE') throw new ApiError(409, 'INVALID_PRODUCT', 'Offal must be sold by piece.');
          return { productId: p.id, productName: p.name, unitLabel: p.unitLabel, unitPricePaise: p.pricePaise, quantity: item.quantity, lineTotalPaise: p.pricePaise * item.quantity, note: item.note || null, customizationOption: item.customizationOption || null };
        });
        const subtotalPaise = lines.reduce((sum, line) => sum + line.lineTotalPaise, 0);
        const settings = await tx.storeSettings.findUniqueOrThrow({ where: { id: 1 } });
        const deliveryPaise = subtotalPaise >= settings.freeDeliveryThresholdPaise ? 0 : settings.deliveryFeePaise;
        const totalPaise = subtotalPaise + deliveryPaise;
        if (!Number.isSafeInteger(totalPaise) || totalPaise > 2147483647) throw new ApiError(400, 'TOTAL_TOO_LARGE', 'Order total exceeds the supported amount.');
        if (hasOffal) {
          for (const line of lines) {
            const dateKey = window.date.toISOString().slice(0, 10);
            await lockStock(tx, line.productId, dateKey);
            const reserved = await reservedPieces(tx, line.productId, dateKey);
            const stockNow = await serverNow(tx);
            const updated = await tx.$queryRaw`
              UPDATE "eeman_api"."OffalDailyStock"
              SET "sold" = "sold" + ${line.quantity}, "updatedAt" = ${stockNow}
              WHERE "productId" = ${line.productId}::uuid AND "saleDate" = ${dateKey}::date
                AND "sold" + ${line.quantity} + ${reserved} <= "allocated"
                AND (${stockNow} AT TIME ZONE 'Asia/Kolkata')::date = ${dateKey}::date
                AND (${offalTestMode} OR ((${stockNow} AT TIME ZONE 'Asia/Kolkata')::time >= TIME '06:00'
                AND (${stockNow} AT TIME ZONE 'Asia/Kolkata')::time < TIME '09:00'))
              RETURNING "id"`;
            if (!updated.length) {
              const current = await serverNow(tx);
              if (!saleWindow(current).open || saleWindow(current).date.getTime() !== window.date.getTime()) throw new ApiError(409, 'OFFAL_CLOSED', 'Offal ordering has closed.');
              throw new ApiError(409, 'INSUFFICIENT_STOCK', 'Offal stock changed or is unavailable. Please refresh your cart.');
            }
          }
          const current = await serverNow(tx);
          if (!saleWindow(current).open || saleWindow(current).date.getTime() !== window.date.getTime()) throw new ApiError(409, 'OFFAL_CLOSED', 'Offal ordering has closed.');
        }
        // Determine the delivery day at placement time, including transactions that cross midnight.
        const placedAt = await serverNow(tx);
        if (hasOffal && (!saleWindow(placedAt).open || saleWindow(placedAt).date.getTime() !== window.date.getTime())) throw new ApiError(409, 'OFFAL_CLOSED', 'Offal ordering has closed.');
        return tx.order.create({ data: {
          userId: req.user.id, createdAt: placedAt, kind, paymentMethod: input.paymentMethod, note: input.note || null,
          addressSnapshot: { label: address.label, recipient: address.recipient, phone: address.phone, line1: address.line1, line2: address.line2, city: address.city, postalCode: address.postalCode, instructions: address.instructions },
          deliveryDate: deliveryDate(placedAt, kind), subtotalPaise, deliveryPaise, totalPaise, idempotencyKey: key, requestHash,
          items: { create: lines },
        }, include: { items: true } });
      });
      const { requestHash: _, ...safe } = result;
      return res.status(201).json({ data: safe, replayed: false });
    } catch (err) {
      const existing = await findExisting();
      if (existing) return res.status(200).json({ data: replay(existing, requestHash), replayed: true });
      throw err;
    }
  });
  return router;
}
