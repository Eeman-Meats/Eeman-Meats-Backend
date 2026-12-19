import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { resolve } from 'node:path';
import { createAuth } from './middleware/auth.js';
import { authRoutes } from './routes/auth.js';
import { productRoutes } from './routes/products.js';
import { offalRoutes } from './routes/offal.js';
import { accountRoutes } from './routes/account.js';
import { orderRoutes } from './routes/orders.js';
import { paymentRoutes, paymentWebhook } from './routes/payments.js';
import { settingsRoutes } from './routes/settings.js';
import { uploadRoutes } from './routes/uploads.js';
import { errorHandler } from './lib/errors.js';
import { requestLogger } from './lib/logger.js';

export function createApp(db, config) {
  const app = express();
  app.disable('x-powered-by');
  app.use(requestLogger());
  app.use(helmet());
  app.use(cors({ origin: (origin, callback) => callback(null, !origin || config.corsOrigins.includes(origin)), methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] }));
  app.post('/api/v1/payments/webhook', ...paymentWebhook(db, config));
  app.use(express.json({ limit: '64kb' }));
  app.get('/health', (_req, res) => res.json({ ok: true }));
  app.use('/uploads', express.static(resolve(config.uploadDir), { dotfiles: 'deny', index: false, fallthrough: false, setHeaders: (res) => res.setHeader('X-Content-Type-Options', 'nosniff') }));
  const auth = createAuth(db, config.jwtSecret);
  app.use('/api/v1/auth', authRoutes(db, auth, config.jwtSecret));
  app.use('/api/v1/payments', paymentRoutes(db, auth, config));
  app.use('/api/v1/settings', settingsRoutes(db, auth));
  app.use('/api/v1/products', productRoutes(db, auth));
  app.use('/api/v1/offal', offalRoutes(db, auth));
  app.use('/api/v1/account', accountRoutes(db, auth));
  app.use('/api/v1/orders', orderRoutes(db, auth, config));
  app.use('/api/v1/uploads', uploadRoutes(auth, config.uploadDir));
  app.use((_req, res) => res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Endpoint not found.' } }));
  app.use(errorHandler);
  return app;
}
