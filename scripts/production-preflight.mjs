import 'dotenv/config';
import { isAbsolute } from 'node:path';

const problems = [];
if (process.env.NODE_ENV !== 'production') problems.push('NODE_ENV must be production.');
if (!process.env.DATABASE_URL || /USER:PASSWORD|localhost:55432|eeman_test/i.test(process.env.DATABASE_URL)) problems.push('Set DATABASE_URL to the intended production database.');
if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32 || /replace-with|example|test-only/i.test(process.env.JWT_SECRET)) problems.push('Set a unique JWT_SECRET of at least 32 characters.');
if (process.env.OFFAL_TEST_MODE !== 'false') problems.push('OFFAL_TEST_MODE must be explicitly false.');
if (process.env.TEST_CLOCK_NOW) problems.push('TEST_CLOCK_NOW must not be set.');
if (process.env.ALLOW_REMOTE_TEST_DATABASE === 'true') problems.push('ALLOW_REMOTE_TEST_DATABASE must not be true.');
if (!process.env.UPLOAD_DIR || !isAbsolute(process.env.UPLOAD_DIR)) problems.push('UPLOAD_DIR must be an absolute persistent path.');
const origins = (process.env.CORS_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
if (!origins.length || origins.some((origin) => { try { return new URL(origin).origin !== origin || new URL(origin).protocol !== 'https:'; } catch { return true; } })) problems.push('CORS_ORIGINS must contain explicit HTTPS origins.');
if (problems.length) { console.error('Production preflight failed:'); for (const item of problems) console.error(`- ${item}`); process.exitCode = 1; }
else console.log('Production configuration checks passed. Confirm database identity, backups, upload persistence and deployed frontend settings separately.');
