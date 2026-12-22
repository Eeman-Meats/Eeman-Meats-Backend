import { loadConfig } from './config.js';
import { createDb } from './lib/db.js';
import { attemptRefund } from './routes/payments.js';
import { createApp } from './app.js';
import { logger } from './lib/logger.js';
import { createOffalLive } from './lib/offal-live.js';

const config = loadConfig();
const db = createDb(config.databaseUrl);
await db.$connect();
const server = createApp(db, config).listen(config.port, () => logger.info('server.started', { port: config.port, environment: process.env.NODE_ENV || 'development' }));
const stopOffalLive = createOffalLive(server, db);
// Retry persisted refunds with the same provider idempotency key after failures/restarts.
let refundWorkerBusy = false;
const refundTimer = setInterval(async () => {
  if (refundWorkerBusy || !config.razorpayKeyId || !config.razorpayKeySecret || !config.razorpayWebhookSecret) return;
  refundWorkerBusy = true;
  try {
    const pending = await db.paymentCheckout.findMany({ where: { status: { in: ['REFUND_REQUIRED', 'REFUND_PENDING'] } }, take: 25, orderBy: { updatedAt: 'asc' } });
    for (const item of pending) { try { await attemptRefund(db, config, item.id); } catch (error) { logger.error('refund.reconciliation_failed', { checkoutId: item.id, error: error.message }); } }
  } catch (error) { logger.error('refund.reconciliation_query_failed', { error: error.message }); }
  finally { refundWorkerBusy = false; }
}, 60000);
refundTimer.unref();
let shuttingDown = false;
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(refundTimer);
  stopOffalLive();
  server.close(async () => { await db.$disconnect(); process.exit(0); });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
