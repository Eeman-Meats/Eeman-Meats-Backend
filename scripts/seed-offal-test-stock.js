import 'dotenv/config';
import { createDb } from '../src/lib/db.js';
import { indiaDay, serverNow } from '../src/lib/time.js';

const db = createDb(process.env.DATABASE_URL);

try {
  const now = await serverNow(db);
  const saleDate = indiaDay(now);
  const products = await db.product.findMany({ where: { category: 'OFFAL', active: true }, select: { id: true, name: true } });
  for (const [index, product] of products.entries()) {
    const existing = await db.offalDailyStock.findUnique({ where: { productId_saleDate: { productId: product.id, saleDate } } });
    const allocated = Math.max(existing?.sold ?? 0, 12 + ((index * 7) % 19));
    await db.offalDailyStock.upsert({
      where: { productId_saleDate: { productId: product.id, saleDate } },
      update: { allocated },
      create: { productId: product.id, saleDate, allocated },
    });
    console.log(`${product.name}: ${allocated} pieces`);
  }
  console.log(`Seeded ${products.length} offal stocks for ${saleDate.toISOString().slice(0, 10)}.`);
} finally {
  await db.$disconnect();
}
