import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { queryOne } from './db.ts';
import type { AuthUser, UserRole, UserStatus } from '../src/types/app.ts';

const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');

function getSessionSecret(): string {
  return process.env.SESSION_SECRET || EPHEMERAL_SECRET;
}

export interface TokenPayload {
  uid: number;
  role: UserRole;
  iat: number;
  exp: number;
}

export interface AuthRequest extends Request {
  user?: AuthUser;
}

export function signAuthToken(userId: number, role: UserRole): string {
  const now = Math.floor(Date.now() / 1000);
  const payload: TokenPayload = {
    uid: userId,
    role,
    iat: now,
    exp: now + 60 * 60 * 24 * 7, // 7 days
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyAuthToken(token: string): TokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;

  try {
    const payload = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as TokenPayload;
    const now = Math.floor(Date.now() / 1000);
    if (!payload.uid || !payload.exp || payload.exp < now) return null;
    return payload;
  } catch {
    return null;
  }
}

export async function loadActiveUserById(userId: number): Promise<AuthUser | null> {
  const row = await queryOne<{
    id: number;
    username: string;
    display_name: string;
    role: UserRole;
    avatar_url: string | null;
    status: UserStatus;
    created_at: string;
    warehouse_id: number | null;
    warehouse_name: string | null;
  }>(
    `SELECT u.id, u.username, u.display_name, u.role, u.avatar_url, u.status, u.created_at,
            w.id AS warehouse_id, w.name AS warehouse_name
     FROM users u
     LEFT JOIN warehouses w ON w.owner_user_id = u.id AND w.status = 'active'
     WHERE u.id = $1
     LIMIT 1`,
    [userId]
  );

  if (!row || row.status !== 'active') return null;

  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    avatarUrl: row.avatar_url,
    status: row.status,
    createdAt: row.created_at,
    warehouseId: row.warehouse_id,
    warehouseName: row.warehouse_name,
  };
}

export async function requireAuth(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Vui lòng đăng nhập để tiếp tục.' });
      return;
    }
    const token = authHeader.slice('Bearer '.length).trim();
    const payload = verifyAuthToken(token);
    if (!payload) {
      res.status(401).json({ error: 'Phiên đăng nhập đã hết hạn hoặc không hợp lệ.' });
      return;
    }
    const user = await loadActiveUserById(payload.uid);
    if (!user) {
      res.status(403).json({ error: 'Tài khoản không tồn tại hoặc đã bị khóa.' });
      return;
    }
    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
}

export function requireAdmin(req: AuthRequest, res: Response, next: NextFunction) {
  if (!req.user) {
    res.status(401).json({ error: 'Chưa xác thực người dùng.' });
    return;
  }
  if (req.user.role !== 'admin') {
    res.status(403).json({ error: 'Chức năng này chỉ dành riêng cho ADMIN.' });
    return;
  }
  next();
}
