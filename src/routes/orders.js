import { createHash } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { ApiError } from '../lib/errors.js';
import { reservedPieces, lockStock } from '../lib/reservations.js';
import { deliveryDate, saleWindow, serverNow, offalTestMode } from '../lib/time.js';

const inputSchema = z.object({
  addressId: z.uuid(),
  items: z.array(z.object({ productId: z.uuid(), quantity: z.number().int().min(1).max(100), note: z.string().trim().max(500).optional(), customizationOption: z.string().trim().max(40).optional() }).strict()).min(1).max(50),
  paymentMethod: z.literal('CASH_ON_DELIVERY'),
  note: z.string().trim().max(500).optional(),
}).strict().refine((body) => new Set(body.items.map((i) => i.productId)).size === body.items.length, { message: 'Each product may occur only once.' });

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
  router.get('/', async (req, res) => {
    const query = z.object({ limit: z.coerce.number().int().min(1).max(100).default(30), offset: z.coerce.number().int().min(0).max(10000).default(0) }).parse(req.query);
    const orders = await db.order.findMany({ where: { userId: req.user.id }, include: { items: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: query.limit, skip: query.offset });
    res.json({ data: orders.map(({ requestHash, ...order }) => order) });
  });
  router.get('/admin', auth.admin, async (req, res) => {
    const query = z.object({ limit: z.coerce.number().int().min(1).max(100).default(50), offset: z.coerce.number().int().min(0).max(10000).default(0), status: z.enum(['PLACED', 'CANCELLED', 'DELIVERED']).optional(), deliveryDate: z.iso.date().optional() }).parse(req.query);
    const where = {
      ...(query.status && { status: query.status }),
      ...(query.deliveryDate && { deliveryDate: new Date(`${query.deliveryDate}T00:00:00.000Z`) }),
    };
    const [orders, total] = await Promise.all([
      db.order.findMany({ where, include: { items: true }, orderBy: [{ deliveryDate: 'asc' }, { createdAt: 'asc' }], take: query.limit, skip: query.offset }),
      db.order.count({ where }),
    ]);
    res.json({ data: orders.map(({ requestHash, ...order }) => order), pagination: { total, limit: query.limit, offset: query.offset } });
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
