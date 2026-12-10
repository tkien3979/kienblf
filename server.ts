import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { WebSocketServer, WebSocket } from 'ws';
import { ensureDatabaseInitialized, hasDatabaseUrl, UPLOADS_DIR } from './server/db.ts';
import { verifyAuthToken, loadActiveUserById } from './server/auth.ts';
import { registerApiRoutes } from './server/routes.ts';

const PORT = Number(process.env.PORT) || 3000;

if (hasDatabaseUrl()) {
  try {
    await ensureDatabaseInitialized();
  } catch (err) {
    console.error('[DB] Không thể khởi tạo PostgreSQL lúc khởi động:', err);
  }
} else {
  console.warn(
    '[DB] Chưa cấu hình DATABASE_URL — server vẫn khởi động giao diện; các API sẽ trả lỗi 503 cho tới khi cấu hình DATABASE_URL.'
  );
}

const app = express();
app.use(express.json({ limit: '2mb' }));

app.use('/api', async (_req, res, next) => {
  if (!hasDatabaseUrl()) {
    res.status(503).json({
      error: 'Chưa cấu hình biến môi trường DATABASE_URL cho PostgreSQL (Neon / Render).',
    });
    return;
  }
  try {
    await ensureDatabaseInitialized();
    next();
  } catch (err) {
    res.status(503).json({
      error:
        err instanceof Error
          ? `Không thể kết nối PostgreSQL: ${err.message}`
          : 'Không thể kết nối PostgreSQL.',
    });
  }
});

// Preserve legacy local upload serving if directory exists on disk
if (fs.existsSync(UPLOADS_DIR)) {
  app.use('/uploads', express.static(UPLOADS_DIR, { maxAge: '7d' }));
}

const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });

interface AuthedSocket extends WebSocket {
  userId?: number;
}

const clientsByUser = new Map<number, Set<AuthedSocket>>();

function broadcastEvent(event: string, payload: unknown, targetUserIds?: number[]) {
  const message = JSON.stringify({ event, payload });
  if (targetUserIds && targetUserIds.length > 0) {
    const targetSet = new Set(targetUserIds);
    for (const uid of targetSet) {
      const sockets = clientsByUser.get(uid);
      if (!sockets) continue;
      for (const ws of sockets) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(message);
        }
      }
    }
    return;
  }

  for (const sockets of clientsByUser.values()) {
    for (const ws of sockets) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(message);
      }
    }
  }
}

server.on('upgrade', async (request, socket, head) => {
  try {
    const host = request.headers.host || 'localhost';
    const url = new URL(request.url || '/', `http://${host}`);
    if (url.pathname !== '/ws') {
      socket.destroy();
      return;
    }

    const token = url.searchParams.get('token') || '';
    const payload = verifyAuthToken(token);
    if (!payload) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }

    const user = await loadActiveUserById(payload.uid);
    if (!user) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      const authed = ws as AuthedSocket;
      authed.userId = user.id;
      wss.emit('connection', authed, request);
    });
  } catch {
    socket.destroy();
  }
});

wss.on('connection', (ws: AuthedSocket) => {
  const uid = ws.userId;
  if (!uid) {
    ws.close();
    return;
  }

  if (!clientsByUser.has(uid)) {
    clientsByUser.set(uid, new Set());
  }
  clientsByUser.get(uid)!.add(ws);

  ws.send(JSON.stringify({ event: 'ws:ready', payload: { userId: uid } }));

  ws.on('close', () => {
    const set = clientsByUser.get(uid);
    if (set) {
      set.delete(ws);
      if (set.size === 0) clientsByUser.delete(uid);
    }
  });
});

registerApiRoutes(app, broadcastEvent);

// Mount Vite middleware in dev, or serve static dist in production
const distDir = path.resolve(process.cwd(), 'dist');
const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(distDir);

if (isProd) {
  app.use(express.static(distDir));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });
} else {
  const { createServer: createViteServer } = await import('vite');
  const vite = await createViteServer({
    server: { middlewareMode: true },
    appType: 'spa',
  });
  app.use(vite.middlewares);
}

server.listen(PORT, '0.0.0.0', () => {
  console.log(`KIENPLUS7979 server listening on http://0.0.0.0:${PORT}`);
});
