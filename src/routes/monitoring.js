import { Router } from 'express';
import { z } from 'zod';
import { ApiError } from '../lib/errors.js';

export function monitoringRoutes(db, auth) {
  const router = Router();
  router.use(auth.authenticate, auth.admin);
  router.get('/customers', async (req, res) => {
    const { search, offset, limit } = z.object({ search: z.string().trim().max(120).default(''), offset: z.coerce.number().int().min(0).default(0), limit: z.coerce.number().int().min(1).max(100).default(25) }).parse(req.query);
    const where = { role: 'CUSTOMER', ...(search && { OR: [{ name: { contains: search, mode: 'insensitive' } }, { phone: { contains: search } }] }) };
    const [items, total] = await Promise.all([db.user.findMany({ where, select: { id: true, name: true, phone: true, email: true, isActive: true, createdAt: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: offset, take: limit }), db.user.count({ where })]);
    res.json({ data: { items, total, offset, limit } });
  });
  router.get('/customers/:id', async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const customer = await db.user.findFirst({ where: { id, role: 'CUSTOMER' }, select: { id: true, name: true, phone: true, email: true, isActive: true, createdAt: true, addresses: { select: { id: true, label: true, recipient: true, phone: true, line1: true, line2: true, city: true, postalCode: true, isDefault: true } } } });
    if (!customer) throw new ApiError(404, 'NOT_FOUND', 'Customer not found.');
    res.json({ data: customer });
  });
  router.get('/customers/:id/orders', async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const { offset, limit } = z.object({ offset: z.coerce.number().int().min(0).default(0), limit: z.coerce.number().int().min(1).max(100).default(25) }).parse(req.query);
    const where = { userId: id, user: { role: 'CUSTOMER' } };
    const [items, total] = await Promise.all([db.order.findMany({ where, select: { id: true, kind: true, status: true, deliveryDate: true, totalPaise: true, paymentMethod: true, createdAt: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: offset, take: limit }), db.order.count({ where })]);
    res.json({ data: { items, total, offset, limit } });
  });
  router.get('/failures', async (req, res) => {
    const { offset, limit } = z.object({ offset: z.coerce.number().int().min(0).default(0), limit: z.coerce.number().int().min(1).max(100).default(25) }).parse(req.query);
    const [items, total] = await Promise.all([db.paymentFailure.findMany({ select: { id: true, paymentId: true, errorCode: true, createdAt: true, checkout: { select: { id: true, kind: true, status: true, amountPaise: true, orderId: true } } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: offset, take: limit }), db.paymentFailure.count()]);
    res.json({ data: { items, total, offset, limit } });
  });
  router.get('/payments', async (req, res) => {
    const { view, offset, limit } = z.object({ view: z.enum(['ALL', 'REFUNDS', 'EXPIRED']).default('ALL'), offset: z.coerce.number().int().min(0).default(0), limit: z.coerce.number().int().min(1).max(100).default(25) }).parse(req.query);
    const where = view === 'REFUNDS' ? { status: { in: ['REFUND_REQUIRED', 'REFUND_PENDING', 'REFUNDED'] } } : view === 'EXPIRED' ? { kind: 'OFFAL', status: { in: ['INITIALIZING', 'PENDING'] }, expiresAt: { lte: new Date() } } : {};
    const [items, total] = await Promise.all([db.paymentCheckout.findMany({ where, select: { id: true, userId: true, kind: true, status: true, amountPaise: true, deliveryDate: true, expiresAt: true, razorpayOrderId: true, paymentId: true, refundId: true, orderId: true, createdAt: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: offset, take: limit }), db.paymentCheckout.count({ where })]);
    res.json({ data: { items, total, offset, limit } });
  });
  router.get('/cod', async (req, res) => {
    const { offset, limit } = z.object({ offset: z.coerce.number().int().min(0).default(0), limit: z.coerce.number().int().min(1).max(100).default(25) }).parse(req.query);
    const where = { paymentMethod: 'CASH_ON_DELIVERY' };
    const [items, total] = await Promise.all([db.order.findMany({ where, select: { id: true, kind: true, status: true, totalPaise: true, deliveryDate: true, createdAt: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: offset, take: limit }), db.order.count({ where })]);
    res.json({ data: { items, total, offset, limit } });
  });
  return router;
}
