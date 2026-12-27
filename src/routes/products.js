import { Router } from 'express';
import { z } from 'zod';
import { ApiError } from '../lib/errors.js';

const category = z.enum(['CHICKEN', 'MUTTON', 'LAMB', 'OFFAL']);
const breedSource = z.enum(['VELLADU', 'SEMBARI_AADU']);
const createProduct = z.object({
  name: z.string().trim().min(1).max(150),
  description: z.string().trim().max(5000),
  category,
  breedSource: breedSource.nullable().optional(),
  unit: z.enum(['PIECE', 'PACK']),
  unitLabel: z.string().trim().min(1).max(50),
  pricePaise: z.number().int().min(0).max(100000000),
  imageUrl: z.string().max(500).regex(/^(\/uploads\/[a-f0-9-]+\.(jpg|png|webp)|\/product-images\/[a-z0-9-]+\.jpg)$/).nullable().optional(),
  customizationOptions: z.array(z.string().trim().min(1).max(40)).max(10).optional(),
  customizationRequired: z.boolean().optional(),
  specialRequestEnabled: z.boolean().optional(),
  active: z.boolean().optional(),
}).strict().refine((p) => p.category !== 'OFFAL' || p.unit === 'PIECE', { message: 'Offal must be sold by piece.' });

export function productRoutes(db, auth) {
  const router = Router();
  const adminProductQuery = z.object({ category: category.optional(), active: z.enum(['true', 'false']).transform((value) => value === 'true').default('true'), search: z.string().trim().max(100).optional(), limit: z.coerce.number().int().min(1).max(100).default(50), offset: z.coerce.number().int().min(0).max(10000).default(0) });

  // Admin catalogue view includes inactive products so they can be restored.
  router.get('/admin', auth.authenticate, auth.admin, async (req, res) => {
    const query = adminProductQuery.parse(req.query);
    const where = { active: query.active, ...(query.category && { category: query.category }), ...(query.search && { name: { contains: query.search, mode: 'insensitive' } }) };
    const [items, total] = await Promise.all([
      db.product.findMany({ where, orderBy: [{ name: 'asc' }, { id: 'asc' }], take: query.limit, skip: query.offset }),
      db.product.count({ where }),
    ]);
    res.json({ data: items, pagination: { total, limit: query.limit, offset: query.offset } });
  });
  router.get('/', async (req, res) => {
    const query = z.object({ category: category.optional(), search: z.string().trim().max(100).optional(), limit: z.coerce.number().int().min(1).max(100).default(50), offset: z.coerce.number().int().min(0).max(10000).default(0) }).parse(req.query);
    const where = { active: true, ...(query.category && { category: query.category }), ...(query.search && { name: { contains: query.search, mode: 'insensitive' } }) };
    const [items, total] = await Promise.all([db.product.findMany({ where, orderBy: [{ name: 'asc' }, { id: 'asc' }], take: query.limit, skip: query.offset }), db.product.count({ where })]);
    res.json({ data: items, pagination: { total, limit: query.limit, offset: query.offset } });
  });
  router.get('/:id', async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const product = await db.product.findFirst({ where: { id, active: true } });
    if (!product) throw new ApiError(404, 'NOT_FOUND', 'Product not found.');
    res.json({ data: product });
  });
  router.post('/', auth.authenticate, auth.admin, async (req, res) => {
    const input = createProduct.parse(req.body);
    const product = await db.$transaction(async (tx) => { const product = await tx.product.create({ data: input }); await tx.adminAudit.create({ data: { actorId: req.user.id, action: 'PRODUCT_CREATED', targetId: product.id, after: JSON.parse(JSON.stringify(product)) } }); return product; });
    res.status(201).json({ data: product });
  });
  router.patch('/:id', auth.authenticate, auth.admin, async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const product = await db.$transaction(async (tx) => { const before = await tx.product.findUniqueOrThrow({ where: { id } }); const { id: ignoredId, createdAt, updatedAt, ...fields } = before; const input = createProduct.safeParse({ ...fields, ...req.body }); if (!input.success) throw input.error; const product = await tx.product.update({ where: { id }, data: input.data }); await tx.adminAudit.create({ data: { actorId: req.user.id, action: 'PRODUCT_UPDATED', targetId: id, before: JSON.parse(JSON.stringify(before)), after: JSON.parse(JSON.stringify(product)) } }); return product; });
    res.json({ data: product });
  });
  router.delete('/:id', auth.authenticate, auth.admin, async (req, res) => {
    const id = z.uuid().parse(req.params.id);
    const product = await db.$transaction(async (tx) => { const before = await tx.product.findUniqueOrThrow({ where: { id } }); const product = await tx.product.update({ where: { id }, data: { active: false } }); await tx.adminAudit.create({ data: { actorId: req.user.id, action: 'PRODUCT_DEACTIVATED', targetId: id, before: JSON.parse(JSON.stringify(before)), after: JSON.parse(JSON.stringify(product)) } }); return product; });
    res.json({ data: product });
  });
  return router;
}
