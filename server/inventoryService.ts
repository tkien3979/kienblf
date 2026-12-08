import { db, addAuditLog, addSystemNotification, nowIso, toVnDate } from './db.ts';

function generateTxCode(vnDate: string): string {
  const compact = vnDate.replace(/-/g, '');
  const countRow = db
    .prepare(`SELECT COUNT(*) AS cnt FROM transactions WHERE vn_date = ?`)
    .get(vnDate) as { cnt: number };
  const seq = String((countRow?.cnt ?? 0) + 1).padStart(4, '0');
  return `GD-${compact}-${seq}`;
}

export interface ImportInput {
  targetWarehouseId: number;
  fruitId: number;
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

export interface ExportInput {
  sourceWarehouseId: number;
  fruitId: number;
  quantity: number;
  unitSalePrice: number;
  performedByUserId: number;
  createdByUserId: number;
  transactionDate?: string;
  note?: string;
  billImageUrl?: string | null;
  billFilename?: string | null;
  idempotencyKey?: string | null;
}

export interface TransferInput {
  sourceWarehouseId: number;
  targetWarehouseId: number;
  fruitId: number;
  quantity: number;
  performedByUserId: number;
  createdByUserId: number;
  transactionDate?: string;
  note?: string;
  billImageUrl?: string | null;
  billFilename?: string | null;
  idempotencyKey?: string | null;
}

export interface AdjustmentInput {
  warehouseId: number;
  fruitId: number;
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
      return { transactionId: dupId, deduplicated: true };
    }

    const wh = db
      .prepare(`SELECT id, name FROM warehouses WHERE id = ? AND status = 'active'`)
      .get(input.targetWarehouseId) as { id: number; name: string } | undefined;
    if (!wh) throw new Error('Kho nhận hàng không tồn tại hoặc đã ngừng hoạt động.');

    const fruit = db
      .prepare(`SELECT id, name, product_type, skin_name, sale_price FROM fruits WHERE id = ?`)
      .get(input.fruitId) as
      | { id: number; name: string; product_type: string; skin_name: string | null; sale_price: number }
      | undefined;
    if (!fruit) throw new Error('Sản phẩm không tồn tại.');

    const performer = db
      .prepare(`SELECT id FROM users WHERE id = ?`)
      .get(input.performedByUserId) as { id: number } | undefined;
    if (!performer) throw new Error('Nhân viên thực hiện không hợp lệ.');

    const txDate = input.transactionDate ? new Date(input.transactionDate).toISOString() : nowIso();
    const vnDate = toVnDate(txDate);
    const code = generateTxCode(vnDate);
    const createdAt = nowIso();

    // Import does NOT count as revenue or expense at import time.
    const txInfo = db
      .prepare(
        `INSERT INTO transactions (
           code, type, source_warehouse_id, target_warehouse_id,
           performed_by_user_id, created_by_user_id, total_quantity,
           total_revenue, total_cost, total_profit,
           transaction_date, vn_date, note, idempotency_key, created_at
         ) VALUES (?, 'import', NULL, ?, ?, ?, ?, 0, ?, 0, ?, ?, ?, ?, ?)`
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
         line_revenue, line_cost, line_profit
       ) VALUES (?, ?, ?, ?, ?, 0, ?, 0)`
    ).run(
      txId,
      fruit.id,
      input.quantity,
      input.unitCost,
      fruit.sale_price,
      input.quantity * input.unitCost
    );

    // Create FIFO batch
    db.prepare(
      `INSERT INTO inventory_batches (
         warehouse_id, fruit_id, initial_quantity, remaining_quantity,
         unit_cost, source_transaction_id, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(wh.id, fruit.id, input.quantity, input.quantity, input.unitCost, txId, txDate);

    // Upsert warehouse inventory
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

    const label = fruit.product_type === 'skin' && fruit.skin_name ? `${fruit.name} (${fruit.skin_name})` : fruit.name;
    addAuditLog(
      input.createdByUserId,
      'IMPORT_STOCK',
      'transaction',
      code,
      `Nhập ${input.quantity} ${label} vào ${wh.name}`
    );

    return { transactionId: txId, code, deduplicated: false };
  });
}

function consumeFifoBatches(
  warehouseId: number,
  fruitId: number,
  quantityNeeded: number,
  fallbackUnitCost: number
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
      createdAt: nowIso(),
    });
  }

  return { totalCost, consumedBatches };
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
      return { transactionId: dupId, deduplicated: true };
    }

    const wh = db
      .prepare(`SELECT id, name FROM warehouses WHERE id = ? AND status = 'active'`)
      .get(input.sourceWarehouseId) as { id: number; name: string } | undefined;
    if (!wh) throw new Error('Kho xuất hàng không tồn tại hoặc đã ngừng hoạt động.');

    const fruit = db
      .prepare(
        `SELECT id, name, product_type, skin_name, default_cost_price FROM fruits WHERE id = ?`
      )
      .get(input.fruitId) as
      | {
          id: number;
          name: string;
          product_type: string;
          skin_name: string | null;
          default_cost_price: number;
        }
      | undefined;
    if (!fruit) throw new Error('Sản phẩm không tồn tại.');

    const performer = db
      .prepare(`SELECT id, display_name FROM users WHERE id = ? AND status = 'active'`)
      .get(input.performedByUserId) as { id: number; display_name: string } | undefined;
    if (!performer) throw new Error('Nhân viên thực hiện không tồn tại hoặc đã bị khóa.');

    const inv = db
      .prepare(`SELECT quantity FROM warehouse_inventory WHERE warehouse_id = ? AND fruit_id = ?`)
      .get(wh.id, fruit.id) as { quantity: number } | undefined;

    const currentStock = inv?.quantity ?? 0;
    if (currentStock < input.quantity) {
      throw new Error(
        `Tồn kho không đủ! Kho "${wh.name}" hiện chỉ còn ${currentStock} sản phẩm này.`
      );
    }

    const txDate = input.transactionDate ? new Date(input.transactionDate).toISOString() : nowIso();
    const vnDate = toVnDate(txDate);
    const code = generateTxCode(vnDate);
    const createdAt = nowIso();

    const { totalCost } = consumeFifoBatches(
      wh.id,
      fruit.id,
      input.quantity,
      fruit.default_cost_price
    );
    const totalRevenue = input.quantity * input.unitSalePrice;
    const totalProfit = totalRevenue - totalCost;
    const avgUnitCost = totalCost / input.quantity;

    // Decrement warehouse inventory
    db.prepare(
      `UPDATE warehouse_inventory SET quantity = quantity - ?, updated_at = ?
       WHERE warehouse_id = ? AND fruit_id = ?`
    ).run(input.quantity, createdAt, wh.id, fruit.id);

    const txInfo = db
      .prepare(
        `INSERT INTO transactions (
           code, type, source_warehouse_id, target_warehouse_id,
           performed_by_user_id, created_by_user_id, total_quantity,
           total_revenue, total_cost, total_profit,
           transaction_date, vn_date, note, idempotency_key, created_at
         ) VALUES (?, 'export', ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
         line_revenue, line_cost, line_profit
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      txId,
      fruit.id,
      input.quantity,
      avgUnitCost,
      input.unitSalePrice,
      totalRevenue,
      totalCost,
      totalProfit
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

    const label = fruit.product_type === 'skin' && fruit.skin_name ? `${fruit.name} (${fruit.skin_name})` : fruit.name;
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
      return { transactionId: dupId, deduplicated: true };
    }

    const sourceWh = db
      .prepare(`SELECT id, name FROM warehouses WHERE id = ? AND status = 'active'`)
      .get(input.sourceWarehouseId) as { id: number; name: string } | undefined;
    if (!sourceWh) throw new Error('Kho nguồn không tồn tại hoặc đã ngừng hoạt động.');

    const targetWh = db
      .prepare(`SELECT id, name FROM warehouses WHERE id = ? AND status = 'active'`)
      .get(input.targetWarehouseId) as { id: number; name: string } | undefined;
    if (!targetWh) throw new Error('Kho đích không tồn tại hoặc đã ngừng hoạt động.');

    const fruit = db
      .prepare(
        `SELECT id, name, product_type, skin_name, default_cost_price, sale_price FROM fruits WHERE id = ?`
      )
      .get(input.fruitId) as
      | {
          id: number;
          name: string;
          product_type: string;
          skin_name: string | null;
          default_cost_price: number;
          sale_price: number;
        }
      | undefined;
    if (!fruit) throw new Error('Sản phẩm không tồn tại.');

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

    // Move FIFO batches while preserving exact original unit_cost and timestamps
    const { totalCost, consumedBatches } = consumeFifoBatches(
      sourceWh.id,
      fruit.id,
      input.quantity,
      fruit.default_cost_price
    );

    // Decrement source warehouse
    db.prepare(
      `UPDATE warehouse_inventory SET quantity = quantity - ?, updated_at = ?
       WHERE warehouse_id = ? AND fruit_id = ?`
    ).run(input.quantity, createdAt, sourceWh.id, fruit.id);

    // Increment target warehouse
    db.prepare(
      `INSERT INTO warehouse_inventory (warehouse_id, fruit_id, quantity, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(warehouse_id, fruit_id)
       DO UPDATE SET quantity = quantity + excluded.quantity, updated_at = excluded.updated_at`
    ).run(targetWh.id, fruit.id, input.quantity, createdAt);

    // Transfer never records revenue or profit
    const txInfo = db
      .prepare(
        `INSERT INTO transactions (
           code, type, source_warehouse_id, target_warehouse_id,
           performed_by_user_id, created_by_user_id, total_quantity,
           total_revenue, total_cost, total_profit,
           transaction_date, vn_date, note, idempotency_key, created_at
         ) VALUES (?, 'transfer', ?, ?, ?, ?, ?, 0, 0, 0, ?, ?, ?, ?, ?)`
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

    // Recreate transferred batches in target warehouse with exact cost basis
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
         line_revenue, line_cost, line_profit
       ) VALUES (?, ?, ?, ?, ?, 0, 0, 0)`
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

    const label = fruit.product_type === 'skin' && fruit.skin_name ? `${fruit.name} (${fruit.skin_name})` : fruit.name;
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

    return { transactionId: txId, code, deduplicated: false };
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
      return { transactionId: dupId, deduplicated: true };
    }

    const wh = db
      .prepare(`SELECT id, name FROM warehouses WHERE id = ? AND status = 'active'`)
      .get(input.warehouseId) as { id: number; name: string } | undefined;
    if (!wh) throw new Error('Kho điều chỉnh không tồn tại.');

    const fruit = db
      .prepare(
        `SELECT id, name, product_type, skin_name, default_cost_price, sale_price FROM fruits WHERE id = ?`
      )
      .get(input.fruitId) as
      | {
          id: number;
          name: string;
          product_type: string;
          skin_name: string | null;
          default_cost_price: number;
          sale_price: number;
        }
      | undefined;
    if (!fruit) throw new Error('Sản phẩm không tồn tại.');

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
      consumeFifoBatches(wh.id, fruit.id, absQty, fruit.default_cost_price);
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
           transaction_date, vn_date, note, idempotency_key, created_at
         ) VALUES (?, 'adjustment', ?, ?, ?, ?, ?, 0, 0, 0, ?, ?, ?, ?, ?)`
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
         line_revenue, line_cost, line_profit
       ) VALUES (?, ?, ?, ?, ?, 0, 0, 0)`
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

    const label = fruit.product_type === 'skin' && fruit.skin_name ? `${fruit.name} (${fruit.skin_name})` : fruit.name;
    addAuditLog(
      input.createdByUserId,
      'ADJUST_STOCK',
      'transaction',
      code,
      `Điều chỉnh ${input.deltaQuantity > 0 ? '+' : ''}${input.deltaQuantity} ${label} tại ${wh.name}: ${input.note.trim()}`
    );

    return { transactionId: txId, code, deduplicated: false };
  });
}
