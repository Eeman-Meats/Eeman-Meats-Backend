import { Router } from 'express';
import { z } from 'zod';

const inputSchema = z.object({ deliveryFeePaise: z.number().int().min(0).max(100000000), freeDeliveryThresholdPaise: z.number().int().min(1).max(100000000) }).strict();
export function settingsRoutes(db, auth) {
  const router = Router();
  router.get('/delivery', async (_req, res) => {
    const settings = await db.storeSettings.findUniqueOrThrow({ where: { id: 1 } });
    res.set('Cache-Control', 'no-store').json({ data: settings });
  });
  router.put('/delivery', auth.authenticate, auth.admin, async (req, res) => {
    const input = inputSchema.parse(req.body);
    const settings = await db.$transaction(async (tx) => { const before = await tx.storeSettings.findUniqueOrThrow({ where: { id: 1 } }); const after = await tx.storeSettings.update({ where: { id: 1 }, data: input }); await tx.adminAudit.create({ data: { actorId: req.user.id, action: 'DELIVERY_SETTINGS_UPDATED', targetId: '1', before: JSON.parse(JSON.stringify(before)), after: JSON.parse(JSON.stringify(after)) } }); return after; });
    res.json({ data: settings });
  });
  return router;
}
