import { randomUUID } from 'node:crypto';

function write(level, event, fields = {}) {
  const entry = { time: new Date().toISOString(), level, event, ...fields };
  const output = JSON.stringify(entry);
  if (level === 'error') console.error(output);
  else console.log(output);
}

export const logger = {
  info: (event, fields) => write('info', event, fields),
  warn: (event, fields) => write('warn', event, fields),
  error: (event, fields) => write('error', event, fields),
};

export function requestLogger() {
  return (req, res, next) => {
    const requestId = req.headers['x-request-id']?.toString().slice(0, 100) || randomUUID();
    const started = process.hrtime.bigint();
    req.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);
    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - started) / 1e6;
      logger.info('http.request', { requestId, method: req.method, path: req.originalUrl, status: res.statusCode, durationMs: Math.round(durationMs * 100) / 100 });
    });
    next();
  };
}
