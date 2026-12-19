import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { ApiError } from '../lib/errors.js';

const fakeHash = bcrypt.hashSync('not-a-real-account-password', 12);
const password = z.string().min(8).refine((value) => Buffer.byteLength(value, 'utf8') <= 72, 'Password must not exceed 72 UTF-8 bytes.');
const registration = z.object({ name: z.string().trim().min(1).max(120), phone: z.string().min(1).max(30), password }).strict();
const login = z.object({ phone: z.string().min(1).max(30), password }).strict();
const sessionLifetimeMs = 7 * 24 * 60 * 60 * 1000;

export function normalizePhone(input) {
  const cleaned = input.replace(/[\s()\-]/g, '');
  const national = cleaned.startsWith('+91') ? cleaned.slice(3) : cleaned;
  if (!/^[6-9]\d{9}$/.test(national)) throw new ApiError(400, 'INVALID_PHONE', 'Enter a valid 10-digit Indian mobile number.');
  return `+91${national}`;
}

export function authRoutes(db, auth, secret) {
  const router = Router();
  const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: 'draft-8', legacyHeaders: false, handler: (_req, res) => res.status(429).json({ error: { code: 'RATE_LIMIT', message: 'Too many attempts. Please try again later.' } }) });
  async function sessionFor(user) {
    const session = await db.session.create({ data: { userId: user.id, expiresAt: new Date(Date.now() + sessionLifetimeMs) } });
    const token = jwt.sign({ sub: user.id }, secret, { algorithm: 'HS256', issuer: 'eeman-mobile-api', audience: 'eeman-mobile', jwtid: session.id, expiresIn: '7d' });
    return { token, expiresAt: session.expiresAt, user: { id: user.id, name: user.name, phone: user.phone, role: user.role } };
  }
  router.post('/register', limiter, async (req, res) => {
    const input = registration.parse(req.body);
    const phone = normalizePhone(input.phone);
    const passwordHash = await bcrypt.hash(input.password, 12);
    const user = await db.user.create({ data: { name: input.name, phone, passwordHash } });
    res.status(201).json({ data: await sessionFor(user) });
  });
  router.post('/login', limiter, async (req, res) => {
    const input = login.parse(req.body);
    const phone = normalizePhone(input.phone);
    const user = await db.user.findUnique({ where: { phone } });
    const valid = await bcrypt.compare(input.password, user?.passwordHash || fakeHash);
    if (!valid || !user?.isActive || !user.passwordHash) throw new ApiError(401, 'INVALID_CREDENTIALS', 'Invalid phone number or password.');
    res.json({ data: await sessionFor(user) });
  });
  router.post('/logout', auth.authenticate, async (req, res) => {
    await db.session.updateMany({ where: { id: req.sessionId, userId: req.user.id, revokedAt: null }, data: { revokedAt: new Date() } });
    res.status(204).end();
  });
  return router;
}
