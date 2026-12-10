import crypto from 'node:crypto';
import path from 'node:path';
import type { Express, Request, Response } from 'express';
import multer from 'multer';
import { v2 as cloudinary } from 'cloudinary';
import {
  addAuditLog,
  addSystemNotification,
  db,
  ensureGroupChatMembership,
  hashPassword,
  nowIso,
  toVnDate,
  verifyPassword,
} from './db.ts';
import {
  type AuthRequest,
  loadActiveUserById,
  requireAdmin,
  requireAuth,
  signAuthToken,
} from './auth.ts';
import {
  cancelTransactionAndRecalculate,
  editTransactionAndRecalculate,
  executeAdjustmentTransaction,
  executeExportTransaction,
  executeImportTransaction,
  executeTransferTransaction,
  generateUniqueFruitSku,
} from './inventoryService.ts';
import { computeAnalyticsDashboard } from './analyticsService.ts';

export type RealtimeBroadcaster = (
  event: string,
  payload: unknown,
  targetUserIds?: number[]
) => void;

const ALLOWED_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const ALLOWED_UPLOAD_CATS = new Set(['fruits', 'bills', 'chat', 'avatars']);

const storage = multer.memoryStorage();

const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const okMime = /^image\/(png|jpe?g|webp)$/i.test(file.mimetype);
    if (!ALLOWED_IMAGE_EXTS.has(ext) || !okMime) {
      cb(new Error('Chỉ chấp nhận ảnh PNG, JPG, JPEG hoặc WEBP (tối đa 10MB).'));
      return;
    }
    cb(null, true);
  },
});

function isValidImageBuffer(buf: Buffer): boolean {
  if (buf.length < 12) return false;
  const isPng = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  const isJpg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const isWebp =
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP';
  return isPng || isJpg || isWebp;
}

function sanitizeImageUrl(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/uploads/') && !trimmed.includes('..')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return trimmed;
    }
  } catch {
    return null;
  }
  return null;
}

function uploadBufferToCloudinary(
  buffer: Buffer,
  folder: string
): Promise<{ secure_url: string; public_id: string }> {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
  const apiKey = process.env.CLOUDINARY_API_KEY?.trim();
  const apiSecret = process.env.CLOUDINARY_API_SECRET?.trim();

  if (!cloudName || !apiKey || !apiSecret) {
    throw new Error(
      'Chưa cấu hình đầy đủ biến môi trường Cloudinary (CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET).'
    );
  }

  cloudinary.config({
    cloud_name: cloudName,
    api_key: apiKey,
    api_secret: apiSecret,
    secure: true,
  });

  return new Promise((resolve, reject) => {
    let settled = false;
    const uploadStream = cloudinary.uploader.upload_stream(
      {
        folder,
        resource_type: 'image',
        public_id: crypto.randomUUID(),
        overwrite: false,
      },
      (error, result) => {
        if (settled) return;
        settled = true;
        if (error) {
          reject(new Error(error.message || 'Không thể tải ảnh lên Cloudinary.'));
          return;
        }
        if (!result?.secure_url) {
          reject(new Error('Cloudinary không trả về secure_url hợp lệ.'));
          return;
        }
        resolve({
          secure_url: result.secure_url,
          public_id: result.public_id,
        });
      }
    );

    uploadStream.on('error', (streamErr: Error) => {
      if (settled) return;
      settled = true;
      reject(streamErr);
    });

    uploadStream.end(buffer);
  });
}

function hasEnvAdminPasscode(): boolean {
  return Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0);
}

export function registerApiRoutes(app: Express, broadcast: RealtimeBroadcaster) {
  // ===========================================================================
  // 1. AUTHENTICATION & FIRST-RUN ADMIN CLAIM
  // ===========================================================================
  app.get('/api/auth/status', (_req: Request, res: Response) => {
    const adminRow = db
      .prepare(`SELECT id, username, display_name FROM users WHERE role = 'admin' LIMIT 1`)
      .get() as { id: number; username: string; display_name: string } | undefined;

    const settingsRows = db
      .prepare(`SELECT key, value FROM site_settings`)
      .all() as Array<{ key: string; value: string }>;
    const settings: Record<string, string> = {};
    for (const r of settingsRows) settings[r.key] = r.value;

    const envOverrideActive = hasEnvAdminPasscode();
    res.json({
      needsAdminSetup: !adminRow && !envOverrideActive,
      envOverrideActive,
      adminUsernameHint: adminRow?.username || 'admin',
      companyName: settings.company_name || 'KIENPLUS7979',
      companyNotice: settings.company_notice || '',
    });
  });

  app.post('/api/auth/claim-admin', (req: Request, res: Response) => {
    try {
      if (hasEnvAdminPasscode()) {
        res.status(403).json({ error: 'Hệ thống đã cấu hình ADMIN_PASSCODE trên máy chủ.' });
        return;
      }

      const username = String(req.body?.username || 'admin').trim().toLowerCase();
      const displayName = String(req.body?.displayName || 'Admin KIEN').trim();
      const password = String(req.body?.password || '');

      if (!/^[a-z0-9_.-]{3,32}$/.test(username)) {
        res.status(400).json({ error: 'Tên đăng nhập Admin chỉ gồm chữ thường, số, . _ - (3-32 ký tự).' });
        return;
      }
      if (displayName.length < 2 || displayName.length > 50) {
        res.status(400).json({ error: 'Tên hiển thị phải từ 2 đến 50 ký tự.' });
        return;
      }
      if (password.length < 6) {
        res.status(400).json({ error: 'Mật khẩu Admin phải tối thiểu 6 ký tự.' });
        return;
      }

      db.exec('BEGIN IMMEDIATE');
      try {
        const existingAdmin = db
          .prepare(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`)
          .get() as { id: number } | undefined;
        if (existingAdmin) {
          db.exec('ROLLBACK');
          res.status(409).json({ error: 'Tài khoản ADMIN duy nhất đã được thiết lập trước đó.' });
          return;
        }

        const hash = hashPassword(password);
        const now = nowIso();
        const info = db
          .prepare(
            `INSERT INTO users (username, display_name, password_hash, role, status, created_at, updated_at)
             VALUES (?, ?, ?, 'admin', 'active', ?, ?)`
          )
          .run(username, displayName, hash, now, now);

        const adminId = Number(info.lastInsertRowid);
        ensureGroupChatMembership(adminId);

        // Create default main warehouse for Admin
        db.prepare(
          `INSERT INTO warehouses (name, owner_user_id, description, status, created_at, updated_at)
           VALUES (?, ?, 'Kho chính của Admin', 'active', ?, ?)`
        ).run(`Kho ${displayName}`, adminId, now, now);

        addAuditLog(adminId, 'CLAIM_ADMIN', 'user', adminId, `Khởi tạo tài khoản ADMIN duy nhất (${username})`);
        db.exec('COMMIT');

        const user = loadActiveUserById(adminId);
        const token = signAuthToken(adminId, 'admin');
        res.json({ token, user });
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    } catch (err: unknown) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Lỗi khởi tạo Admin.' });
    }
  });

  app.post('/api/auth/login', (req: Request, res: Response) => {
    try {
      const username = String(req.body?.username || '').trim().toLowerCase();
      const password = String(req.body?.password || '');

      if (!username || !password) {
        res.status(400).json({ error: 'Vui lòng nhập đầy đủ tên đăng nhập và mật khẩu.' });
        return;
      }

      let userRow = db
        .prepare(
          `SELECT id, username, display_name, password_hash, role, status
           FROM users WHERE username = ? LIMIT 1`
        )
        .get(username) as
        | {
            id: number;
            username: string;
            display_name: string;
            password_hash: string;
            role: 'admin' | 'staff';
            status: 'active' | 'locked';
          }
        | undefined;

      // Support process.env.ADMIN_PASSCODE override cleanly
      const envAdminPass = process.env.ADMIN_PASSCODE?.trim();
      if (envAdminPass && (username === 'admin' || userRow?.role === 'admin')) {
        const expectedBuf = Buffer.from(envAdminPass);
        const providedBuf = Buffer.from(password);
        const matchesEnv =
          expectedBuf.length === providedBuf.length &&
          crypto.timingSafeEqual(expectedBuf, providedBuf);

        if (matchesEnv) {
          if (!userRow) {
            const existingAdmin = db
              .prepare(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`)
              .get() as { id: number } | undefined;
            if (!existingAdmin) {
              const now = nowIso();
              const info = db
                .prepare(
                  `INSERT INTO users (username, display_name, password_hash, role, status, created_at, updated_at)
                   VALUES ('admin', 'Admin KIEN', ?, 'admin', 'active', ?, ?)`
                )
                .run(hashPassword(envAdminPass), now, now);
              const newAdminId = Number(info.lastInsertRowid);
              ensureGroupChatMembership(newAdminId);
              db.prepare(
                `INSERT INTO warehouses (name, owner_user_id, description, status, created_at, updated_at)
                 VALUES ('Kho Admin KIEN', ?, 'Kho chính của Admin', 'active', ?, ?)`
              ).run(newAdminId, now, now);
              userRow = {
                id: newAdminId,
                username: 'admin',
                display_name: 'Admin KIEN',
                password_hash: '',
                role: 'admin',
                status: 'active',
              };
            }
          }
          if (userRow && userRow.role === 'admin') {
            if (userRow.status === 'locked') {
              res.status(403).json({ error: 'Tài khoản này đang bị khóa.' });
              return;
            }
            const user = loadActiveUserById(userRow.id);
            const token = signAuthToken(userRow.id, 'admin');
            res.json({ token, user });
            return;
          }
        } else if (userRow?.role === 'admin') {
          // Env passcode is active and overrides fallback hash
          res.status(401).json({ error: 'Sai tên đăng nhập hoặc mật khẩu.' });
          return;
        }
      }

      if (!userRow || !verifyPassword(password, userRow.password_hash)) {
        res.status(401).json({ error: 'Sai tên đăng nhập hoặc mật khẩu.' });
        return;
      }

      if (userRow.status === 'locked') {
        res.status(403).json({ error: 'Tài khoản của bạn đã bị ADMIN khóa. Vui lòng liên hệ ADMIN.' });
        return;
      }

      ensureGroupChatMembership(userRow.id);
      const user = loadActiveUserById(userRow.id);
      const token = signAuthToken(userRow.id, userRow.role);
      res.json({ token, user });
    } catch (err: unknown) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Lỗi đăng nhập.' });
    }
  });

  app.get('/api/auth/me', requireAuth, (req: AuthRequest, res: Response) => {
    res.json({ user: req.user });
  });

  // ===========================================================================
  // 2. FILE UPLOAD (CLOUDINARY STREAM STORAGE WITH RBAC & VALIDATION)
  // ===========================================================================
  app.post('/api/upload', requireAuth, (req: AuthRequest, res: Response) => {
    const rawCat = req.query.category ? String(req.query.category).toLowerCase().trim() : 'fruits';
    if (!ALLOWED_UPLOAD_CATS.has(rawCat)) {
      res.status(400).json({ error: 'Danh mục ảnh không hợp lệ (chỉ hỗ trợ fruits, bills, chat, avatars).' });
      return;
    }

    // Staff can upload only chat images or their own avatar; only ADMIN uploads fruit/bill images
    if ((rawCat === 'fruits' || rawCat === 'bills') && req.user?.role !== 'admin') {
      res.status(403).json({ error: 'Chỉ ADMIN mới có quyền tải lên ảnh sản phẩm hoặc bill.' });
      return;
    }

    upload.single('file')(req, res, async (err) => {
      if (err) {
        res.status(400).json({ error: err.message || 'Lỗi tải ảnh lên.' });
        return;
      }
      if (!req.file || !req.file.buffer || req.file.buffer.length === 0) {
        res.status(400).json({ error: 'Vui lòng chọn tệp hình ảnh.' });
        return;
      }
      if (!isValidImageBuffer(req.file.buffer)) {
        res.status(400).json({
          error: 'Nội dung tệp không phải hình ảnh PNG, JPG, JPEG hoặc WEBP hợp lệ.',
        });
        return;
      }

      try {
        const uploaded = await uploadBufferToCloudinary(req.file.buffer, rawCat);
        res.json({
          url: uploaded.secure_url,
          publicId: uploaded.public_id,
          originalFilename: req.file.originalname,
          size: req.file.size,
        });
      } catch (uploadErr: unknown) {
        res.status(500).json({
          error:
            uploadErr instanceof Error
              ? uploadErr.message
              : 'Lỗi tải ảnh lên Cloudinary.',
        });
      }
    });
  });

  // ===========================================================================
  // 3. KHO TỔNG & KHO NHÂN VIÊN (STRICT COST STRIPPING FOR STAFF)
  // ===========================================================================
  app.get('/api/overview/master', requireAuth, (req: AuthRequest, res: Response) => {
    const isAdmin = req.user?.role === 'admin';

    const warehouses = db
      .prepare(
        `SELECT
           w.id, w.name, w.owner_user_id AS ownerUserId,
           u.display_name AS ownerDisplayName, u.username AS ownerUsername, u.role AS ownerRole,
           w.description, w.status, w.created_at AS createdAt,
           COALESCE(SUM(wi.quantity), 0) AS totalQuantity,
           COALESCE(SUM(CASE WHEN f.product_type = 'normal' THEN wi.quantity ELSE 0 END), 0) AS normalQuantity,
           COALESCE(SUM(CASE WHEN f.product_type = 'skin' THEN wi.quantity ELSE 0 END), 0) AS skinQuantity
         FROM warehouses w
         JOIN users u ON u.id = w.owner_user_id
         LEFT JOIN warehouse_inventory wi ON wi.warehouse_id = w.id
         LEFT JOIN fruits f ON f.id = wi.fruit_id AND f.deleted_at IS NULL
         WHERE w.status = 'active'
         GROUP BY w.id
         ORDER BY w.id ASC`
      )
      .all() as Array<Record<string, unknown>>;

    if (isAdmin) {
      for (const w of warehouses) {
        const valRow = db
          .prepare(
            `SELECT COALESCE(SUM(ib.remaining_quantity * ib.unit_cost), 0) AS cap
             FROM inventory_batches ib
             JOIN fruits f ON f.id = ib.fruit_id AND f.deleted_at IS NULL
             WHERE ib.warehouse_id = ? AND ib.remaining_quantity > 0`
          )
          .get(Number(w.id)) as { cap: number };
        w.totalInventoryValue = valRow.cap;
      }
    }

    const statusFilter = isAdmin ? `f.deleted_at IS NULL` : `f.deleted_at IS NULL AND f.status = 'active'`;
    const products = db
      .prepare(
        `SELECT
           f.id, f.sku, f.name, f.product_type AS productType,
           f.fruit_category AS fruitCategory,
           f.base_fruit_id AS baseFruitId, bf.name AS baseFruitName,
           f.skin_name AS skinName, f.image_url AS imageUrl,
           f.description, f.sale_price AS salePrice,
           f.stock_managed AS stockManaged,
           ${isAdmin ? 'f.default_cost_price AS defaultCostPrice,' : ''}
           f.status, f.created_at AS createdAt, f.updated_at AS updatedAt,
           COALESCE(SUM(CASE WHEN w.status = 'active' THEN wi.quantity ELSE 0 END), 0) AS totalQuantity
         FROM fruits f
         LEFT JOIN fruits bf ON bf.id = f.base_fruit_id AND bf.deleted_at IS NULL
         LEFT JOIN warehouse_inventory wi ON wi.fruit_id = f.id
         LEFT JOIN warehouses w ON w.id = wi.warehouse_id
         WHERE ${statusFilter}
         GROUP BY f.id
         ORDER BY f.product_type ASC, totalQuantity DESC, f.name ASC`
      )
      .all() as Array<Record<string, unknown>>;

    // Allocation per warehouse for every product
    const allocRows = db
      .prepare(
        `SELECT
           wi.fruit_id AS fruitId,
           wi.warehouse_id AS warehouseId,
           w.name AS warehouseName,
           u.display_name AS ownerDisplayName,
           u.role AS ownerRole,
           wi.quantity
         FROM warehouse_inventory wi
         JOIN warehouses w ON w.id = wi.warehouse_id AND w.status = 'active'
         JOIN fruits f ON f.id = wi.fruit_id AND f.deleted_at IS NULL
         JOIN users u ON u.id = w.owner_user_id
         WHERE wi.quantity > 0
         ORDER BY wi.quantity DESC, w.id ASC`
      )
      .all() as Array<{
      fruitId: number;
      warehouseId: number;
      warehouseName: string;
      ownerDisplayName: string;
      quantity: number;
    }>;

    const totalStockQty = warehouses.reduce((s, w) => s + Number(w.totalQuantity || 0), 0);
    const totalNormalQty = warehouses.reduce((s, w) => s + Number(w.normalQuantity || 0), 0);
    const totalSkinQty = warehouses.reduce((s, w) => s + Number(w.skinQuantity || 0), 0);
    const totalCapital = isAdmin
      ? warehouses.reduce((s, w) => s + Number(w.totalInventoryValue || 0), 0)
      : undefined;

    res.json({
      summary: {
        totalStockQty,
        totalNormalQty,
        totalSkinQty,
        totalWarehouses: warehouses.length,
        ...(isAdmin ? { totalInventoryCapital: totalCapital } : {}),
      },
      warehouses,
      products,
      allocations: allocRows,
    });
  });

  app.get('/api/warehouses', requireAuth, (req: AuthRequest, res: Response) => {
    const isAdmin = req.user?.role === 'admin';
    const rows = db
      .prepare(
        `SELECT
           w.id, w.name, w.owner_user_id AS ownerUserId,
           u.display_name AS ownerDisplayName, u.username AS ownerUsername, u.role AS ownerRole,
           w.description, w.status, w.created_at AS createdAt,
           COALESCE(SUM(wi.quantity), 0) AS totalQuantity,
           COALESCE(SUM(CASE WHEN f.product_type = 'normal' THEN wi.quantity ELSE 0 END), 0) AS normalQuantity,
           COALESCE(SUM(CASE WHEN f.product_type = 'skin' THEN wi.quantity ELSE 0 END), 0) AS skinQuantity
         FROM warehouses w
         JOIN users u ON u.id = w.owner_user_id
         LEFT JOIN warehouse_inventory wi ON wi.warehouse_id = w.id
         LEFT JOIN fruits f ON f.id = wi.fruit_id AND f.deleted_at IS NULL
         GROUP BY w.id
         ORDER BY w.status ASC, w.id ASC`
      )
      .all() as Array<Record<string, unknown>>;

    if (isAdmin) {
      for (const w of rows) {
        const cap = db
          .prepare(
            `SELECT COALESCE(SUM(ib.remaining_quantity * ib.unit_cost), 0) AS val
             FROM inventory_batches ib
             JOIN fruits f ON f.id = ib.fruit_id AND f.deleted_at IS NULL
             WHERE ib.warehouse_id = ? AND ib.remaining_quantity > 0`
          )
          .get(Number(w.id)) as { val: number };
        w.totalInventoryValue = cap.val;
      }
    }

    res.json({ warehouses: rows });
  });

  app.post('/api/warehouses', requireAuth, requireAdmin, (req: AuthRequest, res: Response) => {
    try {
      const name = String(req.body?.name || '').trim();
      const ownerUserId = Number(req.body?.ownerUserId);
      const description = String(req.body?.description || '').trim();

      if (name.length < 2 || name.length > 80) {
        res.status(400).json({ error: 'Tên kho phải từ 2 đến 80 ký tự.' });
        return;
      }
      const owner = db
        .prepare(`SELECT id, display_name FROM users WHERE id = ?`)
        .get(ownerUserId) as { id: number; display_name: string } | undefined;
      if (!owner) {
        res.status(400).json({ error: 'Chủ sở hữu kho không tồn tại.' });
        return;
      }

      const now = nowIso();
      const info = db
        .prepare(
          `INSERT INTO warehouses (name, owner_user_id, description, status, created_at, updated_at)
           VALUES (?, ?, ?, 'active', ?, ?)`
        )
        .run(name, ownerUserId, description, now, now);

      const newId = Number(info.lastInsertRowid);
      addAuditLog(req.user!.id, 'CREATE_WAREHOUSE', 'warehouse', newId, `Tạo kho "${name}" cho ${owner.display_name}`);
      broadcast('inventory:updated', { warehouseId: newId });
      res.status(201).json({ id: newId });
    } catch (err: unknown) {
      const msg = err instanceof Error && err.message.includes('UNIQUE') ? 'Tên kho đã tồn tại.' : 'Không thể tạo kho.';
      res.status(400).json({ error: msg });
    }
  });

  app.patch('/api/warehouses/:id', requireAuth, requireAdmin, (req: AuthRequest, res: Response) => {
    const id = Number(req.params.id);
    const existing = db.prepare(`SELECT id FROM warehouses WHERE id = ?`).get(id);
    if (!existing) {
      res.status(404).json({ error: 'Không tìm thấy kho.' });
      return;
    }
    const name = req.body?.name !== undefined ? String(req.body.name).trim() : undefined;
    const ownerUserId = req.body?.ownerUserId !== undefined ? Number(req.body.ownerUserId) : undefined;
    const description = req.body?.description !== undefined ? String(req.body.description).trim() : undefined;
    const status = req.body?.status === 'inactive' || req.body?.status === 'active' ? req.body.status : undefined;

    try {
      db.prepare(
        `UPDATE warehouses SET
           name = COALESCE(?, name),
           owner_user_id = COALESCE(?, owner_user_id),
           description = COALESCE(?, description),
           status = COALESCE(?, status),
           updated_at = ?
         WHERE id = ?`
      ).run(name || null, ownerUserId || null, description ?? null, status || null, nowIso(), id);

      addAuditLog(req.user!.id, 'UPDATE_WAREHOUSE', 'warehouse', id, `Cập nhật thông tin kho #${id}`);
      broadcast('inventory:updated', { warehouseId: id });
      res.json({ ok: true });
    } catch {
      res.status(400).json({ error: 'Tên kho bị trùng hoặc dữ liệu không hợp lệ.' });
    }
  });

  app.get('/api/warehouses/:id/stock', requireAuth, (req: AuthRequest, res: Response) => {
    const warehouseId = Number(req.params.id);
    const isAdmin = req.user?.role === 'admin';

    const wh = db
      .prepare(
        `SELECT w.id, w.name, u.display_name AS ownerDisplayName, w.description, w.status
         FROM warehouses w JOIN users u ON u.id = w.owner_user_id
         WHERE w.id = ?`
      )
      .get(warehouseId) as Record<string, unknown> | undefined;

    if (!wh) {
      res.status(404).json({ error: 'Kho không tồn tại.' });
      return;
    }

    const items = db
      .prepare(
        `SELECT
           wi.warehouse_id AS warehouseId,
           w.name AS warehouseName,
           u.display_name AS ownerDisplayName,
           u.role AS ownerRole,
           f.id AS fruitId,
           f.sku,
           f.name AS fruitName,
           f.product_type AS productType,
           f.fruit_category AS fruitCategory,
           f.base_fruit_id AS baseFruitId,
           bf.name AS baseFruitName,
           f.skin_name AS skinName,
           f.image_url AS imageUrl,
           f.description,
           f.sale_price AS salePrice,
           ${isAdmin ? 'f.default_cost_price AS defaultCostPrice,' : ''}
           wi.quantity,
           f.status,
           wi.updated_at AS updatedAt
         FROM warehouse_inventory wi
         JOIN warehouses w ON w.id = wi.warehouse_id
         JOIN users u ON u.id = w.owner_user_id
         JOIN fruits f ON f.id = wi.fruit_id AND f.deleted_at IS NULL
         LEFT JOIN fruits bf ON bf.id = f.base_fruit_id
         WHERE wi.warehouse_id = ? AND wi.quantity > 0
           ${isAdmin ? '' : "AND f.status = 'active'"}
         ORDER BY f.product_type ASC, wi.quantity DESC, f.name ASC`
      )
      .all(warehouseId) as Array<Record<string, unknown>>;

    if (isAdmin) {
      for (const item of items) {
        const batchCap = db
          .prepare(
            `SELECT COALESCE(SUM(remaining_quantity * unit_cost), 0) AS val
             FROM inventory_batches
             WHERE warehouse_id = ? AND fruit_id = ? AND remaining_quantity > 0`
          )
          .get(warehouseId, Number(item.fruitId)) as { val: number };
        item.fifoInventoryCost = batchCap.val;
      }
    }

    res.json({ warehouse: wh, items });
  });

  // ===========================================================================
  // 4. DANH MỤC TRÁI GỐC, TRÁI THƯỜNG, SKIN TRÁI & TRÁI MỚI CẬP NHẬT
  // ===========================================================================
  app.get('/api/fruits', requireAuth, (req: AuthRequest, res: Response) => {
    const isAdmin = req.user?.role === 'admin';
    const typeFilter = req.query.type === 'normal' || req.query.type === 'skin' ? req.query.type : null;
    const categoryFilter =
      req.query.category === 'normal' ||
      req.query.category === 'skin' ||
      req.query.category === 'new_update'
        ? req.query.category
        : null;

    const whereParts: string[] = ['f.deleted_at IS NULL'];
    const params: string[] = [];
    if (!isAdmin) {
      whereParts.push("f.status = 'active'");
    }
    if (typeFilter) {
      whereParts.push('f.product_type = ?');
      params.push(typeFilter);
    }
    if (categoryFilter) {
      whereParts.push('f.fruit_category = ?');
      params.push(categoryFilter);
    }

    const rows = db
      .prepare(
        `SELECT
           f.id, f.sku, f.name, f.product_type AS productType,
           f.fruit_category AS fruitCategory,
           f.base_fruit_id AS baseFruitId, bf.name AS baseFruitName,
           f.skin_name AS skinName, f.image_url AS imageUrl,
           f.description, f.sale_price AS salePrice,
           f.stock_managed AS stockManaged,
           ${isAdmin ? 'f.default_cost_price AS defaultCostPrice,' : ''}
           f.status, f.created_at AS createdAt, f.updated_at AS updatedAt,
           COALESCE(SUM(CASE WHEN w.status = 'active' THEN wi.quantity ELSE 0 END), 0) AS totalQuantity
         FROM fruits f
         LEFT JOIN fruits bf ON bf.id = f.base_fruit_id AND bf.deleted_at IS NULL
         LEFT JOIN warehouse_inventory wi ON wi.fruit_id = f.id
         LEFT JOIN warehouses w ON w.id = wi.warehouse_id
         WHERE ${whereParts.join(' AND ')}
         GROUP BY f.id
         ORDER BY f.created_at DESC, f.id DESC`
      )
      .all(...params);

    res.json({ fruits: rows });
  });

  app.post('/api/fruits', requireAuth, requireAdmin, (req: AuthRequest, res: Response) => {
    try {
      const name = String(req.body?.name || '').trim();
      const rawCategory = req.body?.fruitCategory;
      const fruitCategory: 'normal' | 'skin' | 'new_update' =
        rawCategory === 'skin' || rawCategory === 'new_update'
          ? rawCategory
          : req.body?.productType === 'skin'
            ? 'skin'
            : 'normal';
      const productType: 'normal' | 'skin' =
        fruitCategory === 'skin' ? 'skin' : req.body?.productType === 'skin' ? 'skin' : 'normal';
      const baseFruitId = req.body?.baseFruitId ? Number(req.body.baseFruitId) : null;
      const skinName =
        productType === 'skin'
          ? String(req.body?.skinName || '').trim() || null
          : null;
      const imageUrl = sanitizeImageUrl(req.body?.imageUrl);
      const description = String(req.body?.description || '').trim();
      const defaultCostPrice = Number(req.body?.defaultCostPrice ?? 0);
      const salePrice = Number(req.body?.salePrice ?? 0);
      const status = req.body?.status === 'hidden' ? 'hidden' : 'active';
      const initialQuantity =
        req.body?.initialQuantity !== undefined && req.body?.initialQuantity !== ''
          ? Number(req.body.initialQuantity)
          : 0;
      const initialWarehouseId = req.body?.initialWarehouseId
        ? Number(req.body.initialWarehouseId)
        : null;

      if (name.length < 1 || name.length > 100) {
        res.status(400).json({ error: 'Tên sản phẩm không hợp lệ.' });
        return;
      }
      if (productType === 'skin' && !skinName) {
        res.status(400).json({ error: 'Sản phẩm Skin trái cần có tên Skin.' });
        return;
      }
      if (!Number.isFinite(defaultCostPrice) || defaultCostPrice < 0) {
        res.status(400).json({ error: 'Giá nhập mặc định không hợp lệ.' });
        return;
      }
      if (!Number.isFinite(salePrice) || salePrice < 0) {
        res.status(400).json({ error: 'Giá bán không hợp lệ.' });
        return;
      }
      if (!Number.isInteger(initialQuantity) || initialQuantity < 0) {
        res.status(400).json({ error: 'Số lượng tồn kho ban đầu phải là số nguyên >= 0.' });
        return;
      }

      const prefix = productType === 'skin' ? 'SKN' : fruitCategory === 'new_update' ? 'UPD' : 'FRT';
      const sku = generateUniqueFruitSku(prefix);
      const now = nowIso();

      const info = db
        .prepare(
          `INSERT INTO fruits (
             sku, name, product_type, fruit_category, base_fruit_id, skin_name, image_url,
             description, default_cost_price, sale_price, stock_managed, status, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
        )
        .run(
          sku,
          name,
          productType,
          fruitCategory,
          baseFruitId,
          skinName,
          imageUrl,
          description,
          defaultCostPrice,
          salePrice,
          status,
          now,
          now
        );

      const newId = Number(info.lastInsertRowid);

      if (initialQuantity > 0) {
        let targetWhId = initialWarehouseId;
        if (!targetWhId) {
          const fallbackWh = db
            .prepare(
              `SELECT id FROM warehouses WHERE status = 'active'
               ORDER BY CASE WHEN owner_user_id = ? THEN 0 ELSE 1 END, id ASC LIMIT 1`
            )
            .get(req.user!.id) as { id: number } | undefined;
          targetWhId = fallbackWh?.id ?? null;
        }
        if (targetWhId) {
          executeImportTransaction({
            targetWarehouseId: targetWhId,
            fruitId: newId,
            quantity: initialQuantity,
            unitCost: defaultCostPrice,
            salePrice,
            performedByUserId: req.user!.id,
            createdByUserId: req.user!.id,
            note: 'Tồn kho ban đầu khi tạo sản phẩm',
          });
          broadcast('inventory:updated', { fruitId: newId });
        }
      }

      const displayLabel = productType === 'skin' && skinName ? `${name} (${skinName})` : name;
      addAuditLog(req.user!.id, 'CREATE_PRODUCT', 'fruit', sku, `Thêm sản phẩm mới: ${displayLabel}`);

      const notifId = addSystemNotification(
        req.user!.id,
        'DANH MỤC MỚI ĐÃ ĐƯỢC CẬP NHẬT',
        `Sản phẩm ${
          fruitCategory === 'new_update'
            ? 'mới cập nhật'
            : productType === 'skin'
              ? 'Skin'
              : 'Trái'
        }: ${displayLabel} (${sku}) đã được thêm vào hệ thống.`,
        'catalog'
      );

      broadcast('notification:new', { id: notifId, title: 'DANH MỤC MỚI ĐÃ ĐƯỢC CẬP NHẬT' });
      broadcast('catalog:updated', { fruitId: newId });

      res.status(201).json({ id: newId, sku });
    } catch (err: unknown) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Lỗi thêm sản phẩm.' });
    }
  });

  app.patch('/api/fruits/:id', requireAuth, requireAdmin, (req: AuthRequest, res: Response) => {
    try {
      const id = Number(req.params.id);
      const existing = db
        .prepare(`SELECT id, sku, name, product_type, fruit_category, default_cost_price FROM fruits WHERE id = ? AND deleted_at IS NULL`)
        .get(id) as
        | {
            id: number;
            sku: string;
            name: string;
            product_type: 'normal' | 'skin';
            fruit_category: 'normal' | 'skin' | 'new_update';
            default_cost_price: number;
          }
        | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Không tìm thấy sản phẩm.' });
        return;
      }

      const name = req.body?.name !== undefined ? String(req.body.name).trim() : null;
      const rawCat = req.body?.fruitCategory;
      const fruitCategory: 'normal' | 'skin' | 'new_update' | null =
        rawCat === 'normal' || rawCat === 'skin' || rawCat === 'new_update' ? rawCat : null;
      const productType: 'normal' | 'skin' | null =
        fruitCategory === 'skin'
          ? 'skin'
          : req.body?.productType === 'normal' || req.body?.productType === 'skin'
            ? req.body.productType
            : fruitCategory === 'normal'
              ? 'normal'
              : null;
      const skinName = req.body?.skinName !== undefined ? String(req.body.skinName).trim() || null : undefined;
      const baseFruitId = req.body?.baseFruitId !== undefined ? (req.body.baseFruitId ? Number(req.body.baseFruitId) : null) : undefined;
      const imageUrl = req.body?.imageUrl !== undefined ? sanitizeImageUrl(req.body.imageUrl) : undefined;
      const description = req.body?.description !== undefined ? String(req.body.description).trim() : null;
      const defaultCostPrice = req.body?.defaultCostPrice !== undefined ? Number(req.body.defaultCostPrice) : null;
      const salePrice = req.body?.salePrice !== undefined ? Number(req.body.salePrice) : null;
      const status = req.body?.status === 'active' || req.body?.status === 'hidden' ? req.body.status : null;

      if (name !== null && (name.length < 1 || name.length > 100)) {
        res.status(400).json({ error: 'Tên sản phẩm phải từ 1 đến 100 ký tự.' });
        return;
      }
      if (defaultCostPrice !== null && (!Number.isFinite(defaultCostPrice) || defaultCostPrice < 0)) {
        res.status(400).json({ error: 'Giá nhập không hợp lệ.' });
        return;
      }
      if (salePrice !== null && (!Number.isFinite(salePrice) || salePrice < 0)) {
        res.status(400).json({ error: 'Giá bán không hợp lệ.' });
        return;
      }

      db.prepare(
        `UPDATE fruits SET
           name = COALESCE(?, name),
           product_type = COALESCE(?, product_type),
           fruit_category = COALESCE(?, fruit_category),
           skin_name = CASE WHEN ? THEN ? ELSE skin_name END,
           base_fruit_id = CASE WHEN ? THEN ? ELSE base_fruit_id END,
           image_url = CASE WHEN ? THEN ? ELSE image_url END,
           description = COALESCE(?, description),
           default_cost_price = COALESCE(?, default_cost_price),
           sale_price = COALESCE(?, sale_price),
           status = COALESCE(?, status),
           updated_at = ?
         WHERE id = ?`
      ).run(
        name,
        productType,
        fruitCategory,
        skinName !== undefined ? 1 : 0,
        skinName ?? null,
        baseFruitId !== undefined ? 1 : 0,
        baseFruitId ?? null,
        imageUrl !== undefined ? 1 : 0,
        imageUrl ?? null,
        description,
        defaultCostPrice,
        salePrice,
        status,
        nowIso(),
        id
      );

      // Optional stock adjustment directly from Edit Fruit modal
      if (req.body?.targetStockQuantity !== undefined && req.body?.targetStockQuantity !== '') {
        const targetQty = Number(req.body.targetStockQuantity);
        if (!Number.isInteger(targetQty) || targetQty < 0) {
          res.status(400).json({ error: 'Số lượng tồn kho phải là số nguyên >= 0.' });
          return;
        }
        const curRow = db
          .prepare(
            `SELECT COALESCE(SUM(CASE WHEN w.status = 'active' THEN wi.quantity ELSE 0 END), 0) AS qty
             FROM warehouse_inventory wi
             JOIN warehouses w ON w.id = wi.warehouse_id
             WHERE wi.fruit_id = ?`
          )
          .get(id) as { qty: number };
        const diff = targetQty - (curRow?.qty ?? 0);
        if (diff !== 0) {
          const whId = req.body?.adjustWarehouseId ? Number(req.body.adjustWarehouseId) : null;
          let chosenWhId = whId;
          if (!chosenWhId) {
            if (diff < 0) {
              const richest = db
                .prepare(
                  `SELECT wi.warehouse_id AS wid FROM warehouse_inventory wi
                   JOIN warehouses w ON w.id = wi.warehouse_id AND w.status = 'active'
                   WHERE wi.fruit_id = ? AND wi.quantity >= ?
                   ORDER BY wi.quantity DESC LIMIT 1`
                )
                .get(id, Math.abs(diff)) as { wid: number } | undefined;
              chosenWhId = richest?.wid ?? null;
            }
            if (!chosenWhId) {
              const adminWh = db
                .prepare(
                  `SELECT id FROM warehouses WHERE status = 'active'
                   ORDER BY CASE WHEN owner_user_id = ? THEN 0 ELSE 1 END, id ASC LIMIT 1`
                )
                .get(req.user!.id) as { id: number } | undefined;
              chosenWhId = adminWh?.id ?? null;
            }
          }
          if (!chosenWhId) {
            res.status(400).json({ error: 'Không tìm thấy kho phù hợp để điều chỉnh tồn kho.' });
            return;
          }
          executeAdjustmentTransaction({
            warehouseId: chosenWhId,
            fruitId: id,
            deltaQuantity: diff,
            unitCost: defaultCostPrice ?? existing.default_cost_price,
            performedByUserId: req.user!.id,
            createdByUserId: req.user!.id,
            note: 'Điều chỉnh tồn kho từ quản lý trái',
          });
          broadcast('inventory:updated', { fruitId: id });
        }
      }

      addAuditLog(req.user!.id, 'UPDATE_PRODUCT', 'fruit', existing.sku, `Cập nhật sản phẩm ${name || existing.name}`);
      broadcast('catalog:updated', { fruitId: id });
      res.json({ ok: true });
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Không thể cập nhật sản phẩm.' });
    }
  });

  app.delete('/api/fruits/:id', requireAuth, requireAdmin, (req: AuthRequest, res: Response) => {
    try {
      const id = Number(req.params.id);
      const existing = db
        .prepare(`SELECT id, sku, name FROM fruits WHERE id = ? AND deleted_at IS NULL`)
        .get(id) as { id: number; sku: string; name: string } | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Không tìm thấy sản phẩm.' });
        return;
      }

      db.exec('BEGIN IMMEDIATE');
      try {
        const hasTx = db
          .prepare(`SELECT 1 FROM transaction_items WHERE fruit_id = ? LIMIT 1`)
          .get(id);

        db.prepare(`UPDATE fruits SET base_fruit_id = NULL WHERE base_fruit_id = ?`).run(id);
        db.prepare(`DELETE FROM warehouse_inventory WHERE fruit_id = ?`).run(id);

        if (hasTx) {
          // Soft-delete so historical transactions, bills, and financial reports remain 100% intact
          db.prepare(
            `UPDATE inventory_batches SET remaining_quantity = 0 WHERE fruit_id = ?`
          ).run(id);
          db.prepare(
            `UPDATE fruits SET deleted_at = ?, status = 'hidden', updated_at = ? WHERE id = ?`
          ).run(nowIso(), nowIso(), id);
        } else {
          db.prepare(`DELETE FROM inventory_batches WHERE fruit_id = ?`).run(id);
          db.prepare(`DELETE FROM fruits WHERE id = ?`).run(id);
        }

        addAuditLog(req.user!.id, 'DELETE_PRODUCT', 'fruit', existing.sku, `Xóa sản phẩm ${existing.name}`);
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }

      broadcast('catalog:updated', { fruitId: id });
      broadcast('inventory:updated', { fruitId: id });
      res.json({ ok: true });
    } catch (err: unknown) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Không thể xóa sản phẩm.' });
    }
  });

  // ===========================================================================
  // 5. GIAO DỊCH NHẬP / XUẤT / CHUYỂN KHO / ĐIỀU CHỈNH (ADMIN ONLY!)
  // ===========================================================================
  app.get('/api/transactions', requireAuth, requireAdmin, (req: AuthRequest, res: Response) => {
    const typeFilter = req.query.type ? String(req.query.type) : null;
    const warehouseId = req.query.warehouseId ? Number(req.query.warehouseId) : null;
    const staffId = req.query.staffId ? Number(req.query.staffId) : null;
    const startDate = req.query.startDate ? String(req.query.startDate) : null;
    const endDate = req.query.endDate ? String(req.query.endDate) : null;
    const search = req.query.search ? String(req.query.search).trim() : null;

    const whereClauses: string[] = ['1=1'];
    const params: Array<string | number> = [];

    if (typeFilter && ['import', 'export', 'transfer', 'adjustment'].includes(typeFilter)) {
      whereClauses.push('t.type = ?');
      params.push(typeFilter);
    }
    if (warehouseId) {
      whereClauses.push('(t.source_warehouse_id = ? OR t.target_warehouse_id = ?)');
      params.push(warehouseId, warehouseId);
    }
    if (staffId) {
      whereClauses.push('t.performed_by_user_id = ?');
      params.push(staffId);
    }
    if (startDate) {
      whereClauses.push('t.vn_date >= ?');
      params.push(startDate);
    }
    if (endDate) {
      whereClauses.push('t.vn_date <= ?');
      params.push(endDate);
    }
    if (search) {
      whereClauses.push('(t.code LIKE ? OR t.note LIKE ?)');
      params.push(`%${search}%`, `%${search}%`);
    }

    const txRows = db
      .prepare(
        `SELECT
           t.id, t.code, t.type,
           COALESCE(t.status, 'completed') AS status,
           t.source_warehouse_id AS sourceWarehouseId, sw.name AS sourceWarehouseName,
           t.target_warehouse_id AS targetWarehouseId, tw.name AS targetWarehouseName,
           t.performed_by_user_id AS performedByUserId, pu.display_name AS performedByName, pu.role AS performedByRole,
           t.created_by_user_id AS createdByUserId, cu.display_name AS createdByName,
           t.total_quantity AS totalQuantity,
           t.total_revenue AS totalRevenue,
           t.total_cost AS totalCost,
           t.total_profit AS totalProfit,
           t.transaction_date AS transactionDate,
           t.vn_date AS vnDate,
           t.note, t.created_at AS createdAt, t.updated_at AS updatedAt
         FROM transactions t
         LEFT JOIN warehouses sw ON sw.id = t.source_warehouse_id
         LEFT JOIN warehouses tw ON tw.id = t.target_warehouse_id
         JOIN users pu ON pu.id = t.performed_by_user_id
         JOIN users cu ON cu.id = t.created_by_user_id
         WHERE ${whereClauses.join(' AND ')}
         ORDER BY t.transaction_date DESC, t.id DESC
         LIMIT 200`
      )
      .all(...params) as Array<Record<string, unknown>>;

    const itemStmt = db.prepare(
      `SELECT
         ti.id, ti.fruit_id AS fruitId, f.sku, f.name AS fruitName,
         f.product_type AS productType, f.fruit_category AS fruitCategory, f.skin_name AS skinName, f.image_url AS imageUrl,
         ti.quantity, ti.unit_cost AS unitCost, ti.unit_sale_price AS unitSalePrice,
         ti.line_revenue AS lineRevenue, ti.line_cost AS lineCost, ti.line_profit AS lineProfit
       FROM transaction_items ti
       JOIN fruits f ON f.id = ti.fruit_id
       WHERE ti.transaction_id = ?`
    );

    const billStmt = db.prepare(
      `SELECT id, transaction_id AS transactionId, image_url AS imageUrl, original_filename AS originalFilename, note, created_at AS createdAt
       FROM transaction_bills WHERE transaction_id = ?`
    );

    const transactions = txRows.map((tx) => ({
      ...tx,
      items: itemStmt.all(Number(tx.id)),
      bills: billStmt.all(Number(tx.id)),
    }));

    res.json({ transactions });
  });

  app.post('/api/transactions/import', requireAuth, requireAdmin, (req: AuthRequest, res: Response) => {
    try {
      const result = executeImportTransaction({
        targetWarehouseId: Number(req.body?.targetWarehouseId),
        fruitId: req.body?.fruitId ? Number(req.body.fruitId) : null,
        fruitName: req.body?.fruitName ? String(req.body.fruitName) : null,
        productType: req.body?.productType === 'skin' ? 'skin' : req.body?.productType === 'normal' ? 'normal' : undefined,
        fruitCategory:
          req.body?.fruitCategory === 'skin' || req.body?.fruitCategory === 'new_update' || req.body?.fruitCategory === 'normal'
            ? req.body.fruitCategory
            : undefined,
        skinName: req.body?.skinName ? String(req.body.skinName) : null,
        salePrice: req.body?.salePrice !== undefined ? Number(req.body.salePrice) : undefined,
        quantity: Number(req.body?.quantity),
        unitCost: Number(req.body?.unitCost),
        performedByUserId: Number(req.body?.performedByUserId || req.user!.id),
        createdByUserId: req.user!.id,
        transactionDate: req.body?.transactionDate ? String(req.body.transactionDate) : undefined,
        note: req.body?.note ? String(req.body.note) : '',
        billImageUrl: sanitizeImageUrl(req.body?.billImageUrl),
        billFilename: req.body?.billFilename ? String(req.body.billFilename) : null,
        idempotencyKey: req.body?.idempotencyKey ? String(req.body.idempotencyKey) : null,
      });
      if (result.fruitCreated) broadcast('catalog:updated', {});
      broadcast('inventory:updated', { transactionId: result.transactionId });
      res.status(201).json(result);
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Lỗi nhập kho.' });
    }
  });

  app.post('/api/transactions/export', requireAuth, requireAdmin, (req: AuthRequest, res: Response) => {
    try {
      const result = executeExportTransaction({
        sourceWarehouseId: Number(req.body?.sourceWarehouseId),
        fruitId: req.body?.fruitId ? Number(req.body.fruitId) : null,
        fruitName: req.body?.fruitName ? String(req.body.fruitName) : null,
        productType: req.body?.productType === 'skin' ? 'skin' : req.body?.productType === 'normal' ? 'normal' : undefined,
        fruitCategory:
          req.body?.fruitCategory === 'skin' || req.body?.fruitCategory === 'new_update' || req.body?.fruitCategory === 'normal'
            ? req.body.fruitCategory
            : undefined,
        skinName: req.body?.skinName ? String(req.body.skinName) : null,
        quantity: Number(req.body?.quantity),
        unitSalePrice: Number(req.body?.unitSalePrice),
        unitCost: req.body?.unitCost !== undefined && req.body?.unitCost !== '' ? Number(req.body.unitCost) : undefined,
        performedByUserId: Number(req.body?.performedByUserId || req.user!.id),
        createdByUserId: req.user!.id,
        transactionDate: req.body?.transactionDate ? String(req.body.transactionDate) : undefined,
        note: req.body?.note ? String(req.body.note) : '',
        billImageUrl: sanitizeImageUrl(req.body?.billImageUrl),
        billFilename: req.body?.billFilename ? String(req.body.billFilename) : null,
        idempotencyKey: req.body?.idempotencyKey ? String(req.body.idempotencyKey) : null,
      });
      if (result.fruitCreated) broadcast('catalog:updated', {});
      broadcast('inventory:updated', { transactionId: result.transactionId });
      res.status(201).json(result);
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Lỗi xuất kho.' });
    }
  });

  app.post('/api/transactions/transfer', requireAuth, requireAdmin, (req: AuthRequest, res: Response) => {
    try {
      const result = executeTransferTransaction({
        sourceWarehouseId: Number(req.body?.sourceWarehouseId),
        targetWarehouseId: Number(req.body?.targetWarehouseId),
        fruitId: req.body?.fruitId ? Number(req.body.fruitId) : null,
        fruitName: req.body?.fruitName ? String(req.body.fruitName) : null,
        productType: req.body?.productType === 'skin' ? 'skin' : req.body?.productType === 'normal' ? 'normal' : undefined,
        fruitCategory:
          req.body?.fruitCategory === 'skin' || req.body?.fruitCategory === 'new_update' || req.body?.fruitCategory === 'normal'
            ? req.body.fruitCategory
            : undefined,
        skinName: req.body?.skinName ? String(req.body.skinName) : null,
        quantity: Number(req.body?.quantity),
        performedByUserId: Number(req.body?.performedByUserId || req.user!.id),
        createdByUserId: req.user!.id,
        transactionDate: req.body?.transactionDate ? String(req.body.transactionDate) : undefined,
        note: req.body?.note ? String(req.body.note) : '',
        billImageUrl: sanitizeImageUrl(req.body?.billImageUrl),
        billFilename: req.body?.billFilename ? String(req.body.billFilename) : null,
        idempotencyKey: req.body?.idempotencyKey ? String(req.body.idempotencyKey) : null,
      });
      broadcast('inventory:updated', { transactionId: result.transactionId });
      res.status(201).json(result);
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Lỗi chuyển kho.' });
    }
  });

  app.post('/api/transactions/adjustment', requireAuth, requireAdmin, (req: AuthRequest, res: Response) => {
    try {
      const result = executeAdjustmentTransaction({
        warehouseId: Number(req.body?.warehouseId),
        fruitId: req.body?.fruitId ? Number(req.body.fruitId) : null,
        fruitName: req.body?.fruitName ? String(req.body.fruitName) : null,
        productType: req.body?.productType === 'skin' ? 'skin' : req.body?.productType === 'normal' ? 'normal' : undefined,
        fruitCategory:
          req.body?.fruitCategory === 'skin' || req.body?.fruitCategory === 'new_update' || req.body?.fruitCategory === 'normal'
            ? req.body.fruitCategory
            : undefined,
        skinName: req.body?.skinName ? String(req.body.skinName) : null,
        deltaQuantity: Number(req.body?.deltaQuantity),
        unitCost: req.body?.unitCost !== undefined ? Number(req.body.unitCost) : undefined,
        salePrice: req.body?.salePrice !== undefined ? Number(req.body.salePrice) : undefined,
        performedByUserId: Number(req.body?.performedByUserId || req.user!.id),
        createdByUserId: req.user!.id,
        transactionDate: req.body?.transactionDate ? String(req.body.transactionDate) : undefined,
        note: String(req.body?.note || ''),
        billImageUrl: sanitizeImageUrl(req.body?.billImageUrl),
        billFilename: req.body?.billFilename ? String(req.body.billFilename) : null,
        idempotencyKey: req.body?.idempotencyKey ? String(req.body.idempotencyKey) : null,
      });
      if (result.fruitCreated) broadcast('catalog:updated', {});
      broadcast('inventory:updated', { transactionId: result.transactionId });
      res.status(201).json(result);
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Lỗi điều chỉnh kho.' });
    }
  });

  app.patch('/api/transactions/:id', requireAuth, requireAdmin, (req: AuthRequest, res: Response) => {
    try {
      const txId = Number(req.params.id);
      const result = editTransactionAndRecalculate(txId, req.user!.id, {
        fruitId: req.body?.fruitId ? Number(req.body.fruitId) : undefined,
        fruitName: req.body?.fruitName ? String(req.body.fruitName) : undefined,
        productType: req.body?.productType === 'skin' ? 'skin' : req.body?.productType === 'normal' ? 'normal' : undefined,
        fruitCategory:
          req.body?.fruitCategory === 'skin' || req.body?.fruitCategory === 'new_update' || req.body?.fruitCategory === 'normal'
            ? req.body.fruitCategory
            : undefined,
        skinName: req.body?.skinName ? String(req.body.skinName) : undefined,
        quantity: req.body?.quantity !== undefined ? Number(req.body.quantity) : undefined,
        unitCost: req.body?.unitCost !== undefined ? Number(req.body.unitCost) : undefined,
        unitSalePrice: req.body?.unitSalePrice !== undefined ? Number(req.body.unitSalePrice) : undefined,
        sourceWarehouseId:
          req.body?.sourceWarehouseId !== undefined
            ? req.body.sourceWarehouseId
              ? Number(req.body.sourceWarehouseId)
              : null
            : undefined,
        targetWarehouseId:
          req.body?.targetWarehouseId !== undefined
            ? req.body.targetWarehouseId
              ? Number(req.body.targetWarehouseId)
              : null
            : undefined,
        performedByUserId: req.body?.performedByUserId ? Number(req.body.performedByUserId) : undefined,
        transactionDate: req.body?.transactionDate ? String(req.body.transactionDate) : undefined,
        note: req.body?.note !== undefined ? String(req.body.note) : undefined,
      });
      broadcast('inventory:updated', { transactionId: txId });
      broadcast('catalog:updated', {});
      res.json(result);
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Không thể sửa giao dịch.' });
    }
  });

  app.post('/api/transactions/:id/cancel', requireAuth, requireAdmin, (req: AuthRequest, res: Response) => {
    try {
      const txId = Number(req.params.id);
      const reason = req.body?.reason ? String(req.body.reason) : '';
      const result = cancelTransactionAndRecalculate(txId, req.user!.id, reason);
      broadcast('inventory:updated', { transactionId: txId });
      res.json(result);
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Không thể hủy giao dịch.' });
    }
  });

  // ===========================================================================
  // 6. BILL GIAO DỊCH (ADMIN ONLY, IMMUTABLE HISTORY)
  // ===========================================================================
  app.get('/api/bills', requireAuth, requireAdmin, (req: AuthRequest, res: Response) => {
    const search = req.query.search ? String(req.query.search).trim() : null;
    const typeFilter = req.query.type ? String(req.query.type) : null;
    const warehouseId = req.query.warehouseId ? Number(req.query.warehouseId) : null;
    const staffId = req.query.staffId ? Number(req.query.staffId) : null;
    const vnDate = req.query.date ? String(req.query.date) : null;

    const where: string[] = ['1=1'];
    const params: Array<string | number> = [];

    if (search) {
      where.push('(t.code LIKE ? OR f.name LIKE ? OR b.note LIKE ?)');
      params.push(`%${search}%`, `%${search}%`, `%${search}%`);
    }
    if (typeFilter && ['import', 'export', 'transfer', 'adjustment'].includes(typeFilter)) {
      where.push('t.type = ?');
      params.push(typeFilter);
    }
    if (warehouseId) {
      where.push('(t.source_warehouse_id = ? OR t.target_warehouse_id = ?)');
      params.push(warehouseId, warehouseId);
    }
    if (staffId) {
      where.push('t.performed_by_user_id = ?');
      params.push(staffId);
    }
    if (vnDate) {
      where.push('t.vn_date = ?');
      params.push(vnDate);
    }

    const bills = db
      .prepare(
        `SELECT
            b.id,
            b.transaction_id AS transactionId,
            t.code AS transactionCode,
            t.type AS transactionType,
            COALESCE(t.status, 'completed') AS transactionStatus,
            t.vn_date AS vnDate,
            t.transaction_date AS transactionDate,
            pu.display_name AS performedByName,
            pu.role AS performedByRole,
            CASE
              WHEN t.type = 'import' THEN COALESCE(tw.name, '')
              WHEN t.type = 'export' THEN COALESCE(sw.name, '')
              WHEN t.type = 'transfer' THEN COALESCE(sw.name, '') || ' → ' || COALESCE(tw.name, '')
              ELSE COALESCE(sw.name, tw.name, '')
            END AS warehouseLabel,
            CASE
              WHEN f.product_type = 'skin' AND f.skin_name IS NOT NULL THEN f.name || ' (' || f.skin_name || ')'
              ELSE COALESCE(f.name, 'Sản phẩm')
            END AS fruitSummary,
            t.total_quantity AS totalQuantity,
            COALESCE(ti.unit_cost, 0) AS unitCost,
            COALESCE(ti.unit_sale_price, 0) AS unitSalePrice,
            CASE WHEN t.type = 'export' THEN t.total_revenue ELSE t.total_cost END AS totalAmount,
            t.total_cost AS totalCost,
            t.total_profit AS totalProfit,
            b.image_url AS imageUrl,
            b.original_filename AS originalFilename,
            COALESCE(NULLIF(b.note, ''), t.note) AS note,
            b.created_at AS createdAt
          FROM transaction_bills b
          JOIN transactions t ON t.id = b.transaction_id
          JOIN users pu ON pu.id = t.performed_by_user_id
          LEFT JOIN warehouses sw ON sw.id = t.source_warehouse_id
          LEFT JOIN warehouses tw ON tw.id = t.target_warehouse_id
          LEFT JOIN transaction_items ti ON ti.transaction_id = t.id
          LEFT JOIN fruits f ON f.id = ti.fruit_id
          WHERE ${where.join(' AND ')}
          ORDER BY t.transaction_date DESC, b.id DESC
          LIMIT 250`
      )
      .all(...params);

    res.json({ bills });
  });

  app.post('/api/bills/:transactionId', requireAuth, requireAdmin, (req: AuthRequest, res: Response) => {
    const transactionId = Number(req.params.transactionId);
    const imageUrl = sanitizeImageUrl(req.body?.imageUrl);
    const originalFilename = String(req.body?.originalFilename || 'bill.png').trim();
    const note = String(req.body?.note || '').trim();

    if (!imageUrl) {
      res.status(400).json({ error: 'Vui lòng tải lên hình ảnh bill hợp lệ.' });
      return;
    }

    const tx = db
      .prepare(`SELECT id, code FROM transactions WHERE id = ?`)
      .get(transactionId) as { id: number; code: string } | undefined;
    if (!tx) {
      res.status(404).json({ error: 'Giao dịch không tồn tại.' });
      return;
    }

    const info = db
      .prepare(
        `INSERT INTO transaction_bills (transaction_id, image_url, original_filename, uploaded_by_user_id, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(transactionId, imageUrl, originalFilename, req.user!.id, note, nowIso());

    addAuditLog(req.user!.id, 'UPLOAD_BILL', 'bill', tx.code, `Đính kèm ảnh bill cho giao dịch ${tx.code}`);
    res.status(201).json({ id: Number(info.lastInsertRowid) });
  });

  // ===========================================================================
  // 7. ANALYTICS & REVENUE (ADMIN ONLY — STRICT 403 FOR STAFF)
  // ===========================================================================
  app.get('/api/analytics', requireAuth, requireAdmin, (req: AuthRequest, res: Response) => {
    const preset = String(req.query.preset || 'last7');
    const startDate = req.query.startDate ? String(req.query.startDate) : undefined;
    const endDate = req.query.endDate ? String(req.query.endDate) : undefined;
    const dashboard = computeAnalyticsDashboard(preset, startDate, endDate);
    res.json(dashboard);
  });

  // ===========================================================================
  // 8. USERS & STAFF MANAGEMENT
  // ===========================================================================
  app.get('/api/users', requireAuth, (req: AuthRequest, res: Response) => {
    const isAdmin = req.user?.role === 'admin';
    if (!isAdmin) {
      // Staff only get minimal active directory for chat & owner display
      const rows = db
        .prepare(
          `SELECT id, username, display_name AS displayName, role, avatar_url AS avatarUrl, status
           FROM users WHERE status = 'active'
           ORDER BY role ASC, display_name ASC`
        )
        .all();
      res.json({ users: rows });
      return;
    }

    const rows = db
      .prepare(
        `SELECT
           u.id, u.username, u.display_name AS displayName, u.role,
           u.avatar_url AS avatarUrl, u.status, u.created_at AS createdAt,
           w.id AS warehouseId, w.name AS warehouseName,
           (SELECT COUNT(*) FROM transactions t WHERE t.performed_by_user_id = u.id) AS transactionCount,
           (SELECT COUNT(*) FROM messages m WHERE m.sender_id = u.id) AS messageCount
         FROM users u
         LEFT JOIN warehouses w ON w.owner_user_id = u.id AND w.status = 'active'
         ORDER BY CASE WHEN u.role = 'admin' THEN 0 ELSE 1 END, u.id ASC`
      )
      .all();

    res.json({ users: rows });
  });

  app.post('/api/users', requireAuth, requireAdmin, (req: AuthRequest, res: Response) => {
    try {
      const username = String(req.body?.username || '').trim().toLowerCase();
      const displayName = String(req.body?.displayName || '').trim();
      const password = String(req.body?.password || '');
      const avatarUrl = sanitizeImageUrl(req.body?.avatarUrl);
      const createWarehouse = Boolean(req.body?.createWarehouse);
      const warehouseName = String(req.body?.warehouseName || `Kho ${displayName}`).trim();

      // Explicitly block creating any second ADMIN account
      if (req.body?.role && req.body.role !== 'staff') {
        res.status(403).json({ error: 'Hệ thống chỉ cho phép duy nhất 1 tài khoản ADMIN.' });
        return;
      }

      if (!/^[a-z0-9_.-]{3,32}$/.test(username)) {
        res.status(400).json({ error: 'Tên đăng nhập chỉ gồm chữ thường, số, . _ - (3-32 ký tự).' });
        return;
      }
      if (displayName.length < 2 || displayName.length > 50) {
        res.status(400).json({ error: 'Tên hiển thị phải từ 2 đến 50 ký tự.' });
        return;
      }
      if (password.length < 6) {
        res.status(400).json({ error: 'Mật khẩu phải tối thiểu 6 ký tự.' });
        return;
      }

      const now = nowIso();
      const passwordHash = hashPassword(password);

      db.exec('BEGIN IMMEDIATE');
      try {
        const info = db
          .prepare(
            `INSERT INTO users (username, display_name, password_hash, role, avatar_url, status, created_at, updated_at)
             VALUES (?, ?, ?, 'staff', ?, 'active', ?, ?)`
          )
          .run(username, displayName, passwordHash, avatarUrl, now, now);

        const newUserId = Number(info.lastInsertRowid);
        ensureGroupChatMembership(newUserId);

        if (createWarehouse && warehouseName.length >= 2) {
          db.prepare(
            `INSERT INTO warehouses (name, owner_user_id, description, status, created_at, updated_at)
             VALUES (?, ?, ?, 'active', ?, ?)`
          ).run(warehouseName, newUserId, `Kho riêng của ${displayName}`, now, now);
        }

        addAuditLog(req.user!.id, 'CREATE_STAFF', 'user', username, `Tạo tài khoản nhân viên: ${displayName}`);
        db.exec('COMMIT');

        res.status(201).json({ id: newUserId });
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    } catch (err: unknown) {
      const msg =
        err instanceof Error && err.message.includes('UNIQUE')
          ? 'Tên đăng nhập hoặc tên kho đã tồn tại.'
          : err instanceof Error
            ? err.message
            : 'Không thể tạo nhân viên.';
      res.status(400).json({ error: msg });
    }
  });

  app.patch('/api/users/:id', requireAuth, requireAdmin, (req: AuthRequest, res: Response) => {
    const id = Number(req.params.id);
    const target = db
      .prepare(`SELECT id, username, role, status FROM users WHERE id = ?`)
      .get(id) as { id: number; username: string; role: string; status: string } | undefined;

    if (!target) {
      res.status(404).json({ error: 'Không tìm thấy nhân viên.' });
      return;
    }

    if (req.body?.role && req.body.role !== target.role) {
      res.status(403).json({ error: 'Không được phép thay đổi phân quyền ADMIN.' });
      return;
    }

    const displayName = req.body?.displayName !== undefined ? String(req.body.displayName).trim() : null;
    const avatarUrl = req.body?.avatarUrl !== undefined ? sanitizeImageUrl(req.body.avatarUrl) : undefined;
    const status = req.body?.status === 'active' || req.body?.status === 'locked' ? req.body.status : null;

    if (target.role === 'admin' && status === 'locked') {
      res.status(400).json({ error: 'Không thể khóa tài khoản ADMIN duy nhất.' });
      return;
    }

    db.prepare(
      `UPDATE users SET
         display_name = COALESCE(?, display_name),
         avatar_url = CASE WHEN ? THEN ? ELSE avatar_url END,
         status = COALESCE(?, status),
         updated_at = ?
       WHERE id = ?`
    ).run(
      displayName,
      avatarUrl !== undefined ? 1 : 0,
      avatarUrl ?? null,
      status,
      nowIso(),
      id
    );

    if (req.body?.assignWarehouseId) {
      const whId = Number(req.body.assignWarehouseId);
      db.prepare(`UPDATE warehouses SET owner_user_id = ?, updated_at = ? WHERE id = ?`).run(
        id,
        nowIso(),
        whId
      );
    }

    addAuditLog(req.user!.id, 'UPDATE_USER', 'user', target.username, `Cập nhật tài khoản ${target.username}`);
    res.json({ ok: true });
  });

  app.post('/api/users/:id/reset-password', requireAuth, requireAdmin, (req: AuthRequest, res: Response) => {
    const id = Number(req.params.id);
    const newPassword = String(req.body?.newPassword || '');
    if (newPassword.length < 6) {
      res.status(400).json({ error: 'Mật khẩu mới phải tối thiểu 6 ký tự.' });
      return;
    }

    const target = db
      .prepare(`SELECT id, username, role FROM users WHERE id = ?`)
      .get(id) as { id: number; username: string; role: string } | undefined;
    if (!target) {
      res.status(404).json({ error: 'Không tìm thấy tài khoản.' });
      return;
    }
    if (target.role === 'admin' && hasEnvAdminPasscode()) {
      res.status(400).json({ error: 'Mật khẩu ADMIN đang dùng biến môi trường ADMIN_PASSCODE.' });
      return;
    }

    db.prepare(`UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?`).run(
      hashPassword(newPassword),
      nowIso(),
      id
    );
    addAuditLog(req.user!.id, 'RESET_PASSWORD', 'user', target.username, `Đổi mật khẩu cho ${target.username}`);
    res.json({ ok: true });
  });

  // ===========================================================================
  // 9. CHAT NỘI BỘ REAL-TIME
  // ===========================================================================
  app.get('/api/chat/rooms', requireAuth, (req: AuthRequest, res: Response) => {
    const userId = req.user!.id;
    ensureGroupChatMembership(userId);

    const rooms = db
      .prepare(
        `SELECT
           r.id, r.type, r.name,
           cm.last_read_at AS lastReadAt,
           (SELECT m.content FROM messages m WHERE m.room_id = r.id ORDER BY m.created_at DESC, m.id DESC LIMIT 1) AS lastContent,
           (SELECT m.image_url FROM messages m WHERE m.room_id = r.id ORDER BY m.created_at DESC, m.id DESC LIMIT 1) AS lastImage,
           (SELECT m.created_at FROM messages m WHERE m.room_id = r.id ORDER BY m.created_at DESC, m.id DESC LIMIT 1) AS lastMessageAt,
           (SELECT COUNT(*) FROM messages m WHERE m.room_id = r.id AND m.created_at > cm.last_read_at AND m.sender_id != ?) AS unreadCount
         FROM chat_rooms r
         JOIN chat_members cm ON cm.room_id = r.id AND cm.user_id = ?
         ORDER BY r.type ASC, COALESCE(lastMessageAt, r.created_at) DESC`
      )
      .all(userId, userId) as Array<{
      id: number;
      type: 'group' | 'direct';
      name: string;
      lastReadAt: string;
      lastContent: string | null;
      lastImage: string | null;
      lastMessageAt: string | null;
      unreadCount: number;
    }>;

    const otherMemberStmt = db.prepare(
      `SELECT u.id, u.display_name AS displayName, u.avatar_url AS avatarUrl, u.role
       FROM chat_members cm
       JOIN users u ON u.id = cm.user_id
       WHERE cm.room_id = ? AND cm.user_id != ?
       LIMIT 1`
    );

    const result = rooms.map((r) => {
      let other: { id: number; displayName: string; avatarUrl: string | null; role: 'admin' | 'staff' } | undefined;
      if (r.type === 'direct') {
        other = otherMemberStmt.get(r.id, userId) as typeof other;
      }
      return {
        id: r.id,
        type: r.type,
        name: r.type === 'direct' && other ? other.displayName : r.name,
        otherUserId: other?.id ?? null,
        otherUserName: other?.displayName ?? null,
        otherUserAvatar: other?.avatarUrl ?? null,
        otherUserRole: other?.role ?? null,
        lastMessage: r.lastContent || (r.lastImage ? '[Hình ảnh]' : null),
        lastMessageAt: r.lastMessageAt,
        unreadCount: r.unreadCount,
      };
    });

    res.json({ rooms: result });
  });

  app.post('/api/chat/direct', requireAuth, (req: AuthRequest, res: Response) => {
    const myId = req.user!.id;
    const targetUserId = Number(req.body?.targetUserId);
    if (!targetUserId || targetUserId === myId) {
      res.status(400).json({ error: 'Người nhận không hợp lệ.' });
      return;
    }
    const targetUser = db
      .prepare(`SELECT id, display_name FROM users WHERE id = ? AND status = 'active'`)
      .get(targetUserId) as { id: number; display_name: string } | undefined;
    if (!targetUser) {
      res.status(404).json({ error: 'Người dùng không tồn tại hoặc đã bị khóa.' });
      return;
    }

    const low = Math.min(myId, targetUserId);
    const high = Math.max(myId, targetUserId);
    const directKey = `dm:${low}:${high}`;

    let room = db
      .prepare(`SELECT id FROM chat_rooms WHERE direct_key = ?`)
      .get(directKey) as { id: number } | undefined;

    if (!room) {
      const now = nowIso();
      const info = db
        .prepare(
          `INSERT INTO chat_rooms (type, name, direct_key, created_by_user_id, created_at)
           VALUES ('direct', ?, ?, ?, ?)`
        )
        .run(`DM ${low}-${high}`, directKey, myId, now);
      const newRoomId = Number(info.lastInsertRowid);
      db.prepare(`INSERT OR IGNORE INTO chat_members (room_id, user_id, last_read_at) VALUES (?, ?, ?)`).run(
        newRoomId,
        myId,
        now
      );
      db.prepare(`INSERT OR IGNORE INTO chat_members (room_id, user_id, last_read_at) VALUES (?, ?, ?)`).run(
        newRoomId,
        targetUserId,
        '1970-01-01T00:00:00.000Z'
      );
      room = { id: newRoomId };
    }

    res.json({ roomId: room.id });
  });

  app.get('/api/chat/rooms/:roomId/messages', requireAuth, (req: AuthRequest, res: Response) => {
    const roomId = Number(req.params.roomId);
    const membership = db
      .prepare(`SELECT id FROM chat_members WHERE room_id = ? AND user_id = ?`)
      .get(roomId, req.user!.id);
    if (!membership) {
      res.status(403).json({ error: 'Bạn không thuộc phòng chat này.' });
      return;
    }

    const messages = db
      .prepare(
        `SELECT
           m.id, m.room_id AS roomId, m.sender_id AS senderId,
           u.display_name AS senderName, u.role AS senderRole, u.avatar_url AS senderAvatar,
           m.content, m.image_url AS imageUrl, m.created_at AS createdAt
         FROM messages m
         JOIN users u ON u.id = m.sender_id
         WHERE m.room_id = ?
         ORDER BY m.created_at ASC, m.id ASC
         LIMIT 200`
      )
      .all(roomId);

    db.prepare(`UPDATE chat_members SET last_read_at = ? WHERE room_id = ? AND user_id = ?`).run(
      nowIso(),
      roomId,
      req.user!.id
    );

    res.json({ messages });
  });

  app.post('/api/chat/rooms/:roomId/messages', requireAuth, (req: AuthRequest, res: Response) => {
    const roomId = Number(req.params.roomId);
    const content = String(req.body?.content || '').trim();
    const imageUrl = sanitizeImageUrl(req.body?.imageUrl);

    if (!content && !imageUrl) {
      res.status(400).json({ error: 'Nội dung tin nhắn không được để trống.' });
      return;
    }

    const membership = db
      .prepare(`SELECT id FROM chat_members WHERE room_id = ? AND user_id = ?`)
      .get(roomId, req.user!.id);
    if (!membership) {
      res.status(403).json({ error: 'Bạn không có quyền gửi tin vào phòng này.' });
      return;
    }

    const now = nowIso();
    const info = db
      .prepare(
        `INSERT INTO messages (room_id, sender_id, content, image_url, created_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(roomId, req.user!.id, content, imageUrl, now);

    const messageId = Number(info.lastInsertRowid);
    db.prepare(`UPDATE chat_members SET last_read_at = ? WHERE room_id = ? AND user_id = ?`).run(
      now,
      roomId,
      req.user!.id
    );

    const payload = {
      id: messageId,
      roomId,
      senderId: req.user!.id,
      senderName: req.user!.displayName,
      senderRole: req.user!.role,
      senderAvatar: req.user!.avatarUrl,
      content,
      imageUrl,
      createdAt: now,
    };

    const memberRows = db
      .prepare(`SELECT user_id FROM chat_members WHERE room_id = ?`)
      .all(roomId) as Array<{ user_id: number }>;
    const memberIds = memberRows.map((m) => m.user_id);

    broadcast('chat:message', payload, memberIds);
    res.status(201).json({ message: payload });
  });

  app.post('/api/chat/rooms/:roomId/read', requireAuth, (req: AuthRequest, res: Response) => {
    const roomId = Number(req.params.roomId);
    db.prepare(`UPDATE chat_members SET last_read_at = ? WHERE room_id = ? AND user_id = ?`).run(
      nowIso(),
      roomId,
      req.user!.id
    );
    res.json({ ok: true });
  });

  app.delete('/api/chat/messages/:msgId', requireAuth, requireAdmin, (req: AuthRequest, res: Response) => {
    const msgId = Number(req.params.msgId);
    const msg = db.prepare(`SELECT id, room_id FROM messages WHERE id = ?`).get(msgId) as
      | { id: number; room_id: number }
      | undefined;
    if (!msg) {
      res.status(404).json({ error: 'Tin nhắn không tồn tại.' });
      return;
    }
    db.prepare(`DELETE FROM messages WHERE id = ?`).run(msgId);
    addAuditLog(req.user!.id, 'DELETE_CHAT_MESSAGE', 'message', msgId, `Xóa tin nhắn #${msgId}`);
    broadcast('chat:deleted', { id: msgId, roomId: msg.room_id });
    res.json({ ok: true });
  });

  // ===========================================================================
  // 10. NOTIFICATIONS, AUDIT LOGS & SETTINGS
  // ===========================================================================
  app.get('/api/notifications', requireAuth, (req: AuthRequest, res: Response) => {
    const userId = req.user!.id;
    const rows = db
      .prepare(
        `SELECT
           n.id, n.title, n.body, n.type,
           u.display_name AS createdByName,
           u.role AS createdByRole,
           n.created_at AS createdAt,
           CASE WHEN nr.notification_id IS NOT NULL THEN 1 ELSE 0 END AS isRead
         FROM notifications n
         JOIN users u ON u.id = n.created_by_user_id
         LEFT JOIN notification_reads nr ON nr.notification_id = n.id AND nr.user_id = ?
         WHERE n.target_user_id IS NULL OR n.target_user_id = ?
         ORDER BY n.created_at DESC, n.id DESC
         LIMIT 50`
      )
      .all(userId, userId) as Array<Record<string, unknown>>;

    res.json({
      notifications: rows.map((r) => ({
        ...r,
        isRead: Boolean(r.isRead),
      })),
    });
  });

  app.post('/api/notifications', requireAuth, requireAdmin, (req: AuthRequest, res: Response) => {
    const title = String(req.body?.title || '').trim();
    const body = String(req.body?.body || '').trim();
    const targetUserId = req.body?.targetUserId ? Number(req.body.targetUserId) : null;

    if (!title || !body) {
      res.status(400).json({ error: 'Tiêu đề và nội dung thông báo không được để trống.' });
      return;
    }

    const notifId = addSystemNotification(req.user!.id, title, body, 'announcement', targetUserId);
    addAuditLog(req.user!.id, 'SEND_NOTIFICATION', 'notification', notifId, `Gửi thông báo: ${title}`);
    broadcast(
      'notification:new',
      { id: notifId, title, body },
      targetUserId ? [targetUserId, req.user!.id] : undefined
    );

    res.status(201).json({ id: notifId });
  });

  app.post('/api/notifications/read-all', requireAuth, (req: AuthRequest, res: Response) => {
    const userId = req.user!.id;
    const now = nowIso();
    const unread = db
      .prepare(
        `SELECT n.id FROM notifications n
         LEFT JOIN notification_reads nr ON nr.notification_id = n.id AND nr.user_id = ?
         WHERE (n.target_user_id IS NULL OR n.target_user_id = ?) AND nr.notification_id IS NULL`
      )
      .all(userId, userId) as Array<{ id: number }>;

    const ins = db.prepare(
      `INSERT OR IGNORE INTO notification_reads (notification_id, user_id, read_at) VALUES (?, ?, ?)`
    );
    for (const row of unread) ins.run(row.id, userId, now);
    res.json({ ok: true });
  });

  app.get('/api/audit-logs', requireAuth, requireAdmin, (_req: AuthRequest, res: Response) => {
    const logs = db
      .prepare(
        `SELECT
           a.id, a.actor_user_id AS actorUserId, u.display_name AS actorName, u.role AS actorRole,
           a.action, a.target_type AS targetType, a.target_id AS targetId,
           a.details, a.created_at AS createdAt
         FROM audit_logs a
         JOIN users u ON u.id = a.actor_user_id
         ORDER BY a.id DESC
         LIMIT 150`
      )
      .all();
    res.json({ logs });
  });

  app.get('/api/settings', requireAuth, (_req: AuthRequest, res: Response) => {
    const rows = db.prepare(`SELECT key, value FROM site_settings`).all() as Array<{
      key: string;
      value: string;
    }>;
    const settings: Record<string, string> = {};
    for (const r of rows) settings[r.key] = r.value;
    res.json({ settings });
  });

  app.patch('/api/settings', requireAuth, requireAdmin, (req: AuthRequest, res: Response) => {
    const allowed = ['company_name', 'company_notice', 'currency'];
    const now = nowIso();
    const upsert = db.prepare(
      `INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    );

    for (const key of allowed) {
      if (req.body?.[key] !== undefined) {
        upsert.run(key, String(req.body[key]).trim(), now);
      }
    }
    addAuditLog(req.user!.id, 'UPDATE_SETTINGS', 'settings', 'site', 'Cập nhật cài đặt hệ thống');
    res.json({ ok: true, vnDate: toVnDate() });
  });
}
