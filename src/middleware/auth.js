import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { ApiError } from '../lib/errors.js';

export function createAuth(db, jwtSecret) {
  async function authenticate(req, _res, next) {
    try {
      const match = /^Bearer (.+)$/.exec(req.headers.authorization || '');
      if (!match) throw new ApiError(401, 'UNAUTHORIZED', 'Sign in is required.');
      let payload;
      try { payload = jwt.verify(match[1], jwtSecret, { algorithms: ['HS256'], issuer: 'eeman-mobile-api', audience: 'eeman-mobile' }); }
      catch { throw new ApiError(401, 'UNAUTHORIZED', 'Invalid or expired session.'); }
      if (!z.uuid().safeParse(payload.sub).success || !z.uuid().safeParse(payload.jti).success) throw new ApiError(401, 'UNAUTHORIZED', 'Invalid session.');
      const session = await db.session.findUnique({ where: { id: payload.jti }, include: { user: { select: { id: true, name: true, email: true, phone: true, role: true, isActive: true } } } });
      if (!session || session.userId !== payload.sub || session.revokedAt || session.expiresAt <= new Date() || !session.user?.isActive) {
        throw new ApiError(401, 'UNAUTHORIZED', 'Account or session is unavailable.');
      }
      req.user = session.user;
      req.sessionId = session.id;
      next();
    } catch (err) { next(err); }
  }
  function admin(req, _res, next) {
    if (req.user?.role !== 'ADMIN') return next(new ApiError(403, 'FORBIDDEN', 'Administrator access required.'));
    next();
  }
  return { authenticate, admin };
}
