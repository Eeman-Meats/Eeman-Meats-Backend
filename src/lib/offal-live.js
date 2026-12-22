import { WebSocketServer } from 'ws';
import { saleWindow, serverNow } from './time.js';

// Public live channel. It publishes invalidation events only during the offal sale;
// clients then fetch the authoritative overview over HTTPS.
export function createOffalLive(server, db) {
  const sockets = new Set();
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (request, socket, head) => {
    // The VPS reverse proxy strips /eeman-meats/ before forwarding.
    if (request.url !== '/api/v1/offal/live') return;
    wss.handleUpgrade(request, socket, head, (client) => {
      sockets.add(client);
      client.on('close', () => sockets.delete(client));
      client.send(JSON.stringify({ type: 'connected', channel: 'offal' }));
    });
  });
  const timer = setInterval(async () => {
    try {
      const now = await serverNow(db);
      if (!saleWindow(now).open) return;
      const message = JSON.stringify({ type: 'offal.updated', serverNow: now.toISOString() });
      for (const client of sockets) if (client.readyState === 1) client.send(message);
    } catch (_) { /* REST remains the fallback if the live tick fails. */ }
  }, 5000);
  timer.unref();
  return () => { clearInterval(timer); for (const client of sockets) client.close(); wss.close(); };
}
