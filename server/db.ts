import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = path.resolve(process.cwd(), 'data');
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');

for (const sub of ['fruits', 'bills', 'chat', 'avatars']) {
  fs.mkdirSync(path.join(UPLOADS_DIR, sub), { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'kienplus7979.db');

export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;
`);

export function initDatabase() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin', 'staff')),
      avatar_url TEXT,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'locked')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- Enforce at most ONE admin account at database level
    CREATE UNIQUE INDEX IF NOT EXISTS idx_single_admin
      ON users(role) WHERE role = 'admin';

    CREATE TABLE IF NOT EXISTS warehouses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      owner_user_id INTEGER NOT NULL REFERENCES users(id),
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS fruits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sku TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      product_type TEXT NOT NULL CHECK (product_type IN ('normal', 'skin')),
      fruit_category TEXT NOT NULL DEFAULT 'normal' CHECK (fruit_category IN ('normal', 'skin', 'new_update')),
      base_fruit_id INTEGER REFERENCES fruits(id),
      skin_name TEXT,
      image_url TEXT,
      description TEXT NOT NULL DEFAULT '',
      default_cost_price REAL NOT NULL DEFAULT 0 CHECK (default_cost_price >= 0),
      sale_price REAL NOT NULL DEFAULT 0 CHECK (sale_price >= 0),
      stock_managed INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'hidden')),
      deleted_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS warehouse_inventory (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      fruit_id INTEGER NOT NULL REFERENCES fruits(id),
      quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(warehouse_id, fruit_id)
    );

    CREATE TABLE IF NOT EXISTS transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      type TEXT NOT NULL CHECK (type IN ('import', 'export', 'transfer', 'adjustment')),
      source_warehouse_id INTEGER REFERENCES warehouses(id),
      target_warehouse_id INTEGER REFERENCES warehouses(id),
      performed_by_user_id INTEGER NOT NULL REFERENCES users(id),
      created_by_user_id INTEGER NOT NULL REFERENCES users(id),
      total_quantity INTEGER NOT NULL,
      total_revenue REAL NOT NULL DEFAULT 0,
      total_cost REAL NOT NULL DEFAULT 0,
      total_profit REAL NOT NULL DEFAULT 0,
      transaction_date TEXT NOT NULL,
      vn_date TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'cancelled')),
      updated_at TEXT,
      idempotency_key TEXT UNIQUE,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS inventory_batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      fruit_id INTEGER NOT NULL REFERENCES fruits(id),
      initial_quantity INTEGER NOT NULL CHECK (initial_quantity > 0),
      remaining_quantity INTEGER NOT NULL CHECK (remaining_quantity >= 0),
      unit_cost REAL NOT NULL CHECK (unit_cost >= 0),
      source_transaction_id INTEGER REFERENCES transactions(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_batches_fifo
      ON inventory_batches(warehouse_id, fruit_id, remaining_quantity, created_at, id);

    CREATE TABLE IF NOT EXISTS transaction_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
      fruit_id INTEGER NOT NULL REFERENCES fruits(id),
      quantity INTEGER NOT NULL,
      unit_cost REAL NOT NULL DEFAULT 0,
      unit_sale_price REAL NOT NULL DEFAULT 0,
      line_revenue REAL NOT NULL DEFAULT 0,
      line_cost REAL NOT NULL DEFAULT 0,
      line_profit REAL NOT NULL DEFAULT 0,
      track_stock INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS transaction_bills (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
      image_url TEXT NOT NULL,
      original_filename TEXT NOT NULL DEFAULT '',
      uploaded_by_user_id INTEGER NOT NULL REFERENCES users(id),
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS chat_rooms (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL CHECK (type IN ('group', 'direct')),
      name TEXT NOT NULL,
      direct_key TEXT UNIQUE,
      created_by_user_id INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS chat_members (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_id INTEGER NOT NULL REFERENCES chat_rooms(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      last_read_at TEXT NOT NULL DEFAULT '1970-01-01T00:00:00.000Z',
      joined_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(room_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_id INTEGER NOT NULL REFERENCES chat_rooms(id) ON DELETE CASCADE,
      sender_id INTEGER NOT NULL REFERENCES users(id),
      content TEXT NOT NULL DEFAULT '',
      image_url TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_messages_room
      ON messages(room_id, created_at, id);

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('catalog', 'transaction', 'announcement', 'system')),
      target_user_id INTEGER REFERENCES users(id),
      created_by_user_id INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS notification_reads (
      notification_id INTEGER NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      read_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (notification_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_user_id INTEGER NOT NULL REFERENCES users(id),
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      details TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS site_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  // Safe non-destructive migrations for existing databases
  const ensureColumn = (table: string, column: string, definition: string) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  };

  ensureColumn('fruits', 'fruit_category', `TEXT NOT NULL DEFAULT 'normal'`);
  ensureColumn('fruits', 'stock_managed', `INTEGER NOT NULL DEFAULT 1`);
  ensureColumn('fruits', 'deleted_at', `TEXT`);
  db.exec(`UPDATE fruits SET fruit_category = 'skin' WHERE product_type = 'skin' AND fruit_category = 'normal'`);

  ensureColumn('transactions', 'status', `TEXT NOT NULL DEFAULT 'completed'`);
  ensureColumn('transactions', 'updated_at', `TEXT`);
  ensureColumn('transaction_items', 'track_stock', `INTEGER NOT NULL DEFAULT 1`);

  // Seed essential initial settings (no fake products or fake transactions)
  const insertSetting = db.prepare(
    `INSERT OR IGNORE INTO site_settings (key, value) VALUES (?, ?)`
  );
  insertSetting.run('company_name', 'KIENPLUS7979');
  insertSetting.run('company_notice', 'Hệ thống quản lý kho Blox Fruits & Doanh thu nội bộ');
  insertSetting.run('currency', 'VND');

  // Ensure default company-wide group chat exists
  const existingGroup = db
    .prepare(`SELECT id FROM chat_rooms WHERE type = 'group' LIMIT 1`)
    .get() as { id: number } | undefined;
  if (!existingGroup) {
    db.prepare(
      `INSERT INTO chat_rooms (type, name) VALUES ('group', 'Chat Toàn Công Ty KIENPLUS7979')`
    ).run();
  }
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

/**
 * Format any Date/ISO string into GMT+7 (Asia/Ho_Chi_Minh) YYYY-MM-DD
 */
export function toVnDate(input?: string | Date): string {
  const date = input ? new Date(input) : new Date();
  const validDate = Number.isNaN(date.getTime()) ? new Date() : date;
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(validDate);
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function addAuditLog(
  actorUserId: number,
  action: string,
  targetType: string,
  targetId: string | number,
  details: string
) {
  db.prepare(
    `INSERT INTO audit_logs (actor_user_id, action, target_type, target_id, details, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(actorUserId, action, targetType, String(targetId), details, nowIso());
}

export function addSystemNotification(
  createdByUserId: number,
  title: string,
  body: string,
  type: 'catalog' | 'transaction' | 'announcement' | 'system',
  targetUserId: number | null = null
) {
  const info = db
    .prepare(
      `INSERT INTO notifications (title, body, type, target_user_id, created_by_user_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(title, body, type, targetUserId, createdByUserId, nowIso());
  return Number(info.lastInsertRowid);
}

export function ensureGroupChatMembership(userId: number) {
  const groupRoom = db
    .prepare(`SELECT id FROM chat_rooms WHERE type = 'group' ORDER BY id ASC LIMIT 1`)
    .get() as { id: number } | undefined;
  if (groupRoom) {
    db.prepare(
      `INSERT OR IGNORE INTO chat_members (room_id, user_id, last_read_at) VALUES (?, ?, ?)`
    ).run(groupRoom.id, userId, nowIso());
  }
}
