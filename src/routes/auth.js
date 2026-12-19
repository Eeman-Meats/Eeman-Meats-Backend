import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { z } from 'zod';
import { ApiError } from '../lib/errors.js';

const fakeHash = bcrypt.hashSync('not-a-real-account-password', 12);
const password = z.string().min(8).refine((value) => Buffer.byteLength(value, 'utf8') <= 72, 'Password must not exceed 72 UTF-8 bytes.');
const registration = z.object({ name: z.string().trim().min(1).max(120), phone: z.string().min(1).max(30), password }).strict();
const login = z.object({ phone: z.string().min(1).max(30), password }).strict();
const sessionLifetimeMs = 7 * 24 * 60 * 60 * 1000;
const resetLifetimeMs = 15 * 60 * 1000;
const verificationLifetimeMs = 10 * 60 * 1000;
const hashValue = (value) => createHash('sha256').update(value).digest('hex');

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
  router.post('/password/reset/request', limiter, async (req, res) => {
    const input = z.object({ phone: z.string().min(1).max(30) }).strict().parse(req.body);
    const phone = normalizePhone(input.phone);
    const user = await db.user.findUnique({ where: { phone }, select: { id: true, isActive: true } });
    const response = { accepted: true, message: 'If an account exists, reset instructions have been sent.' };
    if (user?.isActive) {
      const token = randomBytes(32).toString('hex');
      await db.passwordResetToken.create({ data: { userId: user.id, tokenHash: hashValue(token), expiresAt: new Date(Date.now() + resetLifetimeMs) } });
      // Replace this development-only value with the SMS provider integration before production use.
      if (process.env.NODE_ENV !== 'production') response.debugToken = token;
    }
    res.status(202).json({ data: response });
  });
  router.post('/password/reset/confirm', limiter, async (req, res) => {
    const input = z.object({ phone: z.string().min(1).max(30), token: z.string().trim().min(16).max(128), password }).strict().parse(req.body);
    const phone = normalizePhone(input.phone);
    const user = await db.user.findUnique({ where: { phone }, select: { id: true } });
    if (!user) throw new ApiError(400, 'INVALID_RESET', 'The reset request is invalid or expired.');
    const record = await db.passwordResetToken.findFirst({ where: { userId: user.id, tokenHash: hashValue(input.token), usedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' } });
    if (!record || record.attempts >= 5) throw new ApiError(400, 'INVALID_RESET', 'The reset request is invalid or expired.');
    await db.$transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { passwordHash: await bcrypt.hash(input.password, 12) } });
      await tx.passwordResetToken.update({ where: { id: record.id }, data: { usedAt: new Date(), attempts: { increment: 1 } } });
      await tx.session.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
    });
    res.json({ data: { reset: true } });
  });
  router.post('/phone/request', auth.authenticate, async (req, res) => {
    const code = String(randomInt(100000, 1000000));
    await db.phoneVerification.create({ data: { userId: req.user.id, codeHash: hashValue(code), expiresAt: new Date(Date.now() + verificationLifetimeMs) } });
    const response = { accepted: true, message: 'A verification code has been sent to your phone.' };
    if (process.env.NODE_ENV !== 'production') response.debugCode = code;
    res.status(202).json({ data: response });
  });
  router.post('/phone/verify', auth.authenticate, async (req, res) => {
    const input = z.object({ code: z.string().regex(/^\d{6}$/) }).strict().parse(req.body);
    const record = await db.phoneVerification.findFirst({ where: { userId: req.user.id, verifiedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' } });
    if (!record || record.attempts >= 5 || hashValue(input.code) !== record.codeHash) {
      if (record && record.attempts < 5) await db.phoneVerification.update({ where: { id: record.id }, data: { attempts: { increment: 1 } } });
      throw new ApiError(400, 'INVALID_CODE', 'The verification code is invalid or expired.');
    }
    await db.$transaction([
      db.phoneVerification.update({ where: { id: record.id }, data: { verifiedAt: new Date(), attempts: { increment: 1 } } }),
      db.user.update({ where: { id: req.user.id }, data: { phoneVerifiedAt: new Date() } }),
    ]);
    res.json({ data: { verified: true } });
  });
  return router;
}
