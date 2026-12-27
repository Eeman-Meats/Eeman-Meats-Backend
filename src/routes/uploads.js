import { Router } from 'express';
import { mkdir, writeFile, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { resolve, join } from 'node:path';
import multer from 'multer';
import { ApiError } from '../lib/errors.js';

function imageExtension(buffer) {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg';
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}
export function uploadRoutes(auth, uploadDir, db) {
  const router = Router();
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 0 } });
  router.post('/images', auth.authenticate, auth.admin, upload.single('image'), async (req, res) => {
    if (!req.file) throw new ApiError(400, 'IMAGE_REQUIRED', 'Choose a PNG, JPEG or WebP image.');
    const extension = imageExtension(req.file.buffer);
    if (!extension) throw new ApiError(400, 'UNSUPPORTED_IMAGE', 'Only PNG, JPEG and WebP images are allowed.');
    const filename = `${randomUUID()}.${extension}`;
    const dir = resolve(uploadDir);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, filename), req.file.buffer, { flag: 'wx' });
    try { await db.adminAudit.create({ data: { actorId: req.user.id, action: 'IMAGE_UPLOADED', targetId: filename, after: { url: `/uploads/${filename}`, size: req.file.size } } }); }
    catch (error) { await unlink(join(dir, filename)).catch(() => {}); throw error; }
    res.status(201).json({ data: { url: `/uploads/${filename}`, size: req.file.size } });
  });
  return router;
}
