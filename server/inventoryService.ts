import type { PoolClient } from 'pg';
import {
  addAuditLog,
  addSystemNotification,
  execute,
  nowIso,
  query,
  queryOne,
  toVnDate,
  withLockedTransaction,
} from './db.ts';

async function generateTxCode(vnDate: string, client: PoolClient): Promise<string> {
  const compact = vnDate.replace(/-/g, '');
  const countRow = await queryOne<{ cnt: number }>(
    `SELECT COUNT(*) AS cnt FROM transactions WHERE vn_date = $1`,
    [vnDate],
    client
  );
  let seq = (countRow?.cnt ?? 0) + 1;
  let candidate = `GD-${compact}-${String(seq).padStart(4, '0')}`;
  while (
    await queryOne(`SELECT 1 FROM transactions WHERE code = $1 LIMIT 1`, [candidate], client)
  ) {
    seq += 1;
    candidate = `GD-${compact}-${String(seq).padStart(4, '0')}`;
  }
  return candidate;
}

export async function generateUniqueFruitSku(
  prefix: string,
  client?: PoolClient
): Promise<string> {
  const maxRow = await queryOne<{ max_id: number }>(
    `SELECT COALESCE(MAX(id), 0) AS max_id FROM fruits`,
    [],
    client
  );
  let num = (maxRow?.max_id ?? 0) + 1;
  let candidate = `${prefix}-${String(num).padStart(4, '0')}`;
  while (
    await queryOne(`SELECT 1 FROM fruits WHERE sku = $1 LIMIT 1`, [candidate], client)
  ) {
    num += 1;
    candidate = `${prefix}-${String(num).padStart(4, '0')}`;
  }
  return candidate;
}

export interface FruitResolutionInput {
  fruitId?: number | null;
  fruitName?: string | null;
  productType?: 'normal' | 'skin';
  fruitCategory?: 'normal' | 'skin' | 'new_update';
  skinName?: string | null;
  defaultCostPrice?: number;
  salePrice?: number;
}

export interface ImportInput extends FruitResolutionInput {
  targetWarehouseId: number;
  quantity: number;
  unitCost: number;
  performedByUserId: number;
  createdByUserId: number;
  transactionDate?: string;
  note?: string;
  billImageUrl?: string | null;
  billFilename?: string | null;
  idempotencyKey?: string | null;
}

export interface ExportInput extends FruitResolutionInput {
  sourceWarehouseId: number;
  quantity: number;
  unitSalePrice: number;
  unitCost?: number;
  performedByUserId: number;
  createdByUserId: number;
  transactionDate?: string;
  note?: string;
  billImageUrl?: string | null;
  billFilename?: string | null;
  idempotencyKey?: string | null;
}

export interface TransferInput extends FruitResolutionInput {
  sourceWarehouseId: number;
  targetWarehouseId: number;
  quantity: number;
  performedByUserId: number;
  createdByUserId: number;
  transactionDate?: string;
  note?: string;
  billImageUrl?: string | null;
  billFilename?: string | null;
  idempotencyKey?: string | null;
}

export interface AdjustmentInput extends FruitResolutionInput {
  warehouseId: number;
  deltaQuantity: number;
  unitCost?: number;
  performedByUserId: number;
  createdByUserId: number;
  transactionDate?: string;
  note: string;
  billImageUrl?: string | null;
  billFilename?: string | null;
  idempotencyKey?: string | null;
}

export interface EditTransactionInput {
  fruitId?: number | null;
  fruitName?: string | null;
  productType?: 'normal' | 'skin';
  fruitCategory?: 'normal' | 'skin' | 'new_update';
  skinName?: string | null;
  quantity?: number;
  unitCost?: number;
  unitSalePrice?: number;
  sourceWarehouseId?: number | null;
  targetWarehouseId?: number | null;
  performedByUserId?: number;
  transactionDate?: string;
  note?: string;
}

interface FruitRow {
  id: number;
  name: string;
  product_type: 'normal' | 'skin';
  fruit_category: 'normal' | 'skin' | 'new_update';
  skin_name: string | null;
  default_cost_price: number;
  sale_price: number;
  stock_managed: number;
}

async function checkIdempotency(
  idempotencyKey: string | null | undefined,
  client: PoolClient
): Promise<number | null> {
  if (!idempotencyKey) return null;
  const existing = await queryOne<{ id: number }>(
    `SELECT id FROM transactions WHERE idempotency_key = $1 LIMIT 1`,
    [idempotencyKey],
    client
  );
  return existing ? existing.id : null;
}

async function resolveOrCreateFruit(
  input: FruitResolutionInput,
  mode: 'import' | 'export' | 'transfer' | 'adjustment',
  allowCreate: boolean,
  client: PoolClient
): Promise<{ fruit: FruitRow; createdNow: boolean }> {
  if (input.fruitId && Number.isFinite(Number(input.fruitId)) && Number(input.fruitId) > 0) {
    const existing = await queryOne<FruitRow>(
      `SELECT id, name, product_type, fruit_category, skin_name, default_cost_price, sale_price, stock_managed
       FROM fruits WHERE id = $1 AND deleted_at IS NULL`,
      [Number(input.fruitId)],
      client
    );
    if (existing) {
      return { fruit: existing, createdNow: false };
    }
  }

  const rawName = (input.fruitName || '').trim();
  if (!rawName) {
    throw new Error('Vui lòng chọn hoặc nhập tên sản phẩm.');
  }
  if (rawName.length > 100) {
    throw new Error('Tên sản phẩm tối đa 100 ký tự.');
  }

  const fruitCategory: 'normal' | 'skin' | 'new_update' =
    input.fruitCategory === 'skin' || input.fruitCategory === 'new_update'
      ? input.fruitCategory
      : input.productType === 'skin'
        ? 'skin'
        : 'normal';

  const productType: 'normal' | 'skin' =
    fruitCategory === 'skin' ? 'skin' : input.productType === 'skin' ? 'skin' : 'normal';
  const skinName = productType === 'skin' ? (input.skinName || '').trim() || rawName : null;

  let matched: FruitRow | undefined;
  if (productType === 'skin' && skinName) {
    matched = await queryOne<FruitRow>(
      `SELECT id, name, product_type, fruit_category, skin_name, default_cost_price, sale_price, stock_managed
       FROM fruits
       WHERE deleted_at IS NULL
         AND product_type = 'skin'
         AND LOWER(TRIM(name)) = LOWER($1)
         AND LOWER(TRIM(COALESCE(skin_name, ''))) = LOWER($2)
       LIMIT 1`,
      [rawName, skinName],
      client
    );
  }
  if (!matched) {
    matched = await queryOne<FruitRow>(
      `SELECT id, name, product_type, fruit_category, skin_name, default_cost_price, sale_price, stock_managed
       FROM fruits
       WHERE deleted_at IS NULL
         AND LOWER(TRIM(name)) = LOWER($1)
         AND product_type = $2
       LIMIT 1`,
      [rawName, productType],
      client
    );
  }
  if (!matched && !input.productType && !input.fruitCategory) {
    matched = await queryOne<FruitRow>(
      `SELECT id, name, product_type, fruit_category, skin_name, default_cost_price, sale_price, stock_managed
       FROM fruits
       WHERE deleted_at IS NULL AND LOWER(TRIM(name)) = LOWER($1)
       LIMIT 1`,
      [rawName],
      client
    );
  }

  if (matched) {
    return { fruit: matched, createdNow: false };
  }

  if (!allowCreate) {
    throw new Error(
      `Không tìm thấy sản phẩm "${rawName}" trong kho để ${mode === 'transfer' ? 'chuyển kho' : 'xử lý'}.`
    );
  }

  const prefix = productType === 'skin' ? 'SKN' : fruitCategory === 'new_update' ? 'UPD' : 'FRT';
  const sku = await generateUniqueFruitSku(prefix, client);
  const now = nowIso();
  const cost = Math.max(0, Number(input.defaultCostPrice ?? 0) || 0);
  const sale = Math.max(0, Number(input.salePrice ?? 0) || 0);
  const stockManaged = mode === 'export' ? 0 : 1;

  const created = await queryOne<FruitRow>(
    `INSERT INTO fruits (
       sku, name, product_type, fruit_category, base_fruit_id, skin_name, image_url,
       description, default_cost_price, sale_price, stock_managed, status, created_at, updated_at
     ) VALUES ($1, $2, $3, $4, NULL, $5, NULL, '', $6, $7, $8, 'active', $9, $10)
     RETURNING id, name, product_type, fruit_category, skin_name, default_cost_price, sale_price, stock_managed`,
    [sku, rawName, productType, fruitCategory, skinName, cost, sale, stockManaged, now, now],
    client
  );

  if (!created) {
    throw new Error('Không thể tạo sản phẩm mới.');
  }

  return { fruit: created, createdNow: true };
}

async function consumeFifoBatches(
  warehouseId: number,
  fruitId: number,
  quantityNeeded: number,
  fallbackUnitCost: number,
  recordedAtIso: string,
  client: PoolClient
): Promise<{
  totalCost: number;
  consumedBatches: Array<{ unitCost: number; quantity: number; createdAt: string }>;
}> {
  let remaining = quantityNeeded;
  let totalCost = 0;
  const consumedBatches: Array<{ unitCost: number; quantity: number; createdAt: string }> = [];

  const batches = await query<{
    id: number;
    remaining_quantity: number;
    unit_cost: number;
    created_at: string;
  }>(
    `SELECT id, remaining_quantity, unit_cost, created_at
     FROM inventory_batches
     WHERE warehouse_id = $1 AND fruit_id = $2 AND remaining_quantity > 0
     ORDER BY created_at ASC, id ASC`,
    [warehouseId, fruitId],
    client
  );

  for (const batch of batches) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, batch.remaining_quantity);
    await execute(
      `UPDATE inventory_batches SET remaining_quantity = remaining_quantity - $1 WHERE id = $2`,
      [take, batch.id],
      client
    );
    totalCost += take * batch.unit_cost;
    consumedBatches.push({
      unitCost: batch.unit_cost,
      quantity: take,
      createdAt: batch.created_at,
    });
    remaining -= take;
  }

  if (remaining > 0) {
    totalCost += remaining * fallbackUnitCost;
    consumedBatches.push({
      unitCost: fallbackUnitCost,
      quantity: remaining,
      createdAt: recordedAtIso,
    });
  }

  return { totalCost, consumedBatches };
}

export async function executeImportTransaction(input: ImportInput) {
  if (!Number.isInteger(input.quantity) || input.quantity <= 0) {
    throw new Error('Số lượng nhập phải là số nguyên dương.');
  }
  if (!Number.isFinite(input.unitCost) || input.unitCost < 0) {
    throw new Error('Giá nhập không hợp lệ.');
  }

  return withLockedTransaction(async (client) => {
    const dupId = await checkIdempotency(input.idempotencyKey, client);
    if (dupId !== null) {
      return { transactionId: dupId, deduplicated: true, fruitCreated: false };
    }

    const wh = await queryOne<{ id: number; name: string }>(
      `SELECT id, name FROM warehouses WHERE id = $1 AND status = 'active'`,
      [input.targetWarehouseId],
      client
    );
    if (!wh) throw new Error('Kho nhận hàng không tồn tại hoặc đã ngừng hoạt động.');

    const { fruit, createdNow } = await resolveOrCreateFruit(
      {
        fruitId: input.fruitId,
        fruitName: input.fruitName,
        productType: input.productType,
        fruitCategory: input.fruitCategory,
        skinName: input.skinName,
        defaultCostPrice: input.unitCost,
        salePrice: input.salePrice ?? input.unitCost,
      },
      'import',
      true,
      client
    );

    const performer = await queryOne<{ id: number }>(
      `SELECT id FROM users WHERE id = $1`,
      [input.performedByUserId],
      client
    );
    if (!performer) throw new Error('Nhân viên thực hiện không hợp lệ.');

    if (fruit.stock_managed === 0) {
      await execute(
        `UPDATE fruits SET stock_managed = 1, updated_at = $1 WHERE id = $2`,
        [nowIso(), fruit.id],
        client
      );
    }

    const txDate = input.transactionDate ? new Date(input.transactionDate).toISOString() : nowIso();
    const vnDate = toVnDate(txDate);
    const code = await generateTxCode(vnDate, client);
    const createdAt = nowIso();

    const txRow = await queryOne<{ id: number }>(
      `INSERT INTO transactions (
         code, type, source_warehouse_id, target_warehouse_id,
         performed_by_user_id, created_by_user_id, total_quantity,
         total_revenue, total_cost, total_profit,
         transaction_date, vn_date, note, status, idempotency_key, created_at
       ) VALUES ($1, 'import', NULL, $2, $3, $4, $5, 0, $6, 0, $7, $8, $9, 'completed', $10, $11)
       RETURNING id`,
      [
        code,
        wh.id,
        input.performedByUserId,
        input.createdByUserId,
        input.quantity,
        input.quantity * input.unitCost,
        txDate,
        vnDate,
        input.note || '',
        input.idempotencyKey || null,
        createdAt,
      ],
      client
    );

    const txId = Number(txRow!.id);

    await execute(
      `INSERT INTO transaction_items (
         transaction_id, fruit_id, quantity, unit_cost, unit_sale_price,
         line_revenue, line_cost, line_profit, track_stock
       ) VALUES ($1, $2, $3, $4, $5, 0, $6, 0, 1)`,
      [
        txId,
        fruit.id,
        input.quantity,
        input.unitCost,
        input.salePrice ?? fruit.sale_price,
        input.quantity * input.unitCost,
      ],
      client
    );

    await execute(
      `INSERT INTO inventory_batches (
         warehouse_id, fruit_id, initial_quantity, remaining_quantity,
         unit_cost, source_transaction_id, created_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [wh.id, fruit.id, input.quantity, input.quantity, input.unitCost, txId, txDate],
      client
    );

    await execute(
      `INSERT INTO warehouse_inventory (warehouse_id, fruit_id, quantity, updated_at)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (warehouse_id, fruit_id)
       DO UPDATE SET quantity = warehouse_inventory.quantity + EXCLUDED.quantity, updated_at = EXCLUDED.updated_at`,
      [wh.id, fruit.id, input.quantity, createdAt],
      client
    );

    if (input.billImageUrl) {
      await execute(
        `INSERT INTO transaction_bills (transaction_id, image_url, original_filename, uploaded_by_user_id, note, created_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          txId,
          input.billImageUrl,
          input.billFilename || 'bill-nhap.png',
          input.createdByUserId,
          input.note || '',
          createdAt,
        ],
        client
      );
    }

    const label =
      fruit.product_type === 'skin' && fruit.skin_name
        ? `${fruit.name} (${fruit.skin_name})`
        : fruit.name;
    await addAuditLog(
      input.createdByUserId,
      'IMPORT_STOCK',
      'transaction',
      code,
      `Nhập ${input.quantity} ${label} vào ${wh.name}`,
      client
    );

    return { transactionId: txId, code, deduplicated: false, fruitCreated: createdNow };
  });
}

export async function executeExportTransaction(input: ExportInput) {
  if (!Number.isInteger(input.quantity) || input.quantity <= 0) {
    throw new Error('Số lượng bán phải là số nguyên dương.');
  }
  if (!Number.isFinite(input.unitSalePrice) || input.unitSalePrice < 0) {
    throw new Error('Giá bán không hợp lệ.');
  }

  return withLockedTransaction(async (client) => {
    const dupId = await checkIdempotency(input.idempotencyKey, client);
    if (dupId !== null) {
      return { transactionId: dupId, deduplicated: true, fruitCreated: false };
    }

    const wh = await queryOne<{ id: number; name: string }>(
      `SELECT id, name FROM warehouses WHERE id = $1 AND status = 'active'`,
      [input.sourceWarehouseId],
      client
    );
    if (!wh) throw new Error('Kho xuất hàng không tồn tại hoặc đã ngừng hoạt động.');

    const explicitCost =
      input.unitCost !== undefined && Number.isFinite(Number(input.unitCost))
        ? Math.max(0, Number(input.unitCost))
        : undefined;

    const { fruit, createdNow } = await resolveOrCreateFruit(
      {
        fruitId: input.fruitId,
        fruitName: input.fruitName,
        productType: input.productType,
        fruitCategory: input.fruitCategory,
        skinName: input.skinName,
        defaultCostPrice: explicitCost ?? 0,
        salePrice: input.unitSalePrice,
      },
      'export',
      true,
      client
    );

    const performer = await queryOne<{ id: number; display_name: string }>(
      `SELECT id, display_name FROM users WHERE id = $1 AND status = 'active'`,
      [input.performedByUserId],
      client
    );
    if (!performer) throw new Error('Nhân viên thực hiện không tồn tại hoặc đã bị khóa.');

    const inv = await queryOne<{ quantity: number }>(
      `SELECT quantity FROM warehouse_inventory WHERE warehouse_id = $1 AND fruit_id = $2`,
      [wh.id, fruit.id],
      client
    );

    const currentStock = inv?.quantity ?? 0;
    const enforceStock = !createdNow && fruit.stock_managed === 1;

    if (enforceStock && currentStock < input.quantity) {
      throw new Error(
        `Tồn kho không đủ! Kho "${wh.name}" hiện chỉ còn ${currentStock} sản phẩm "${fruit.name}".`
      );
    }

    const txDate = input.transactionDate ? new Date(input.transactionDate).toISOString() : nowIso();
    const vnDate = toVnDate(txDate);
    const code = await generateTxCode(vnDate, client);
    const createdAt = nowIso();

    const fallbackCost = explicitCost ?? fruit.default_cost_price;
    const consumeQty = enforceStock ? input.quantity : Math.min(currentStock, input.quantity);
    let totalCost = 0;

    if (consumeQty > 0) {
      const fifo = await consumeFifoBatches(
        wh.id,
        fruit.id,
        consumeQty,
        fallbackCost,
        createdAt,
        client
      );
      totalCost += fifo.totalCost;
      await execute(
        `UPDATE warehouse_inventory SET quantity = GREATEST(0, quantity - $1), updated_at = $2
         WHERE warehouse_id = $3 AND fruit_id = $4`,
        [consumeQty, createdAt, wh.id, fruit.id],
        client
      );
    }

    const untrackedRemainder = input.quantity - consumeQty;
    if (untrackedRemainder > 0) {
      totalCost += untrackedRemainder * fallbackCost;
    }

    const totalRevenue = input.quantity * input.unitSalePrice;
    const totalProfit = totalRevenue - totalCost;
    const avgUnitCost = totalCost / input.quantity;

    const txRow = await queryOne<{ id: number }>(
      `INSERT INTO transactions (
         code, type, source_warehouse_id, target_warehouse_id,
         performed_by_user_id, created_by_user_id, total_quantity,
         total_revenue, total_cost, total_profit,
         transaction_date, vn_date, note, status, idempotency_key, created_at
       ) VALUES ($1, 'export', $2, NULL, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'completed', $12, $13)
       RETURNING id`,
      [
        code,
        wh.id,
        input.performedByUserId,
        input.createdByUserId,
        input.quantity,
        totalRevenue,
        totalCost,
        totalProfit,
        txDate,
        vnDate,
        input.note || '',
        input.idempotencyKey || null,
        createdAt,
      ],
      client
    );

    const txId = Number(txRow!.id);

    await execute(
      `INSERT INTO transaction_items (
         transaction_id, fruit_id, quantity, unit_cost, unit_sale_price,
         line_revenue, line_cost, line_profit, track_stock
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        txId,
        fruit.id,
        input.quantity,
        avgUnitCost,
        input.unitSalePrice,
        totalRevenue,
        totalCost,
        totalProfit,
        enforceStock ? 1 : 0,
      ],
      client
    );

    if (input.billImageUrl) {
      await execute(
        `INSERT INTO transaction_bills (transaction_id, image_url, original_filename, uploaded_by_user_id, note, created_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          txId,
          input.billImageUrl,
          input.billFilename || 'bill-ban.png',
          input.createdByUserId,
          input.note || '',
          createdAt,
        ],
        client
      );
    }

    const label =
      fruit.product_type === 'skin' && fruit.skin_name
        ? `${fruit.name} (${fruit.skin_name})`
        : fruit.name;
    await addAuditLog(
      input.createdByUserId,
      'EXPORT_SALE',
      'transaction',
      code,
      `Xuất bán ${input.quantity} ${label} từ ${wh.name}`,
      client
    );

    return {
      transactionId: txId,
      code,
      totalRevenue,
      totalCost,
      totalProfit,
      deduplicated: false,
      fruitCreated: createdNow,
    };
  });
}

export async function executeTransferTransaction(input: TransferInput) {
  if (!Number.isInteger(input.quantity) || input.quantity <= 0) {
    throw new Error('Số lượng chuyển kho phải là số nguyên dương.');
  }
  if (input.sourceWarehouseId === input.targetWarehouseId) {
    throw new Error('Kho nguồn và kho đích phải khác nhau.');
  }

  return withLockedTransaction(async (client) => {
    const dupId = await checkIdempotency(input.idempotencyKey, client);
    if (dupId !== null) {
      return { transactionId: dupId, deduplicated: true, fruitCreated: false };
    }

    const sourceWh = await queryOne<{ id: number; name: string }>(
      `SELECT id, name FROM warehouses WHERE id = $1 AND status = 'active'`,
      [input.sourceWarehouseId],
      client
    );
    if (!sourceWh) throw new Error('Kho nguồn không tồn tại hoặc đã ngừng hoạt động.');

    const targetWh = await queryOne<{ id: number; name: string }>(
      `SELECT id, name FROM warehouses WHERE id = $1 AND status = 'active'`,
      [input.targetWarehouseId],
      client
    );
    if (!targetWh) throw new Error('Kho đích không tồn tại hoặc đã ngừng hoạt động.');

    const { fruit } = await resolveOrCreateFruit(
      {
        fruitId: input.fruitId,
        fruitName: input.fruitName,
        productType: input.productType,
        fruitCategory: input.fruitCategory,
        skinName: input.skinName,
      },
      'transfer',
      false,
      client
    );

    const inv = await queryOne<{ quantity: number }>(
      `SELECT quantity FROM warehouse_inventory WHERE warehouse_id = $1 AND fruit_id = $2`,
      [sourceWh.id, fruit.id],
      client
    );

    const currentStock = inv?.quantity ?? 0;
    if (currentStock < input.quantity) {
      throw new Error(
        `Kho "${sourceWh.name}" không đủ tồn kho để chuyển (còn ${currentStock}).`
      );
    }

    const txDate = input.transactionDate ? new Date(input.transactionDate).toISOString() : nowIso();
    const vnDate = toVnDate(txDate);
    const code = await generateTxCode(vnDate, client);
    const createdAt = nowIso();

    const { totalCost, consumedBatches } = await consumeFifoBatches(
      sourceWh.id,
      fruit.id,
      input.quantity,
      fruit.default_cost_price,
      createdAt,
      client
    );

    await execute(
      `UPDATE warehouse_inventory SET quantity = quantity - $1, updated_at = $2
       WHERE warehouse_id = $3 AND fruit_id = $4`,
      [input.quantity, createdAt, sourceWh.id, fruit.id],
      client
    );

    await execute(
      `INSERT INTO warehouse_inventory (warehouse_id, fruit_id, quantity, updated_at)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (warehouse_id, fruit_id)
       DO UPDATE SET quantity = warehouse_inventory.quantity + EXCLUDED.quantity, updated_at = EXCLUDED.updated_at`,
      [targetWh.id, fruit.id, input.quantity, createdAt],
      client
    );

    const txRow = await queryOne<{ id: number }>(
      `INSERT INTO transactions (
         code, type, source_warehouse_id, target_warehouse_id,
         performed_by_user_id, created_by_user_id, total_quantity,
         total_revenue, total_cost, total_profit,
         transaction_date, vn_date, note, status, idempotency_key, created_at
       ) VALUES ($1, 'transfer', $2, $3, $4, $5, $6, 0, 0, 0, $7, $8, $9, 'completed', $10, $11)
       RETURNING id`,
      [
        code,
        sourceWh.id,
        targetWh.id,
        input.performedByUserId,
        input.createdByUserId,
        input.quantity,
        txDate,
        vnDate,
        input.note || '',
        input.idempotencyKey || null,
        createdAt,
      ],
      client
    );

    const txId = Number(txRow!.id);

    for (const b of consumedBatches) {
      await execute(
        `INSERT INTO inventory_batches (
           warehouse_id, fruit_id, initial_quantity, remaining_quantity,
           unit_cost, source_transaction_id, created_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [targetWh.id, fruit.id, b.quantity, b.quantity, b.unitCost, txId, b.createdAt],
        client
      );
    }

    await execute(
      `INSERT INTO transaction_items (
         transaction_id, fruit_id, quantity, unit_cost, unit_sale_price,
         line_revenue, line_cost, line_profit, track_stock
       ) VALUES ($1, $2, $3, $4, $5, 0, 0, 0, 1)`,
      [txId, fruit.id, input.quantity, totalCost / input.quantity, fruit.sale_price],
      client
    );

    if (input.billImageUrl) {
      await execute(
        `INSERT INTO transaction_bills (transaction_id, image_url, original_filename, uploaded_by_user_id, note, created_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          txId,
          input.billImageUrl,
          input.billFilename || 'bill-chuyen-kho.png',
          input.createdByUserId,
          input.note || '',
          createdAt,
        ],
        client
      );
    }

    const label =
      fruit.product_type === 'skin' && fruit.skin_name
        ? `${fruit.name} (${fruit.skin_name})`
        : fruit.name;
    await addAuditLog(
      input.createdByUserId,
      'TRANSFER_STOCK',
      'transaction',
      code,
      `Chuyển ${input.quantity} ${label} từ ${sourceWh.name} sang ${targetWh.name}`,
      client
    );

    await addSystemNotification(
      input.createdByUserId,
      'Chuyển kho nội bộ',
      `Đã chuyển ${input.quantity} ${label} từ ${sourceWh.name} sang ${targetWh.name}.`,
      'transaction',
      null,
      client
    );

    return { transactionId: txId, code, deduplicated: false, fruitCreated: false };
  });
}

export async function executeAdjustmentTransaction(input: AdjustmentInput) {
  if (!Number.isInteger(input.deltaQuantity) || input.deltaQuantity === 0) {
    throw new Error('Số lượng điều chỉnh phải là số nguyên khác 0.');
  }
  if (!input.note || !input.note.trim()) {
    throw new Error('Giao dịch điều chỉnh bắt buộc phải ghi rõ lý do.');
  }

  return withLockedTransaction(async (client) => {
    const dupId = await checkIdempotency(input.idempotencyKey, client);
    if (dupId !== null) {
      return { transactionId: dupId, deduplicated: true, fruitCreated: false };
    }

    const wh = await queryOne<{ id: number; name: string }>(
      `SELECT id, name FROM warehouses WHERE id = $1 AND status = 'active'`,
      [input.warehouseId],
      client
    );
    if (!wh) throw new Error('Kho điều chỉnh không tồn tại.');

    const { fruit, createdNow } = await resolveOrCreateFruit(
      {
        fruitId: input.fruitId,
        fruitName: input.fruitName,
        productType: input.productType,
        fruitCategory: input.fruitCategory,
        skinName: input.skinName,
        defaultCostPrice: input.unitCost ?? 0,
        salePrice: input.salePrice ?? input.unitCost ?? 0,
      },
      'adjustment',
      input.deltaQuantity > 0,
      client
    );

    if (input.deltaQuantity > 0 && fruit.stock_managed === 0) {
      await execute(
        `UPDATE fruits SET stock_managed = 1, updated_at = $1 WHERE id = $2`,
        [nowIso(), fruit.id],
        client
      );
    }

    const inv = await queryOne<{ quantity: number }>(
      `SELECT quantity FROM warehouse_inventory WHERE warehouse_id = $1 AND fruit_id = $2`,
      [wh.id, fruit.id],
      client
    );
    const currentStock = inv?.quantity ?? 0;

    if (input.deltaQuantity < 0 && currentStock + input.deltaQuantity < 0) {
      throw new Error(`Không thể điều chỉnh giảm vượt quá tồn kho hiện tại (${currentStock}).`);
    }

    const txDate = input.transactionDate ? new Date(input.transactionDate).toISOString() : nowIso();
    const vnDate = toVnDate(txDate);
    const code = await generateTxCode(vnDate, client);
    const createdAt = nowIso();
    const absQty = Math.abs(input.deltaQuantity);
    const unitCost = input.unitCost ?? fruit.default_cost_price;

    if (input.deltaQuantity > 0) {
      await execute(
        `INSERT INTO warehouse_inventory (warehouse_id, fruit_id, quantity, updated_at)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (warehouse_id, fruit_id)
         DO UPDATE SET quantity = warehouse_inventory.quantity + EXCLUDED.quantity, updated_at = EXCLUDED.updated_at`,
        [wh.id, fruit.id, absQty, createdAt],
        client
      );
    } else {
      await consumeFifoBatches(wh.id, fruit.id, absQty, fruit.default_cost_price, createdAt, client);
      await execute(
        `UPDATE warehouse_inventory SET quantity = quantity - $1, updated_at = $2
         WHERE warehouse_id = $3 AND fruit_id = $4`,
        [absQty, createdAt, wh.id, fruit.id],
        client
      );
    }

    const txRow = await queryOne<{ id: number }>(
      `INSERT INTO transactions (
         code, type, source_warehouse_id, target_warehouse_id,
         performed_by_user_id, created_by_user_id, total_quantity,
         total_revenue, total_cost, total_profit,
         transaction_date, vn_date, note, status, idempotency_key, created_at
       ) VALUES ($1, 'adjustment', $2, $3, $4, $5, $6, 0, 0, 0, $7, $8, $9, 'completed', $10, $11)
       RETURNING id`,
      [
        code,
        input.deltaQuantity < 0 ? wh.id : null,
        input.deltaQuantity > 0 ? wh.id : null,
        input.performedByUserId,
        input.createdByUserId,
        input.deltaQuantity,
        txDate,
        vnDate,
        input.note.trim(),
        input.idempotencyKey || null,
        createdAt,
      ],
      client
    );

    const txId = Number(txRow!.id);

    if (input.deltaQuantity > 0) {
      await execute(
        `INSERT INTO inventory_batches (
           warehouse_id, fruit_id, initial_quantity, remaining_quantity,
           unit_cost, source_transaction_id, created_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [wh.id, fruit.id, absQty, absQty, unitCost, txId, txDate],
        client
      );
    }

    await execute(
      `INSERT INTO transaction_items (
         transaction_id, fruit_id, quantity, unit_cost, unit_sale_price,
         line_revenue, line_cost, line_profit, track_stock
       ) VALUES ($1, $2, $3, $4, $5, 0, 0, 0, 1)`,
      [txId, fruit.id, input.deltaQuantity, unitCost, fruit.sale_price],
      client
    );

    if (input.billImageUrl) {
      await execute(
        `INSERT INTO transaction_bills (transaction_id, image_url, original_filename, uploaded_by_user_id, note, created_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          txId,
          input.billImageUrl,
          input.billFilename || 'bill-dieu-chinh.png',
          input.createdByUserId,
          input.note.trim(),
          createdAt,
        ],
        client
      );
    }

    const label =
      fruit.product_type === 'skin' && fruit.skin_name
        ? `${fruit.name} (${fruit.skin_name})`
        : fruit.name;
    await addAuditLog(
      input.createdByUserId,
      'ADJUST_STOCK',
      'transaction',
      code,
      `Điều chỉnh ${input.deltaQuantity > 0 ? '+' : ''}${input.deltaQuantity} ${label} tại ${wh.name}: ${input.note.trim()}`,
      client
    );

    return { transactionId: txId, code, deduplicated: false, fruitCreated: createdNow };
  });
}

/**
 * Chronologically rebuilds inventory_batches, warehouse_inventory, and FIFO COGS/profit
 * across all completed transactions. Must run inside a locked transaction.
 */
export async function rebuildInventoryFromLedger(client: PoolClient): Promise<void> {
  await execute(`DELETE FROM inventory_batches`, [], client);
  await execute(`DELETE FROM warehouse_inventory`, [], client);

  const now = nowIso();
  const completedTxs = await query<{
    id: number;
    code: string;
    type: 'import' | 'export' | 'transfer' | 'adjustment';
    source_warehouse_id: number | null;
    target_warehouse_id: number | null;
    transaction_date: string;
  }>(
    `SELECT id, code, type, source_warehouse_id, target_warehouse_id, transaction_date
     FROM transactions
     WHERE COALESCE(status, 'completed') = 'completed'
     ORDER BY transaction_date ASC, id ASC`,
    [],
    client
  );

  for (const tx of completedTxs) {
    const items = await query<{
      id: number;
      fruit_id: number;
      quantity: number;
      unit_cost: number;
      unit_sale_price: number;
      track_stock: number;
      fruit_name: string;
      default_cost_price: number;
      deleted_at: string | null;
    }>(
      `SELECT ti.id, ti.fruit_id, ti.quantity, ti.unit_cost, ti.unit_sale_price, ti.track_stock,
              f.name AS fruit_name, f.default_cost_price, f.deleted_at
       FROM transaction_items ti
       JOIN fruits f ON f.id = ti.fruit_id
       WHERE ti.transaction_id = $1
       ORDER BY ti.id ASC`,
      [tx.id],
      client
    );

    let txTotalQty = 0;
    let txTotalRev = 0;
    let txTotalCost = 0;
    let txTotalProfit = 0;

    for (const item of items) {
      if (item.deleted_at) {
        continue;
      }

      if (tx.type === 'import') {
        const whId = tx.target_warehouse_id;
        if (!whId) continue;
        await execute(
          `INSERT INTO inventory_batches (
             warehouse_id, fruit_id, initial_quantity, remaining_quantity,
             unit_cost, source_transaction_id, created_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [whId, item.fruit_id, item.quantity, item.quantity, item.unit_cost, tx.id, tx.transaction_date],
          client
        );
        await execute(
          `INSERT INTO warehouse_inventory (warehouse_id, fruit_id, quantity, updated_at)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (warehouse_id, fruit_id)
           DO UPDATE SET quantity = warehouse_inventory.quantity + EXCLUDED.quantity, updated_at = EXCLUDED.updated_at`,
          [whId, item.fruit_id, item.quantity, now],
          client
        );

        const lineCost = item.quantity * item.unit_cost;
        txTotalQty += item.quantity;
        txTotalCost += lineCost;
        await execute(
          `UPDATE transaction_items SET line_revenue = 0, line_cost = $1, line_profit = 0 WHERE id = $2`,
          [lineCost, item.id],
          client
        );
      } else if (tx.type === 'export') {
        const whId = tx.source_warehouse_id;
        if (!whId) continue;
        const stockRow = await queryOne<{ quantity: number }>(
          `SELECT quantity FROM warehouse_inventory WHERE warehouse_id = $1 AND fruit_id = $2`,
          [whId, item.fruit_id],
          client
        );
        const currentStock = stockRow?.quantity ?? 0;

        if (item.track_stock === 1 && currentStock < item.quantity) {
          throw new Error(
            `Không thể chỉnh sửa/hủy vì giao dịch xuất ${tx.code} (${item.fruit_name}) sẽ bị thiếu tồn kho (cần ${item.quantity}, còn ${currentStock}).`
          );
        }

        const consumeQty =
          item.track_stock === 1 ? item.quantity : Math.min(currentStock, item.quantity);
        let lineCost = 0;
        if (consumeQty > 0) {
          const fifo = await consumeFifoBatches(
            whId,
            item.fruit_id,
            consumeQty,
            item.unit_cost || item.default_cost_price,
            tx.transaction_date,
            client
          );
          lineCost += fifo.totalCost;
          await execute(
            `UPDATE warehouse_inventory SET quantity = GREATEST(0, quantity - $1), updated_at = $2
             WHERE warehouse_id = $3 AND fruit_id = $4`,
            [consumeQty, now, whId, item.fruit_id],
            client
          );
        }
        const rem = item.quantity - consumeQty;
        if (rem > 0) {
          lineCost += rem * (item.unit_cost || item.default_cost_price);
        }

        const lineRev = item.quantity * item.unit_sale_price;
        const lineProfit = lineRev - lineCost;
        const avgUnitCost = item.quantity > 0 ? lineCost / item.quantity : 0;

        txTotalQty += item.quantity;
        txTotalRev += lineRev;
        txTotalCost += lineCost;
        txTotalProfit += lineProfit;

        await execute(
          `UPDATE transaction_items
           SET unit_cost = $1, line_revenue = $2, line_cost = $3, line_profit = $4
           WHERE id = $5`,
          [avgUnitCost, lineRev, lineCost, lineProfit, item.id],
          client
        );
      } else if (tx.type === 'transfer') {
        const srcId = tx.source_warehouse_id;
        const dstId = tx.target_warehouse_id;
        if (!srcId || !dstId) continue;
        const stockRow = await queryOne<{ quantity: number }>(
          `SELECT quantity FROM warehouse_inventory WHERE warehouse_id = $1 AND fruit_id = $2`,
          [srcId, item.fruit_id],
          client
        );
        const currentStock = stockRow?.quantity ?? 0;
        if (currentStock < item.quantity) {
          throw new Error(
            `Không thể chỉnh sửa/hủy vì giao dịch chuyển kho ${tx.code} (${item.fruit_name}) sẽ thiếu tồn kho (cần ${item.quantity}, còn ${currentStock}).`
          );
        }

        const { consumedBatches } = await consumeFifoBatches(
          srcId,
          item.fruit_id,
          item.quantity,
          item.unit_cost || item.default_cost_price,
          tx.transaction_date,
          client
        );
        await execute(
          `UPDATE warehouse_inventory SET quantity = GREATEST(0, quantity - $1), updated_at = $2
           WHERE warehouse_id = $3 AND fruit_id = $4`,
          [item.quantity, now, srcId, item.fruit_id],
          client
        );
        await execute(
          `INSERT INTO warehouse_inventory (warehouse_id, fruit_id, quantity, updated_at)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (warehouse_id, fruit_id)
           DO UPDATE SET quantity = warehouse_inventory.quantity + EXCLUDED.quantity, updated_at = EXCLUDED.updated_at`,
          [dstId, item.fruit_id, item.quantity, now],
          client
        );

        for (const b of consumedBatches) {
          await execute(
            `INSERT INTO inventory_batches (
               warehouse_id, fruit_id, initial_quantity, remaining_quantity,
               unit_cost, source_transaction_id, created_at
             ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [dstId, item.fruit_id, b.quantity, b.quantity, b.unitCost, tx.id, b.createdAt],
            client
          );
        }
        txTotalQty += item.quantity;
      } else if (tx.type === 'adjustment') {
        if (item.quantity > 0 && tx.target_warehouse_id) {
          await execute(
            `INSERT INTO warehouse_inventory (warehouse_id, fruit_id, quantity, updated_at)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (warehouse_id, fruit_id)
             DO UPDATE SET quantity = warehouse_inventory.quantity + EXCLUDED.quantity, updated_at = EXCLUDED.updated_at`,
            [tx.target_warehouse_id, item.fruit_id, item.quantity, now],
            client
          );
          await execute(
            `INSERT INTO inventory_batches (
               warehouse_id, fruit_id, initial_quantity, remaining_quantity,
               unit_cost, source_transaction_id, created_at
             ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [
              tx.target_warehouse_id,
              item.fruit_id,
              item.quantity,
              item.quantity,
              item.unit_cost,
              tx.id,
              tx.transaction_date,
            ],
            client
          );
        } else if (item.quantity < 0 && tx.source_warehouse_id) {
          const absQty = Math.abs(item.quantity);
          const stockRow = await queryOne<{ quantity: number }>(
            `SELECT quantity FROM warehouse_inventory WHERE warehouse_id = $1 AND fruit_id = $2`,
            [tx.source_warehouse_id, item.fruit_id],
            client
          );
          const currentStock = stockRow?.quantity ?? 0;
          if (currentStock < absQty) {
            throw new Error(
              `Không thể chỉnh sửa/hủy vì giao dịch điều chỉnh ${tx.code} (${item.fruit_name}) sẽ làm tồn kho âm.`
            );
          }
          await consumeFifoBatches(
            tx.source_warehouse_id,
            item.fruit_id,
            absQty,
            item.default_cost_price,
            tx.transaction_date,
            client
          );
          await execute(
            `UPDATE warehouse_inventory SET quantity = GREATEST(0, quantity - $1), updated_at = $2
             WHERE warehouse_id = $3 AND fruit_id = $4`,
            [absQty, now, tx.source_warehouse_id, item.fruit_id],
            client
          );
        }
        txTotalQty += item.quantity;
      }
    }

    if (items.some((i) => !i.deleted_at)) {
      await execute(
        `UPDATE transactions
         SET total_quantity = $1, total_revenue = $2, total_cost = $3, total_profit = $4
         WHERE id = $5`,
        [txTotalQty, txTotalRev, txTotalCost, txTotalProfit, tx.id],
        client
      );
    }
  }
}

export async function editTransactionAndRecalculate(
  txId: number,
  adminUserId: number,
  input: EditTransactionInput
) {
  return withLockedTransaction(async (client) => {
    const tx = await queryOne<{
      id: number;
      code: string;
      type: 'import' | 'export' | 'transfer' | 'adjustment';
      source_warehouse_id: number | null;
      target_warehouse_id: number | null;
      performed_by_user_id: number;
      transaction_date: string;
      note: string;
      status: string;
    }>(
      `SELECT id, code, type, source_warehouse_id, target_warehouse_id,
              performed_by_user_id, transaction_date, note, status
       FROM transactions WHERE id = $1`,
      [txId],
      client
    );

    if (!tx) throw new Error('Không tìm thấy giao dịch.');
    if (tx.status === 'cancelled') {
      throw new Error('Không thể sửa giao dịch đã hủy.');
    }

    const item = await queryOne<{
      id: number;
      fruit_id: number;
      quantity: number;
      unit_cost: number;
      unit_sale_price: number;
    }>(
      `SELECT id, fruit_id, quantity, unit_cost, unit_sale_price FROM transaction_items WHERE transaction_id = $1 LIMIT 1`,
      [txId],
      client
    );
    if (!item) throw new Error('Dữ liệu sản phẩm của giao dịch không tồn tại.');

    let nextFruitId = item.fruit_id;
    if (input.fruitId || input.fruitName) {
      const { fruit } = await resolveOrCreateFruit(
        {
          fruitId: input.fruitId,
          fruitName: input.fruitName,
          productType: input.productType,
          fruitCategory: input.fruitCategory,
          skinName: input.skinName,
          defaultCostPrice: input.unitCost ?? item.unit_cost,
          salePrice: input.unitSalePrice ?? item.unit_sale_price,
        },
        tx.type,
        tx.type !== 'transfer',
        client
      );
      nextFruitId = fruit.id;
    }

    const nextQty =
      input.quantity !== undefined ? Number(input.quantity) : item.quantity;
    if (tx.type === 'adjustment') {
      if (!Number.isInteger(nextQty) || nextQty === 0) {
        throw new Error('Số lượng điều chỉnh phải là số nguyên khác 0.');
      }
    } else if (!Number.isInteger(nextQty) || nextQty <= 0) {
      throw new Error('Số lượng phải là số nguyên dương.');
    }

    const nextUnitCost =
      input.unitCost !== undefined ? Math.max(0, Number(input.unitCost)) : item.unit_cost;
    const nextUnitSale =
      input.unitSalePrice !== undefined
        ? Math.max(0, Number(input.unitSalePrice))
        : item.unit_sale_price;

    let nextSourceWh =
      input.sourceWarehouseId !== undefined ? input.sourceWarehouseId : tx.source_warehouse_id;
    let nextTargetWh =
      input.targetWarehouseId !== undefined ? input.targetWarehouseId : tx.target_warehouse_id;

    if (tx.type === 'transfer' && nextSourceWh === nextTargetWh) {
      throw new Error('Kho nguồn và kho đích phải khác nhau.');
    }
    if (tx.type === 'adjustment') {
      const whRef = nextSourceWh ?? nextTargetWh;
      nextSourceWh = nextQty < 0 ? whRef : null;
      nextTargetWh = nextQty > 0 ? whRef : null;
    }

    const nextPerformer = input.performedByUserId ?? tx.performed_by_user_id;
    const nextTxDate = input.transactionDate
      ? new Date(input.transactionDate).toISOString()
      : tx.transaction_date;
    const nextVnDate = toVnDate(nextTxDate);
    const nextNote = input.note !== undefined ? String(input.note).trim() : tx.note;
    const now = nowIso();

    await execute(
      `UPDATE transactions
       SET source_warehouse_id = $1, target_warehouse_id = $2, performed_by_user_id = $3,
           transaction_date = $4, vn_date = $5, note = $6, updated_at = $7
       WHERE id = $8`,
      [nextSourceWh, nextTargetWh, nextPerformer, nextTxDate, nextVnDate, nextNote, now, txId],
      client
    );

    await execute(
      `UPDATE transaction_items
       SET fruit_id = $1, quantity = $2, unit_cost = $3, unit_sale_price = $4
       WHERE id = $5`,
      [nextFruitId, nextQty, nextUnitCost, nextUnitSale, item.id],
      client
    );

    await rebuildInventoryFromLedger(client);

    await addAuditLog(
      adminUserId,
      'UPDATE_TRANSACTION',
      'transaction',
      tx.code,
      `Cập nhật giao dịch ${tx.code} (SL: ${nextQty}) và tính lại tồn kho FIFO`,
      client
    );

    return { ok: true, code: tx.code };
  });
}

export async function cancelTransactionAndRecalculate(
  txId: number,
  adminUserId: number,
  reason?: string
) {
  return withLockedTransaction(async (client) => {
    const tx = await queryOne<{ id: number; code: string; note: string; status: string }>(
      `SELECT id, code, note, status FROM transactions WHERE id = $1`,
      [txId],
      client
    );

    if (!tx) throw new Error('Không tìm thấy giao dịch.');
    if (tx.status === 'cancelled') {
      throw new Error('Giao dịch này đã được hủy trước đó.');
    }

    const cleanReason = (reason || '').trim();
    const updatedNote = cleanReason
      ? tx.note
        ? `${tx.note} · [Đã hủy: ${cleanReason}]`
        : `[Đã hủy: ${cleanReason}]`
      : tx.note
        ? `${tx.note} · [Đã hủy]`
        : '[Đã hủy]';

    await execute(
      `UPDATE transactions SET status = 'cancelled', note = $1, updated_at = $2 WHERE id = $3`,
      [updatedNote, nowIso(), txId],
      client
    );

    await rebuildInventoryFromLedger(client);

    await addAuditLog(
      adminUserId,
      'CANCEL_TRANSACTION',
      'transaction',
      tx.code,
      `Hủy giao dịch ${tx.code} và tính lại tồn kho chính xác${cleanReason ? `: ${cleanReason}` : ''}`,
      client
    );

    return { ok: true, code: tx.code };
  });
}
