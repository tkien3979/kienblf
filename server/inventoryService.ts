import { db, addAuditLog, addSystemNotification, nowIso, toVnDate } from './db.ts';

function generateTxCode(vnDate: string): string {
  const compact = vnDate.replace(/-/g, '');
  const countRow = db
    .prepare(`SELECT COUNT(*) AS cnt FROM transactions WHERE vn_date = ?`)
    .get(vnDate) as { cnt: number };
  let seq = (countRow?.cnt ?? 0) + 1;
  let candidate = `GD-${compact}-${String(seq).padStart(4, '0')}`;
  const checkStmt = db.prepare(`SELECT 1 FROM transactions WHERE code = ? LIMIT 1`);
  while (checkStmt.get(candidate)) {
    seq += 1;
    candidate = `GD-${compact}-${String(seq).padStart(4, '0')}`;
  }
  return candidate;
}

export function generateUniqueFruitSku(prefix: string): string {
  const maxRow = db
    .prepare(`SELECT COALESCE(MAX(id), 0) AS maxId FROM fruits`)
    .get() as { maxId: number };
  let num = (maxRow?.maxId ?? 0) + 1;
  let candidate = `${prefix}-${String(num).padStart(4, '0')}`;
  const checkStmt = db.prepare(`SELECT 1 FROM fruits WHERE sku = ? LIMIT 1`);
  while (checkStmt.get(candidate)) {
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

function runInImmediateTx<T>(fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function checkIdempotency(idempotencyKey?: string | null): number | null {
  if (!idempotencyKey) return null;
  const existing = db
    .prepare(`SELECT id FROM transactions WHERE idempotency_key = ? LIMIT 1`)
    .get(idempotencyKey) as { id: number } | undefined;
  return existing ? existing.id : null;
}

function resolveOrCreateFruit(
  input: FruitResolutionInput,
  mode: 'import' | 'export' | 'transfer' | 'adjustment',
  allowCreate: boolean
): { fruit: FruitRow; createdNow: boolean } {
  if (input.fruitId && Number.isFinite(Number(input.fruitId)) && Number(input.fruitId) > 0) {
    const existing = db
      .prepare(
        `SELECT id, name, product_type, fruit_category, skin_name, default_cost_price, sale_price, stock_managed
         FROM fruits WHERE id = ? AND deleted_at IS NULL`
      )
      .get(Number(input.fruitId)) as FruitRow | undefined;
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

  // Try matching existing active non-deleted fruit by exact name (and skinName if skin)
  let matched: FruitRow | undefined;
  if (productType === 'skin' && skinName) {
    matched = db
      .prepare(
        `SELECT id, name, product_type, fruit_category, skin_name, default_cost_price, sale_price, stock_managed
         FROM fruits
         WHERE deleted_at IS NULL
           AND product_type = 'skin'
           AND LOWER(TRIM(name)) = LOWER(?)
           AND LOWER(TRIM(COALESCE(skin_name, ''))) = LOWER(?)
         LIMIT 1`
      )
      .get(rawName, skinName) as FruitRow | undefined;
  }
  if (!matched) {
    matched = db
      .prepare(
        `SELECT id, name, product_type, fruit_category, skin_name, default_cost_price, sale_price, stock_managed
         FROM fruits
         WHERE deleted_at IS NULL
           AND LOWER(TRIM(name)) = LOWER(?)
           AND product_type = ?
         LIMIT 1`
      )
      .get(rawName, productType) as FruitRow | undefined;
  }
  if (!matched && !input.productType && !input.fruitCategory) {
    matched = db
      .prepare(
        `SELECT id, name, product_type, fruit_category, skin_name, default_cost_price, sale_price, stock_managed
         FROM fruits
         WHERE deleted_at IS NULL AND LOWER(TRIM(name)) = LOWER(?)
         LIMIT 1`
      )
      .get(rawName) as FruitRow | undefined;
  }

  if (matched) {
    return { fruit: matched, createdNow: false };
  }

  if (!allowCreate) {
    throw new Error(`Không tìm thấy sản phẩm "${rawName}" trong kho để ${mode === 'transfer' ? 'chuyển kho' : 'xử lý'}.`);
  }

  const prefix = productType === 'skin' ? 'SKN' : fruitCategory === 'new_update' ? 'UPD' : 'FRT';
  const sku = generateUniqueFruitSku(prefix);
  const now = nowIso();
  const cost = Math.max(0, Number(input.defaultCostPrice ?? 0) || 0);
  const sale = Math.max(0, Number(input.salePrice ?? 0) || 0);
  const stockManaged = mode === 'export' ? 0 : 1;

  const info = db
    .prepare(
      `INSERT INTO fruits (
         sku, name, product_type, fruit_category, base_fruit_id, skin_name, image_url,
         description, default_cost_price, sale_price, stock_managed, status, created_at, updated_at
       ) VALUES (?, ?, ?, ?, NULL, ?, NULL, '', ?, ?, ?, 'active', ?, ?)`
    )
    .run(sku, rawName, productType, fruitCategory, skinName, cost, sale, stockManaged, now, now);

  const newId = Number(info.lastInsertRowid);
  const created = db
    .prepare(
      `SELECT id, name, product_type, fruit_category, skin_name, default_cost_price, sale_price, stock_managed
       FROM fruits WHERE id = ?`
    )
    .get(newId) as unknown as FruitRow;

  return { fruit: created, createdNow: true };
}

function consumeFifoBatches(
  warehouseId: number,
  fruitId: number,
  quantityNeeded: number,
  fallbackUnitCost: number,
  recordedAtIso: string
): { totalCost: number; consumedBatches: Array<{ unitCost: number; quantity: number; createdAt: string }> } {
  let remaining = quantityNeeded;
  let totalCost = 0;
  const consumedBatches: Array<{ unitCost: number; quantity: number; createdAt: string }> = [];

  const batches = db
    .prepare(
      `SELECT id, remaining_quantity, unit_cost, created_at
       FROM inventory_batches
       WHERE warehouse_id = ? AND fruit_id = ? AND remaining_quantity > 0
       ORDER BY created_at ASC, id ASC`
    )
    .all(warehouseId, fruitId) as Array<{
    id: number;
    remaining_quantity: number;
    unit_cost: number;
    created_at: string;
  }>;

  const updateBatch = db.prepare(
    `UPDATE inventory_batches SET remaining_quantity = remaining_quantity - ? WHERE id = ?`
  );

  for (const batch of batches) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, batch.remaining_quantity);
    updateBatch.run(take, batch.id);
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

export function executeImportTransaction(input: ImportInput) {
  if (!Number.isInteger(input.quantity) || input.quantity <= 0) {
    throw new Error('Số lượng nhập phải là số nguyên dương.');
  }
  if (!Number.isFinite(input.unitCost) || input.unitCost < 0) {
    throw new Error('Giá nhập không hợp lệ.');
  }

  return runInImmediateTx(() => {
    const dupId = checkIdempotency(input.idempotencyKey);
    if (dupId !== null) {
      return { transactionId: dupId, deduplicated: true, fruitCreated: false };
    }

    const wh = db
      .prepare(`SELECT id, name FROM warehouses WHERE id = ? AND status = 'active'`)
      .get(input.targetWarehouseId) as { id: number; name: string } | undefined;
    if (!wh) throw new Error('Kho nhận hàng không tồn tại hoặc đã ngừng hoạt động.');

    const { fruit, createdNow } = resolveOrCreateFruit(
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
      true
    );

    const performer = db
      .prepare(`SELECT id FROM users WHERE id = ?`)
      .get(input.performedByUserId) as { id: number } | undefined;
    if (!performer) throw new Error('Nhân viên thực hiện không hợp lệ.');

    // Importing stock upgrades an untracked free-text product to stock-managed
    if (fruit.stock_managed === 0) {
      db.prepare(`UPDATE fruits SET stock_managed = 1, updated_at = ? WHERE id = ?`).run(
        nowIso(),
        fruit.id
      );
    }

    const txDate = input.transactionDate ? new Date(input.transactionDate).toISOString() : nowIso();
    const vnDate = toVnDate(txDate);
    const code = generateTxCode(vnDate);
    const createdAt = nowIso();

    const txInfo = db
      .prepare(
        `INSERT INTO transactions (
           code, type, source_warehouse_id, target_warehouse_id,
           performed_by_user_id, created_by_user_id, total_quantity,
           total_revenue, total_cost, total_profit,
           transaction_date, vn_date, note, status, idempotency_key, created_at
         ) VALUES (?, 'import', NULL, ?, ?, ?, ?, 0, ?, 0, ?, ?, ?, 'completed', ?, ?)`
      )
      .run(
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
        createdAt
      );

    const txId = Number(txInfo.lastInsertRowid);

    db.prepare(
      `INSERT INTO transaction_items (
         transaction_id, fruit_id, quantity, unit_cost, unit_sale_price,
         line_revenue, line_cost, line_profit, track_stock
       ) VALUES (?, ?, ?, ?, ?, 0, ?, 0, 1)`
    ).run(
      txId,
      fruit.id,
      input.quantity,
      input.unitCost,
      input.salePrice ?? fruit.sale_price,
      input.quantity * input.unitCost
    );

    db.prepare(
      `INSERT INTO inventory_batches (
         warehouse_id, fruit_id, initial_quantity, remaining_quantity,
         unit_cost, source_transaction_id, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(wh.id, fruit.id, input.quantity, input.quantity, input.unitCost, txId, txDate);

    db.prepare(
      `INSERT INTO warehouse_inventory (warehouse_id, fruit_id, quantity, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(warehouse_id, fruit_id)
       DO UPDATE SET quantity = quantity + excluded.quantity, updated_at = excluded.updated_at`
    ).run(wh.id, fruit.id, input.quantity, createdAt);

    if (input.billImageUrl) {
      db.prepare(
        `INSERT INTO transaction_bills (transaction_id, image_url, original_filename, uploaded_by_user_id, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(
        txId,
        input.billImageUrl,
        input.billFilename || 'bill-nhap.png',
        input.createdByUserId,
        input.note || '',
        createdAt
      );
    }

    const label =
      fruit.product_type === 'skin' && fruit.skin_name
        ? `${fruit.name} (${fruit.skin_name})`
        : fruit.name;
    addAuditLog(
      input.createdByUserId,
      'IMPORT_STOCK',
      'transaction',
      code,
      `Nhập ${input.quantity} ${label} vào ${wh.name}`
    );

    return { transactionId: txId, code, deduplicated: false, fruitCreated: createdNow };
  });
}

export function executeExportTransaction(input: ExportInput) {
  if (!Number.isInteger(input.quantity) || input.quantity <= 0) {
    throw new Error('Số lượng bán phải là số nguyên dương.');
  }
  if (!Number.isFinite(input.unitSalePrice) || input.unitSalePrice < 0) {
    throw new Error('Giá bán không hợp lệ.');
  }

  return runInImmediateTx(() => {
    const dupId = checkIdempotency(input.idempotencyKey);
    if (dupId !== null) {
      return { transactionId: dupId, deduplicated: true, fruitCreated: false };
    }

    const wh = db
      .prepare(`SELECT id, name FROM warehouses WHERE id = ? AND status = 'active'`)
      .get(input.sourceWarehouseId) as { id: number; name: string } | undefined;
    if (!wh) throw new Error('Kho xuất hàng không tồn tại hoặc đã ngừng hoạt động.');

    const explicitCost =
      input.unitCost !== undefined && Number.isFinite(Number(input.unitCost))
        ? Math.max(0, Number(input.unitCost))
        : undefined;

    const { fruit, createdNow } = resolveOrCreateFruit(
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
      true
    );

    const performer = db
      .prepare(`SELECT id, display_name FROM users WHERE id = ? AND status = 'active'`)
      .get(input.performedByUserId) as { id: number; display_name: string } | undefined;
    if (!performer) throw new Error('Nhân viên thực hiện không tồn tại hoặc đã bị khóa.');

    const inv = db
      .prepare(`SELECT quantity FROM warehouse_inventory WHERE warehouse_id = ? AND fruit_id = ?`)
      .get(wh.id, fruit.id) as { quantity: number } | undefined;

    const currentStock = inv?.quantity ?? 0;
    const enforceStock = !createdNow && fruit.stock_managed === 1;

    if (enforceStock && currentStock < input.quantity) {
      throw new Error(
        `Tồn kho không đủ! Kho "${wh.name}" hiện chỉ còn ${currentStock} sản phẩm "${fruit.name}".`
      );
    }

    const txDate = input.transactionDate ? new Date(input.transactionDate).toISOString() : nowIso();
    const vnDate = toVnDate(txDate);
    const code = generateTxCode(vnDate);
    const createdAt = nowIso();

    const fallbackCost = explicitCost ?? fruit.default_cost_price;
    const consumeQty = enforceStock ? input.quantity : Math.min(currentStock, input.quantity);
    let totalCost = 0;

    if (consumeQty > 0) {
      const fifo = consumeFifoBatches(wh.id, fruit.id, consumeQty, fallbackCost, createdAt);
      totalCost += fifo.totalCost;
      db.prepare(
        `UPDATE warehouse_inventory SET quantity = MAX(0, quantity - ?), updated_at = ?
         WHERE warehouse_id = ? AND fruit_id = ?`
      ).run(consumeQty, createdAt, wh.id, fruit.id);
    }

    const untrackedRemainder = input.quantity - consumeQty;
    if (untrackedRemainder > 0) {
      totalCost += untrackedRemainder * fallbackCost;
    }

    const totalRevenue = input.quantity * input.unitSalePrice;
    const totalProfit = totalRevenue - totalCost;
    const avgUnitCost = totalCost / input.quantity;

    const txInfo = db
      .prepare(
        `INSERT INTO transactions (
           code, type, source_warehouse_id, target_warehouse_id,
           performed_by_user_id, created_by_user_id, total_quantity,
           total_revenue, total_cost, total_profit,
           transaction_date, vn_date, note, status, idempotency_key, created_at
         ) VALUES (?, 'export', ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'completed', ?, ?)`
      )
      .run(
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
        createdAt
      );

    const txId = Number(txInfo.lastInsertRowid);

    db.prepare(
      `INSERT INTO transaction_items (
         transaction_id, fruit_id, quantity, unit_cost, unit_sale_price,
         line_revenue, line_cost, line_profit, track_stock
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      txId,
      fruit.id,
      input.quantity,
      avgUnitCost,
      input.unitSalePrice,
      totalRevenue,
      totalCost,
      totalProfit,
      enforceStock ? 1 : 0
    );

    if (input.billImageUrl) {
      db.prepare(
        `INSERT INTO transaction_bills (transaction_id, image_url, original_filename, uploaded_by_user_id, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(
        txId,
        input.billImageUrl,
        input.billFilename || 'bill-ban.png',
        input.createdByUserId,
        input.note || '',
        createdAt
      );
    }

    const label =
      fruit.product_type === 'skin' && fruit.skin_name
        ? `${fruit.name} (${fruit.skin_name})`
        : fruit.name;
    addAuditLog(
      input.createdByUserId,
      'EXPORT_SALE',
      'transaction',
      code,
      `Xuất bán ${input.quantity} ${label} từ ${wh.name}`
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

export function executeTransferTransaction(input: TransferInput) {
  if (!Number.isInteger(input.quantity) || input.quantity <= 0) {
    throw new Error('Số lượng chuyển kho phải là số nguyên dương.');
  }
  if (input.sourceWarehouseId === input.targetWarehouseId) {
    throw new Error('Kho nguồn và kho đích phải khác nhau.');
  }

  return runInImmediateTx(() => {
    const dupId = checkIdempotency(input.idempotencyKey);
    if (dupId !== null) {
      return { transactionId: dupId, deduplicated: true, fruitCreated: false };
    }

    const sourceWh = db
      .prepare(`SELECT id, name FROM warehouses WHERE id = ? AND status = 'active'`)
      .get(input.sourceWarehouseId) as { id: number; name: string } | undefined;
    if (!sourceWh) throw new Error('Kho nguồn không tồn tại hoặc đã ngừng hoạt động.');

    const targetWh = db
      .prepare(`SELECT id, name FROM warehouses WHERE id = ? AND status = 'active'`)
      .get(input.targetWarehouseId) as { id: number; name: string } | undefined;
    if (!targetWh) throw new Error('Kho đích không tồn tại hoặc đã ngừng hoạt động.');

    const { fruit } = resolveOrCreateFruit(
      {
        fruitId: input.fruitId,
        fruitName: input.fruitName,
        productType: input.productType,
        fruitCategory: input.fruitCategory,
        skinName: input.skinName,
      },
      'transfer',
      false
    );

    const inv = db
      .prepare(`SELECT quantity FROM warehouse_inventory WHERE warehouse_id = ? AND fruit_id = ?`)
      .get(sourceWh.id, fruit.id) as { quantity: number } | undefined;

    const currentStock = inv?.quantity ?? 0;
    if (currentStock < input.quantity) {
      throw new Error(
        `Kho "${sourceWh.name}" không đủ tồn kho để chuyển (còn ${currentStock}).`
      );
    }

    const txDate = input.transactionDate ? new Date(input.transactionDate).toISOString() : nowIso();
    const vnDate = toVnDate(txDate);
    const code = generateTxCode(vnDate);
    const createdAt = nowIso();

    const { totalCost, consumedBatches } = consumeFifoBatches(
      sourceWh.id,
      fruit.id,
      input.quantity,
      fruit.default_cost_price,
      createdAt
    );

    db.prepare(
      `UPDATE warehouse_inventory SET quantity = quantity - ?, updated_at = ?
       WHERE warehouse_id = ? AND fruit_id = ?`
    ).run(input.quantity, createdAt, sourceWh.id, fruit.id);

    db.prepare(
      `INSERT INTO warehouse_inventory (warehouse_id, fruit_id, quantity, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(warehouse_id, fruit_id)
       DO UPDATE SET quantity = quantity + excluded.quantity, updated_at = excluded.updated_at`
    ).run(targetWh.id, fruit.id, input.quantity, createdAt);

    const txInfo = db
      .prepare(
        `INSERT INTO transactions (
           code, type, source_warehouse_id, target_warehouse_id,
           performed_by_user_id, created_by_user_id, total_quantity,
           total_revenue, total_cost, total_profit,
           transaction_date, vn_date, note, status, idempotency_key, created_at
         ) VALUES (?, 'transfer', ?, ?, ?, ?, ?, 0, 0, 0, ?, ?, ?, 'completed', ?, ?)`
      )
      .run(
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
        createdAt
      );

    const txId = Number(txInfo.lastInsertRowid);

    const insertBatch = db.prepare(
      `INSERT INTO inventory_batches (
         warehouse_id, fruit_id, initial_quantity, remaining_quantity,
         unit_cost, source_transaction_id, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    for (const b of consumedBatches) {
      insertBatch.run(
        targetWh.id,
        fruit.id,
        b.quantity,
        b.quantity,
        b.unitCost,
        txId,
        b.createdAt
      );
    }

    db.prepare(
      `INSERT INTO transaction_items (
         transaction_id, fruit_id, quantity, unit_cost, unit_sale_price,
         line_revenue, line_cost, line_profit, track_stock
       ) VALUES (?, ?, ?, ?, ?, 0, 0, 0, 1)`
    ).run(txId, fruit.id, input.quantity, totalCost / input.quantity, fruit.sale_price);

    if (input.billImageUrl) {
      db.prepare(
        `INSERT INTO transaction_bills (transaction_id, image_url, original_filename, uploaded_by_user_id, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(
        txId,
        input.billImageUrl,
        input.billFilename || 'bill-chuyen-kho.png',
        input.createdByUserId,
        input.note || '',
        createdAt
      );
    }

    const label =
      fruit.product_type === 'skin' && fruit.skin_name
        ? `${fruit.name} (${fruit.skin_name})`
        : fruit.name;
    addAuditLog(
      input.createdByUserId,
      'TRANSFER_STOCK',
      'transaction',
      code,
      `Chuyển ${input.quantity} ${label} từ ${sourceWh.name} sang ${targetWh.name}`
    );

    addSystemNotification(
      input.createdByUserId,
      'Chuyển kho nội bộ',
      `Đã chuyển ${input.quantity} ${label} từ ${sourceWh.name} sang ${targetWh.name}.`,
      'transaction'
    );

    return { transactionId: txId, code, deduplicated: false, fruitCreated: false };
  });
}

export function executeAdjustmentTransaction(input: AdjustmentInput) {
  if (!Number.isInteger(input.deltaQuantity) || input.deltaQuantity === 0) {
    throw new Error('Số lượng điều chỉnh phải là số nguyên khác 0.');
  }
  if (!input.note || !input.note.trim()) {
    throw new Error('Giao dịch điều chỉnh bắt buộc phải ghi rõ lý do.');
  }

  return runInImmediateTx(() => {
    const dupId = checkIdempotency(input.idempotencyKey);
    if (dupId !== null) {
      return { transactionId: dupId, deduplicated: true, fruitCreated: false };
    }

    const wh = db
      .prepare(`SELECT id, name FROM warehouses WHERE id = ? AND status = 'active'`)
      .get(input.warehouseId) as { id: number; name: string } | undefined;
    if (!wh) throw new Error('Kho điều chỉnh không tồn tại.');

    const { fruit, createdNow } = resolveOrCreateFruit(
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
      input.deltaQuantity > 0
    );

    if (input.deltaQuantity > 0 && fruit.stock_managed === 0) {
      db.prepare(`UPDATE fruits SET stock_managed = 1, updated_at = ? WHERE id = ?`).run(
        nowIso(),
        fruit.id
      );
    }

    const inv = db
      .prepare(`SELECT quantity FROM warehouse_inventory WHERE warehouse_id = ? AND fruit_id = ?`)
      .get(wh.id, fruit.id) as { quantity: number } | undefined;
    const currentStock = inv?.quantity ?? 0;

    if (input.deltaQuantity < 0 && currentStock + input.deltaQuantity < 0) {
      throw new Error(`Không thể điều chỉnh giảm vượt quá tồn kho hiện tại (${currentStock}).`);
    }

    const txDate = input.transactionDate ? new Date(input.transactionDate).toISOString() : nowIso();
    const vnDate = toVnDate(txDate);
    const code = generateTxCode(vnDate);
    const createdAt = nowIso();
    const absQty = Math.abs(input.deltaQuantity);
    const unitCost = input.unitCost ?? fruit.default_cost_price;

    if (input.deltaQuantity > 0) {
      db.prepare(
        `INSERT INTO warehouse_inventory (warehouse_id, fruit_id, quantity, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(warehouse_id, fruit_id)
         DO UPDATE SET quantity = quantity + excluded.quantity, updated_at = excluded.updated_at`
      ).run(wh.id, fruit.id, absQty, createdAt);
    } else {
      consumeFifoBatches(wh.id, fruit.id, absQty, fruit.default_cost_price, createdAt);
      db.prepare(
        `UPDATE warehouse_inventory SET quantity = quantity - ?, updated_at = ?
         WHERE warehouse_id = ? AND fruit_id = ?`
      ).run(absQty, createdAt, wh.id, fruit.id);
    }

    const txInfo = db
      .prepare(
        `INSERT INTO transactions (
           code, type, source_warehouse_id, target_warehouse_id,
           performed_by_user_id, created_by_user_id, total_quantity,
           total_revenue, total_cost, total_profit,
           transaction_date, vn_date, note, status, idempotency_key, created_at
         ) VALUES (?, 'adjustment', ?, ?, ?, ?, ?, 0, 0, 0, ?, ?, ?, 'completed', ?, ?)`
      )
      .run(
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
        createdAt
      );

    const txId = Number(txInfo.lastInsertRowid);

    if (input.deltaQuantity > 0) {
      db.prepare(
        `INSERT INTO inventory_batches (
           warehouse_id, fruit_id, initial_quantity, remaining_quantity,
           unit_cost, source_transaction_id, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(wh.id, fruit.id, absQty, absQty, unitCost, txId, txDate);
    }

    db.prepare(
      `INSERT INTO transaction_items (
         transaction_id, fruit_id, quantity, unit_cost, unit_sale_price,
         line_revenue, line_cost, line_profit, track_stock
       ) VALUES (?, ?, ?, ?, ?, 0, 0, 0, 1)`
    ).run(txId, fruit.id, input.deltaQuantity, unitCost, fruit.sale_price);

    if (input.billImageUrl) {
      db.prepare(
        `INSERT INTO transaction_bills (transaction_id, image_url, original_filename, uploaded_by_user_id, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(
        txId,
        input.billImageUrl,
        input.billFilename || 'bill-dieu-chinh.png',
        input.createdByUserId,
        input.note.trim(),
        createdAt
      );
    }

    const label =
      fruit.product_type === 'skin' && fruit.skin_name
        ? `${fruit.name} (${fruit.skin_name})`
        : fruit.name;
    addAuditLog(
      input.createdByUserId,
      'ADJUST_STOCK',
      'transaction',
      code,
      `Điều chỉnh ${input.deltaQuantity > 0 ? '+' : ''}${input.deltaQuantity} ${label} tại ${wh.name}: ${input.note.trim()}`
    );

    return { transactionId: txId, code, deduplicated: false, fruitCreated: createdNow };
  });
}

/**
 * Chronologically rebuilds inventory_batches, warehouse_inventory, and FIFO COGS/profit
 * across all completed transactions. Must run inside BEGIN IMMEDIATE.
 */
export function rebuildInventoryFromLedger() {
  db.exec(`DELETE FROM inventory_batches;`);
  db.exec(`DELETE FROM warehouse_inventory;`);

  const now = nowIso();
  const completedTxs = db
    .prepare(
      `SELECT id, code, type, source_warehouse_id, target_warehouse_id, transaction_date
       FROM transactions
       WHERE COALESCE(status, 'completed') = 'completed'
       ORDER BY transaction_date ASC, id ASC`
    )
    .all() as Array<{
    id: number;
    code: string;
    type: 'import' | 'export' | 'transfer' | 'adjustment';
    source_warehouse_id: number | null;
    target_warehouse_id: number | null;
    transaction_date: string;
  }>;

  const getItemsStmt = db.prepare(
    `SELECT ti.id, ti.fruit_id, ti.quantity, ti.unit_cost, ti.unit_sale_price, ti.track_stock,
            f.name AS fruit_name, f.default_cost_price, f.deleted_at
     FROM transaction_items ti
     JOIN fruits f ON f.id = ti.fruit_id
     WHERE ti.transaction_id = ?
     ORDER BY ti.id ASC`
  );

  const getStockStmt = db.prepare(
    `SELECT quantity FROM warehouse_inventory WHERE warehouse_id = ? AND fruit_id = ?`
  );
  const upsertStockStmt = db.prepare(
    `INSERT INTO warehouse_inventory (warehouse_id, fruit_id, quantity, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(warehouse_id, fruit_id)
     DO UPDATE SET quantity = quantity + excluded.quantity, updated_at = excluded.updated_at`
  );
  const decStockStmt = db.prepare(
    `UPDATE warehouse_inventory SET quantity = MAX(0, quantity - ?), updated_at = ?
     WHERE warehouse_id = ? AND fruit_id = ?`
  );
  const insertBatchStmt = db.prepare(
    `INSERT INTO inventory_batches (
       warehouse_id, fruit_id, initial_quantity, remaining_quantity,
       unit_cost, source_transaction_id, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?)`
  );

  for (const tx of completedTxs) {
    const items = getItemsStmt.all(tx.id) as Array<{
      id: number;
      fruit_id: number;
      quantity: number;
      unit_cost: number;
      unit_sale_price: number;
      track_stock: number;
      fruit_name: string;
      default_cost_price: number;
      deleted_at: string | null;
    }>;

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
        insertBatchStmt.run(
          whId,
          item.fruit_id,
          item.quantity,
          item.quantity,
          item.unit_cost,
          tx.id,
          tx.transaction_date
        );
        upsertStockStmt.run(whId, item.fruit_id, item.quantity, now);

        const lineCost = item.quantity * item.unit_cost;
        txTotalQty += item.quantity;
        txTotalCost += lineCost;
        db.prepare(
          `UPDATE transaction_items SET line_revenue = 0, line_cost = ?, line_profit = 0 WHERE id = ?`
        ).run(lineCost, item.id);
      } else if (tx.type === 'export') {
        const whId = tx.source_warehouse_id;
        if (!whId) continue;
        const stockRow = getStockStmt.get(whId, item.fruit_id) as { quantity: number } | undefined;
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
          const fifo = consumeFifoBatches(
            whId,
            item.fruit_id,
            consumeQty,
            item.unit_cost || item.default_cost_price,
            tx.transaction_date
          );
          lineCost += fifo.totalCost;
          decStockStmt.run(consumeQty, now, whId, item.fruit_id);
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

        db.prepare(
          `UPDATE transaction_items
           SET unit_cost = ?, line_revenue = ?, line_cost = ?, line_profit = ?
           WHERE id = ?`
        ).run(avgUnitCost, lineRev, lineCost, lineProfit, item.id);
      } else if (tx.type === 'transfer') {
        const srcId = tx.source_warehouse_id;
        const dstId = tx.target_warehouse_id;
        if (!srcId || !dstId) continue;
        const stockRow = getStockStmt.get(srcId, item.fruit_id) as { quantity: number } | undefined;
        const currentStock = stockRow?.quantity ?? 0;
        if (currentStock < item.quantity) {
          throw new Error(
            `Không thể chỉnh sửa/hủy vì giao dịch chuyển kho ${tx.code} (${item.fruit_name}) sẽ thiếu tồn kho (cần ${item.quantity}, còn ${currentStock}).`
          );
        }

        const { consumedBatches } = consumeFifoBatches(
          srcId,
          item.fruit_id,
          item.quantity,
          item.unit_cost || item.default_cost_price,
          tx.transaction_date
        );
        decStockStmt.run(item.quantity, now, srcId, item.fruit_id);
        upsertStockStmt.run(dstId, item.fruit_id, item.quantity, now);

        for (const b of consumedBatches) {
          insertBatchStmt.run(
            dstId,
            item.fruit_id,
            b.quantity,
            b.quantity,
            b.unitCost,
            tx.id,
            b.createdAt
          );
        }
        txTotalQty += item.quantity;
      } else if (tx.type === 'adjustment') {
        if (item.quantity > 0 && tx.target_warehouse_id) {
          upsertStockStmt.run(tx.target_warehouse_id, item.fruit_id, item.quantity, now);
          insertBatchStmt.run(
            tx.target_warehouse_id,
            item.fruit_id,
            item.quantity,
            item.quantity,
            item.unit_cost,
            tx.id,
            tx.transaction_date
          );
        } else if (item.quantity < 0 && tx.source_warehouse_id) {
          const absQty = Math.abs(item.quantity);
          const stockRow = getStockStmt.get(tx.source_warehouse_id, item.fruit_id) as
            | { quantity: number }
            | undefined;
          const currentStock = stockRow?.quantity ?? 0;
          if (currentStock < absQty) {
            throw new Error(
              `Không thể chỉnh sửa/hủy vì giao dịch điều chỉnh ${tx.code} (${item.fruit_name}) sẽ làm tồn kho âm.`
            );
          }
          consumeFifoBatches(
            tx.source_warehouse_id,
            item.fruit_id,
            absQty,
            item.default_cost_price,
            tx.transaction_date
          );
          decStockStmt.run(absQty, now, tx.source_warehouse_id, item.fruit_id);
        }
        txTotalQty += item.quantity;
      }
    }

    if (items.some((i) => !i.deleted_at)) {
      db.prepare(
        `UPDATE transactions
         SET total_quantity = ?, total_revenue = ?, total_cost = ?, total_profit = ?
         WHERE id = ?`
      ).run(txTotalQty, txTotalRev, txTotalCost, txTotalProfit, tx.id);
    }
  }
}

export function editTransactionAndRecalculate(
  txId: number,
  adminUserId: number,
  input: EditTransactionInput
) {
  return runInImmediateTx(() => {
    const tx = db
      .prepare(
        `SELECT id, code, type, source_warehouse_id, target_warehouse_id,
                performed_by_user_id, transaction_date, note, status
         FROM transactions WHERE id = ?`
      )
      .get(txId) as
      | {
          id: number;
          code: string;
          type: 'import' | 'export' | 'transfer' | 'adjustment';
          source_warehouse_id: number | null;
          target_warehouse_id: number | null;
          performed_by_user_id: number;
          transaction_date: string;
          note: string;
          status: string;
        }
      | undefined;

    if (!tx) throw new Error('Không tìm thấy giao dịch.');
    if (tx.status === 'cancelled') {
      throw new Error('Không thể sửa giao dịch đã hủy.');
    }

    const item = db
      .prepare(`SELECT id, fruit_id, quantity, unit_cost, unit_sale_price FROM transaction_items WHERE transaction_id = ? LIMIT 1`)
      .get(txId) as
      | { id: number; fruit_id: number; quantity: number; unit_cost: number; unit_sale_price: number }
      | undefined;
    if (!item) throw new Error('Dữ liệu sản phẩm của giao dịch không tồn tại.');

    let nextFruitId = item.fruit_id;
    if (input.fruitId || input.fruitName) {
      const { fruit } = resolveOrCreateFruit(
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
        tx.type !== 'transfer'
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

    db.prepare(
      `UPDATE transactions
       SET source_warehouse_id = ?, target_warehouse_id = ?, performed_by_user_id = ?,
           transaction_date = ?, vn_date = ?, note = ?, updated_at = ?
       WHERE id = ?`
    ).run(nextSourceWh, nextTargetWh, nextPerformer, nextTxDate, nextVnDate, nextNote, now, txId);

    db.prepare(
      `UPDATE transaction_items
       SET fruit_id = ?, quantity = ?, unit_cost = ?, unit_sale_price = ?
       WHERE id = ?`
    ).run(nextFruitId, nextQty, nextUnitCost, nextUnitSale, item.id);

    rebuildInventoryFromLedger();

    addAuditLog(
      adminUserId,
      'UPDATE_TRANSACTION',
      'transaction',
      tx.code,
      `Cập nhật giao dịch ${tx.code} (SL: ${nextQty}) và tính lại tồn kho FIFO`
    );

    return { ok: true, code: tx.code };
  });
}

export function cancelTransactionAndRecalculate(
  txId: number,
  adminUserId: number,
  reason?: string
) {
  return runInImmediateTx(() => {
    const tx = db
      .prepare(`SELECT id, code, note, status FROM transactions WHERE id = ?`)
      .get(txId) as { id: number; code: string; note: string; status: string } | undefined;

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

    db.prepare(
      `UPDATE transactions SET status = 'cancelled', note = ?, updated_at = ? WHERE id = ?`
    ).run(updatedNote, nowIso(), txId);

    rebuildInventoryFromLedger();

    addAuditLog(
      adminUserId,
      'CANCEL_TRANSACTION',
      'transaction',
      tx.code,
      `Hủy giao dịch ${tx.code} và tính lại tồn kho chính xác${cleanReason ? `: ${cleanReason}` : ''}`
    );

    return { ok: true, code: tx.code };
  });
}
