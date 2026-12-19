import 'dotenv/config';
import { createDb } from '../src/lib/db.js';
import { normalizePhone } from '../src/routes/auth.js';

const phoneArg = process.argv[2];
if (!process.env.DATABASE_URL || !phoneArg || process.argv.length !== 3) {
  console.error('Usage: node scripts/promote-admin.js <registered-phone>');
  process.exit(1);
}
let db;
try {
  const phone = normalizePhone(phoneArg);
  db = createDb(process.env.DATABASE_URL);
  const result = await db.user.updateMany({ where: { phone, isActive: true }, data: { role: 'ADMIN' } });
  if (result.count !== 1) throw new Error('No active registered customer found for that phone.');
  console.log('Administrator access enabled for the registered account.');
} catch (error) {
  console.error('Could not update administrator:', error instanceof Error ? error.message.split('\n')[0] : 'Unknown error');
  process.exitCode = 1;
} finally { await db?.$disconnect(); }
