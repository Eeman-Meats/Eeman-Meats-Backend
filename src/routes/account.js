import { Router } from 'express';
import { z } from 'zod';
import { ApiError } from '../lib/errors.js';

const addressSchema = z.object({
  label: z.string().trim().min(1).max(60), icon: z.enum(['home', 'work', 'heart', 'pin']).optional(), recipient: z.string().trim().min(1).max(120), phone: z.string().trim().min(8).max(20),
  line1: z.string().trim().min(1).max(200), line2: z.string().trim().max(200).nullable().optional(),
  city: z.string().trim().min(1).max(100), postalCode: z.string().trim().min(3).max(12),
  instructions: z.string().trim().max(500).nullable().optional(), isDefault: z.boolean().optional(),
}).strict();
const settingsSchema = z.object({ language: z.string().trim().min(1).max(30).optional(), pushNotifications: z.boolean().optional(), orderNotifications: z.boolean().optional(), offers: z.boolean().optional(), reduceMotion: z.boolean().optional(), haptics: z.boolean().optional() }).strict();

export function accountRoutes(db, auth) {
  const router = Router();
  router.use(auth.authenticate);
  router.get('/me', (req, res) => res.json({ data: req.user }));
  router.patch('/me', async (req, res) => {
    const input = z.object({ name: z.string().trim().min(1).max(120) }).strict().parse(req.body);
    const user = await db.user.update({ where: { id: req.user.id }, data: input, select: { id: true, name: true, email: true, phone: true, role: true } });
    res.json({ data: user });
  });
  router.get('/addresses', async (req, res) => res.json({ data: await db.address.findMany({ where: { userId: req.user.id }, orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }] }) }));
  router.post('/addresses', async (req, res) => {
    const input = addressSchema.parse(req.body);
    const result = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${req.user.id + ':addresses'}, 0))::text AS locked`;
      const count = await tx.address.count({ where: { userId: req.user.id } });
      const isDefault = input.isDefault === true || count === 0;
      if (isDefault) await tx.address.updateMany({ where: { userId: req.user.id, isDefault: true }, data: { isDefault: false } });
      return tx.address.create({ data: { ...input, userId: req.user.id, isDefault } });
    });
    res.status(201).json({ data: result });
  });
  router.patch('/addresses/:id', async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const input = addressSchema.partial().parse(req.body);
    const result = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${req.user.id + ':addresses'}, 0))::text AS locked`;
      const existing = await tx.address.findFirst({ where: { id, userId: req.user.id } });
      if (!existing) throw new ApiError(404, 'NOT_FOUND', 'Address not found.');
      if (existing.isDefault && input.isDefault === false) throw new ApiError(400, 'DEFAULT_ADDRESS', 'Choose another default address first.');
      if (input.isDefault === true) await tx.address.updateMany({ where: { userId: req.user.id, isDefault: true }, data: { isDefault: false } });
      return tx.address.update({ where: { id }, data: input });
    });
    res.json({ data: result });
  });
  router.delete('/addresses/:id', async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${req.user.id + ':addresses'}, 0))::text AS locked`;
      const existing = await tx.address.findFirst({ where: { id, userId: req.user.id } });
      if (!existing) throw new ApiError(404, 'NOT_FOUND', 'Address not found.');
      await tx.address.delete({ where: { id } });
      if (existing.isDefault) {
        const next = await tx.address.findFirst({ where: { userId: req.user.id }, orderBy: { createdAt: 'asc' } });
        if (next) await tx.address.update({ where: { id: next.id }, data: { isDefault: true } });
      }
    });
    res.status(204).end();
  });
  router.get('/favorites', async (req, res) => {
    const favorites = await db.favorite.findMany({ where: { userId: req.user.id, product: { active: true } }, include: { product: true }, orderBy: { createdAt: 'desc' } });
    res.json({ data: favorites.map((f) => f.product) });
  });
  router.put('/favorites/:productId', async (req, res) => {
    const productId = z.uuid().parse(req.params.productId);
    const product = await db.product.findFirst({ where: { id: productId, active: true }, select: { id: true } });
    if (!product) throw new ApiError(404, 'NOT_FOUND', 'Product not found.');
    await db.favorite.upsert({ where: { userId_productId: { userId: req.user.id, productId } }, create: { userId: req.user.id, productId }, update: {} });
    res.status(204).end();
  });
  router.delete('/favorites/:productId', async (req, res) => {
    const productId = z.uuid().parse(req.params.productId);
    await db.favorite.deleteMany({ where: { userId: req.user.id, productId } });
    res.status(204).end();
  });
  router.get('/settings', async (req, res) => {
    const settings = await db.userSettings.upsert({ where: { userId: req.user.id }, create: { userId: req.user.id }, update: {} });
    res.json({ data: settings });
  });
  router.patch('/settings', async (req, res) => {
    const input = settingsSchema.parse(req.body);
    const settings = await db.userSettings.upsert({ where: { userId: req.user.id }, create: { userId: req.user.id, ...input }, update: input });
    res.json({ data: settings });
  });
  return router;
}
