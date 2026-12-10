import crypto from 'node:crypto';
import path from 'node:path';
import { Pool, types, type PoolClient, type QueryResult, type QueryResultRow } from 'pg';

// Parse PostgreSQL INT8 (COUNT/SUM of integers) and NUMERIC as JavaScript numbers
types.setTypeParser(20, (val: string) => Number(val));
types.setTypeParser(1700, (val: string) => Number(val));

export const UPLOADS_DIR = path.resolve(process.cwd(), 'data', 'uploads');

let poolInstance: Pool | null = null;
let dbInitialized = false;
let dbInitPromise: Promise<void> | null = null;

export function hasDatabaseUrl(): boolean {
  return Boolean(process.env.DATABASE_URL && process.env.DATABASE_URL.trim().length > 0);
}

export async function ensureDatabaseInitialized(): Promise<void> {
  if (dbInitialized) return;
  if (!dbInitPromise) {
    dbInitPromise = initDatabase()
      .then(() => {
        dbInitialized = true;
      })
      .catch((err) => {
        dbInitPromise = null;
        throw err;
      });
  }
  return dbInitPromise;
}

function shouldUseSsl(connectionString: string): boolean {
  try {
    const parsed = new URL(connectionString);
    const sslMode = parsed.searchParams.get('sslmode')?.toLowerCase();
    if (sslMode === 'disable') return false;
    if (sslMode === 'require' || sslMode === 'verify-full' || sslMode === 'verify-ca') {
      return true;
    }
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1') {
      return false;
    }
    return true;
  } catch {
    return !connectionString.includes('localhost') && !connectionString.includes('127.0.0.1');
  }
}

export function getPool(): Pool {
  if (poolInstance) return poolInstance;
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error(
      'Chưa cấu hình biến môi trường DATABASE_URL cho PostgreSQL (Neon / Render).'
    );
  }
  poolInstance = new Pool({
    connectionString,
    ssl: shouldUseSsl(connectionString) ? { rejectUnauthorized: false } : false,
    max: 15,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 15000,
  });
  return poolInstance;
}

export async function query<T extends QueryResultRow = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
  client?: PoolClient
): Promise<T[]> {
  const executor = client ?? getPool();
  const res = await executor.query<T>(text, params);
  return res.rows;
}

export async function queryOne<T extends QueryResultRow = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
  client?: PoolClient
): Promise<T | undefined> {
  const rows = await query<T>(text, params, client);
  return rows[0];
}

export async function execute(
  text: string,
  params: unknown[] = [],
  client?: PoolClient
): Promise<QueryResult> {
  const executor = client ?? getPool();
  return executor.query(text, params);
}

export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function withLockedTransaction<T>(
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  return withTransaction(async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(797901)');
    return fn(client);
  });
}

export async function initDatabase(): Promise<void> {
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        display_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('admin', 'staff')),
        avatar_url TEXT,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'locked')),
        created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
        updated_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
      );

      CREATE UNIQUE INDEX IF NOT EXISTS idx_single_admin
        ON users(role) WHERE role = 'admin';

      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_lower
        ON users(LOWER(username));

      CREATE TABLE IF NOT EXISTS warehouses (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        owner_user_id INTEGER NOT NULL REFERENCES users(id),
        description TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
        created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
        updated_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
      );

      CREATE TABLE IF NOT EXISTS fruits (
        id SERIAL PRIMARY KEY,
        sku TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        product_type TEXT NOT NULL CHECK (product_type IN ('normal', 'skin')),
        fruit_category TEXT NOT NULL DEFAULT 'normal' CHECK (fruit_category IN ('normal', 'skin', 'new_update')),
        base_fruit_id INTEGER REFERENCES fruits(id),
        skin_name TEXT,
        image_url TEXT,
        description TEXT NOT NULL DEFAULT '',
        default_cost_price DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (default_cost_price >= 0),
        sale_price DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (sale_price >= 0),
        stock_managed INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'hidden')),
        deleted_at TEXT,
        created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
        updated_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
      );

      CREATE TABLE IF NOT EXISTS warehouse_inventory (
        id SERIAL PRIMARY KEY,
        warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
        fruit_id INTEGER NOT NULL REFERENCES fruits(id),
        quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
        updated_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
        UNIQUE(warehouse_id, fruit_id)
      );

      CREATE TABLE IF NOT EXISTS transactions (
        id SERIAL PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        type TEXT NOT NULL CHECK (type IN ('import', 'export', 'transfer', 'adjustment')),
        source_warehouse_id INTEGER REFERENCES warehouses(id),
        target_warehouse_id INTEGER REFERENCES warehouses(id),
        performed_by_user_id INTEGER NOT NULL REFERENCES users(id),
        created_by_user_id INTEGER NOT NULL REFERENCES users(id),
        total_quantity INTEGER NOT NULL,
        total_revenue DOUBLE PRECISION NOT NULL DEFAULT 0,
        total_cost DOUBLE PRECISION NOT NULL DEFAULT 0,
        total_profit DOUBLE PRECISION NOT NULL DEFAULT 0,
        transaction_date TEXT NOT NULL,
        vn_date TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'cancelled')),
        updated_at TEXT,
        idempotency_key TEXT UNIQUE,
        created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
      );

      CREATE TABLE IF NOT EXISTS inventory_batches (
        id SERIAL PRIMARY KEY,
        warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
        fruit_id INTEGER NOT NULL REFERENCES fruits(id),
        initial_quantity INTEGER NOT NULL CHECK (initial_quantity > 0),
        remaining_quantity INTEGER NOT NULL CHECK (remaining_quantity >= 0),
        unit_cost DOUBLE PRECISION NOT NULL CHECK (unit_cost >= 0),
        source_transaction_id INTEGER REFERENCES transactions(id),
        created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
      );

      CREATE INDEX IF NOT EXISTS idx_batches_fifo
        ON inventory_batches(warehouse_id, fruit_id, remaining_quantity, created_at, id);

      CREATE TABLE IF NOT EXISTS transaction_items (
        id SERIAL PRIMARY KEY,
        transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
        fruit_id INTEGER NOT NULL REFERENCES fruits(id),
        quantity INTEGER NOT NULL,
        unit_cost DOUBLE PRECISION NOT NULL DEFAULT 0,
        unit_sale_price DOUBLE PRECISION NOT NULL DEFAULT 0,
        line_revenue DOUBLE PRECISION NOT NULL DEFAULT 0,
        line_cost DOUBLE PRECISION NOT NULL DEFAULT 0,
        line_profit DOUBLE PRECISION NOT NULL DEFAULT 0,
        track_stock INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS transaction_bills (
        id SERIAL PRIMARY KEY,
        transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
        image_url TEXT NOT NULL,
        original_filename TEXT NOT NULL DEFAULT '',
        uploaded_by_user_id INTEGER NOT NULL REFERENCES users(id),
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
      );

      CREATE TABLE IF NOT EXISTS chat_rooms (
        id SERIAL PRIMARY KEY,
        type TEXT NOT NULL CHECK (type IN ('group', 'direct')),
        name TEXT NOT NULL,
        direct_key TEXT UNIQUE,
        created_by_user_id INTEGER REFERENCES users(id),
        created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
      );

      CREATE TABLE IF NOT EXISTS chat_members (
        id SERIAL PRIMARY KEY,
        room_id INTEGER NOT NULL REFERENCES chat_rooms(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        last_read_at TEXT NOT NULL DEFAULT '1970-01-01T00:00:00.000Z',
        joined_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
        UNIQUE(room_id, user_id)
      );

      CREATE TABLE IF NOT EXISTS messages (
        id SERIAL PRIMARY KEY,
        room_id INTEGER NOT NULL REFERENCES chat_rooms(id) ON DELETE CASCADE,
        sender_id INTEGER NOT NULL REFERENCES users(id),
        content TEXT NOT NULL DEFAULT '',
        image_url TEXT,
        created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
      );

      CREATE INDEX IF NOT EXISTS idx_messages_room
        ON messages(room_id, created_at, id);

      CREATE TABLE IF NOT EXISTS notifications (
        id SERIAL PRIMARY KEY,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        type TEXT NOT NULL CHECK (type IN ('catalog', 'transaction', 'announcement', 'system')),
        target_user_id INTEGER REFERENCES users(id),
        created_by_user_id INTEGER NOT NULL REFERENCES users(id),
        created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
      );

      CREATE TABLE IF NOT EXISTS notification_reads (
        notification_id INTEGER NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        read_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
        PRIMARY KEY (notification_id, user_id)
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        id SERIAL PRIMARY KEY,
        actor_user_id INTEGER NOT NULL REFERENCES users(id),
        action TEXT NOT NULL,
        target_type TEXT NOT NULL,
        target_id TEXT NOT NULL,
        details TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
      );

      CREATE TABLE IF NOT EXISTS site_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT (to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
      );
    `);

    // Safe additive column migrations for existing PostgreSQL tables
    await client.query(`
      ALTER TABLE fruits ADD COLUMN IF NOT EXISTS fruit_category TEXT NOT NULL DEFAULT 'normal';
      ALTER TABLE fruits ADD COLUMN IF NOT EXISTS stock_managed INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE fruits ADD COLUMN IF NOT EXISTS deleted_at TEXT;
      UPDATE fruits SET fruit_category = 'skin' WHERE product_type = 'skin' AND fruit_category = 'normal';

      ALTER TABLE transactions ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'completed';
      ALTER TABLE transactions ADD COLUMN IF NOT EXISTS updated_at TEXT;
      ALTER TABLE transaction_items ADD COLUMN IF NOT EXISTS track_stock INTEGER NOT NULL DEFAULT 1;
    `);

    // Seed essential initial settings (no fake products or fake transactions)
    await client.query(
      `INSERT INTO site_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING`,
      ['company_name', 'KIENPLUS7979']
    );
    await client.query(
      `INSERT INTO site_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING`,
      ['company_notice', 'Hệ thống quản lý kho Blox Fruits & Doanh thu nội bộ']
    );
    await client.query(
      `INSERT INTO site_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING`,
      ['currency', 'VND']
    );

    // Ensure default company-wide group chat exists
    const existingGroup = await queryOne<{ id: number }>(
      `SELECT id FROM chat_rooms WHERE type = 'group' LIMIT 1`,
      [],
      client
    );
    if (!existingGroup) {
      await client.query(
        `INSERT INTO chat_rooms (type, name, created_at) VALUES ('group', $1, $2)`,
        ['Chat Toàn Công Ty KIENPLUS7979', nowIso()]
      );
    }
  } finally {
    client.release();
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

export async function addAuditLog(
  actorUserId: number,
  action: string,
  targetType: string,
  targetId: string | number,
  details: string,
  client?: PoolClient
): Promise<void> {
  await execute(
    `INSERT INTO audit_logs (actor_user_id, action, target_type, target_id, details, created_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [actorUserId, action, targetType, String(targetId), details, nowIso()],
    client
  );
}

export async function addSystemNotification(
  createdByUserId: number,
  title: string,
  body: string,
  type: 'catalog' | 'transaction' | 'announcement' | 'system',
  targetUserId: number | null = null,
  client?: PoolClient
): Promise<number> {
  const row = await queryOne<{ id: number }>(
    `INSERT INTO notifications (title, body, type, target_user_id, created_by_user_id, created_at)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id`,
    [title, body, type, targetUserId, createdByUserId, nowIso()],
    client
  );
  return Number(row?.id ?? 0);
}

export async function ensureGroupChatMembership(
  userId: number,
  client?: PoolClient
): Promise<void> {
  const groupRoom = await queryOne<{ id: number }>(
    `SELECT id FROM chat_rooms WHERE type = 'group' ORDER BY id ASC LIMIT 1`,
    [],
    client
  );
  if (groupRoom) {
    await execute(
      `INSERT INTO chat_members (room_id, user_id, last_read_at)
       VALUES ($1, $2, $3)
       ON CONFLICT (room_id, user_id) DO NOTHING`,
      [groupRoom.id, userId, nowIso()],
      client
    );
  }
}
