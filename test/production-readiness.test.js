import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createApp } from '../src/app.js';

test('readiness distinguishes database failure without exposing its error', async () => {
  let available = true;
  const db = { $queryRaw: async () => { if (!available) throw new Error('sensitive database details'); return [{ '?column?': 1 }]; } };
  const server = createApp(db, { jwtSecret: 'test-only-secret', corsOrigins: [], uploadDir: './test-uploads' }).listen(0);
  try {
    const url = `http://127.0.0.1:${server.address().port}/ready`;
    const ready = await fetch(url); assert.equal(ready.status, 200); assert.deepEqual(await ready.json(), { ok: true, database: 'available' });
    available = false; const down = await fetch(url); assert.equal(down.status, 503); const body = await down.text(); assert.ok(!body.includes('sensitive')); assert.match(body, /unavailable/);
  } finally { server.close(); }
});

test('production preflight rejects test mode and accepts a valid-shaped environment', () => {
  const base = { ...process.env, NODE_ENV: 'production', DATABASE_URL: 'postgresql://example:password@db.internal:5432/production', JWT_SECRET: 'valid-unique-shape-of-32-characters-only-for-unit-test', CORS_ORIGINS: 'https://admin.example.com', UPLOAD_DIR: process.platform === 'win32' ? 'C:\\eeman-uploads' : '/srv/eeman-uploads', OFFAL_TEST_MODE: 'false', TEST_CLOCK_NOW: '', ALLOW_REMOTE_TEST_DATABASE: 'false' };
  const valid = spawnSync(process.execPath, ['scripts/production-preflight.mjs'], { env: base, encoding: 'utf8' }); assert.equal(valid.status, 0, valid.stderr);
  const invalid = spawnSync(process.execPath, ['scripts/production-preflight.mjs'], { env: { ...base, OFFAL_TEST_MODE: 'true' }, encoding: 'utf8' }); assert.equal(invalid.status, 1); assert.match(invalid.stderr, /OFFAL_TEST_MODE/); assert.ok(!invalid.stderr.includes(base.JWT_SECRET));
});
