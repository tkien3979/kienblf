import { query, queryOne, toVnDate } from './db.ts';
import type { AnalyticsDashboard } from '../src/types/app.ts';

function addDays(dateStr: string, delta: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + delta);
  return dt.toISOString().slice(0, 10);
}

function getWeekdayMonZero(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const day = dt.getUTCDay(); // 0=Sun..6=Sat
  return day === 0 ? 6 : day - 1; // 0=Mon..6=Sun
}

function getMonthBounds(dateStr: string, monthOffset = 0): { start: string; end: string } {
  const [y, m] = dateStr.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 + monthOffset, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0));
  return {
    start: first.toISOString().slice(0, 10),
    end: last.toISOString().slice(0, 10),
  };
}

export function resolveDateRange(
  preset: string,
  customStart?: string,
  customEnd?: string
): { startDate: string; endDate: string } {
  const today = toVnDate();
  switch (preset) {
    case 'today':
      return { startDate: today, endDate: today };
    case 'yesterday': {
      const yest = addDays(today, -1);
      return { startDate: yest, endDate: yest };
    }
    case 'last7':
      return { startDate: addDays(today, -6), endDate: today };
    case 'this_week': {
      const offset = getWeekdayMonZero(today);
      return { startDate: addDays(today, -offset), endDate: today };
    }
    case 'last_week': {
      const offset = getWeekdayMonZero(today);
      const thisMon = addDays(today, -offset);
      return { startDate: addDays(thisMon, -7), endDate: addDays(thisMon, -1) };
    }
    case 'this_month': {
      const bounds = getMonthBounds(today, 0);
      return { startDate: bounds.start, endDate: today };
    }
    case 'last_month': {
      const bounds = getMonthBounds(today, -1);
      return { startDate: bounds.start, endDate: bounds.end };
    }
    case 'custom': {
      const s = customStart && /^\d{4}-\d{2}-\d{2}$/.test(customStart) ? customStart : today;
      const e = customEnd && /^\d{4}-\d{2}-\d{2}$/.test(customEnd) ? customEnd : today;
      return s <= e ? { startDate: s, endDate: e } : { startDate: e, endDate: s };
    }
    default:
      return { startDate: addDays(today, -6), endDate: today };
  }
}

export async function computeAnalyticsDashboard(
  preset: string,
  customStart?: string,
  customEnd?: string
): Promise<AnalyticsDashboard> {
  const today = toVnDate();
  const weekOffset = getWeekdayMonZero(today);
  const thisWeekStart = addDays(today, -weekOffset);
  const thisMonthStart = getMonthBounds(today, 0).start;
  const { startDate, endDate } = resolveDateRange(preset, customStart, customEnd);

  const sumByRange = async (s: string, e: string) => {
    const row = await queryOne<{
      revenue: number;
      cogs: number;
      profit: number;
      sold_qty: number;
      import_capital: number;
    }>(
      `SELECT
         COALESCE(SUM(CASE WHEN type = 'export' THEN total_revenue ELSE 0 END), 0) AS revenue,
         COALESCE(SUM(CASE WHEN type = 'export' THEN total_cost ELSE 0 END), 0) AS cogs,
         COALESCE(SUM(CASE WHEN type = 'export' THEN total_profit ELSE 0 END), 0) AS profit,
         COALESCE(SUM(CASE WHEN type = 'export' THEN total_quantity ELSE 0 END), 0) AS sold_qty,
         COALESCE(SUM(CASE WHEN type = 'import' THEN total_cost ELSE 0 END), 0) AS import_capital
       FROM transactions
       WHERE vn_date >= $1 AND vn_date <= $2
         AND COALESCE(status, 'completed') = 'completed'`,
      [s, e]
    );
    return (
      row || {
        revenue: 0,
        cogs: 0,
        profit: 0,
        sold_qty: 0,
        import_capital: 0,
      }
    );
  };

  const [todayStats, weekStats, monthStats, periodStats, stockTotalsRow, whCountRow, capitalRow] =
    await Promise.all([
      sumByRange(today, today),
      sumByRange(thisWeekStart, today),
      sumByRange(thisMonthStart, today),
      sumByRange(startDate, endDate),
      queryOne<{ total_qty: number; normal_qty: number; skin_qty: number }>(
        `SELECT
           COALESCE(SUM(wi.quantity), 0) AS total_qty,
           COALESCE(SUM(CASE WHEN f.product_type = 'normal' THEN wi.quantity ELSE 0 END), 0) AS normal_qty,
           COALESCE(SUM(CASE WHEN f.product_type = 'skin' THEN wi.quantity ELSE 0 END), 0) AS skin_qty
         FROM warehouse_inventory wi
         JOIN warehouses w ON w.id = wi.warehouse_id AND w.status = 'active'
         JOIN fruits f ON f.id = wi.fruit_id AND f.deleted_at IS NULL`
      ),
      queryOne<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM warehouses WHERE status = 'active'`),
      queryOne<{ cap: number }>(
        `SELECT COALESCE(SUM(ib.remaining_quantity * ib.unit_cost), 0) AS cap
         FROM inventory_batches ib
         JOIN warehouses w ON w.id = ib.warehouse_id AND w.status = 'active'
         JOIN fruits f ON f.id = ib.fruit_id AND f.deleted_at IS NULL
         WHERE ib.remaining_quantity > 0`
      ),
    ]);

  const stockTotals = stockTotalsRow || { total_qty: 0, normal_qty: 0, skin_qty: 0 };

  // Daily series over selected range (bounded cleanly to <= 90 days for chart clarity)
  const rawDaily = await query<{
    date: string;
    revenue: number;
    profit: number;
    importCapital: number;
    soldQty: number;
  }>(
    `SELECT
       vn_date AS "date",
       COALESCE(SUM(CASE WHEN type = 'export' THEN total_revenue ELSE 0 END), 0) AS "revenue",
       COALESCE(SUM(CASE WHEN type = 'export' THEN total_profit ELSE 0 END), 0) AS "profit",
       COALESCE(SUM(CASE WHEN type = 'import' THEN total_cost ELSE 0 END), 0) AS "importCapital",
       COALESCE(SUM(CASE WHEN type = 'export' THEN total_quantity ELSE 0 END), 0) AS "soldQty"
     FROM transactions
     WHERE vn_date >= $1 AND vn_date <= $2
       AND COALESCE(status, 'completed') = 'completed'
     GROUP BY vn_date
     ORDER BY vn_date ASC`,
    [startDate, endDate]
  );

  const dailyMap = new Map(rawDaily.map((r) => [r.date, r]));
  const dailySeries: AnalyticsDashboard['dailySeries'] = [];
  let cursor = startDate;
  let guard = 0;
  while (cursor <= endDate && guard < 90) {
    const found = dailyMap.get(cursor);
    dailySeries.push(
      found || {
        date: cursor,
        revenue: 0,
        profit: 0,
        importCapital: 0,
        soldQty: 0,
      }
    );
    cursor = addDays(cursor, 1);
    guard += 1;
  }

  // Last 8 weeks series
  const weeklySeries: AnalyticsDashboard['weeklySeries'] = [];
  for (let w = 7; w >= 0; w--) {
    const wStart = addDays(thisWeekStart, -w * 7);
    const wEnd = w === 0 ? today : addDays(wStart, 6);
    const s = await sumByRange(wStart, wEnd);
    weeklySeries.push({
      label: `${wStart.slice(5)}`,
      revenue: s.revenue,
      profit: s.profit,
    });
  }

  // Last 6 months series
  const monthlySeries: AnalyticsDashboard['monthlySeries'] = [];
  for (let m = 5; m >= 0; m--) {
    const bounds = getMonthBounds(today, -m);
    const s = await sumByRange(bounds.start, m === 0 ? today : bounds.end);
    monthlySeries.push({
      label: bounds.start.slice(0, 7),
      revenue: s.revenue,
      profit: s.profit,
    });
  }

  // Staff revenue comparison in selected period
  const staffComparison = await query<AnalyticsDashboard['staffComparison'][number]>(
    `SELECT
       u.id AS "userId",
       u.display_name AS "displayName",
       u.role AS "role",
       COALESCE(SUM(CASE WHEN t.type = 'export' THEN t.total_revenue ELSE 0 END), 0) AS "revenue",
       COALESCE(SUM(CASE WHEN t.type = 'export' THEN t.total_profit ELSE 0 END), 0) AS "profit",
       COALESCE(SUM(CASE WHEN t.type = 'export' THEN t.total_quantity ELSE 0 END), 0) AS "soldQty",
       COUNT(CASE WHEN t.type = 'export' THEN 1 END) AS "txCount"
     FROM users u
     LEFT JOIN transactions t
       ON t.performed_by_user_id = u.id
      AND t.vn_date >= $1 AND t.vn_date <= $2
      AND COALESCE(t.status, 'completed') = 'completed'
     GROUP BY u.id, u.display_name, u.role
     ORDER BY "revenue" DESC, u.id ASC`,
    [startDate, endDate]
  );

  // Warehouse performance comparison
  const warehouseComparison = await query<AnalyticsDashboard['warehouseComparison'][number]>(
    `SELECT
       w.id AS "warehouseId",
       w.name AS "warehouseName",
       COALESCE((
         SELECT SUM(t.total_revenue) FROM transactions t
         WHERE t.type = 'export' AND t.source_warehouse_id = w.id
           AND COALESCE(t.status, 'completed') = 'completed'
           AND t.vn_date >= $1 AND t.vn_date <= $2
       ), 0) AS "revenue",
       COALESCE((
         SELECT SUM(t.total_profit) FROM transactions t
         WHERE t.type = 'export' AND t.source_warehouse_id = w.id
           AND COALESCE(t.status, 'completed') = 'completed'
           AND t.vn_date >= $3 AND t.vn_date <= $4
       ), 0) AS "profit",
       COALESCE((
         SELECT SUM(t.total_quantity) FROM transactions t
         WHERE t.type = 'export' AND t.source_warehouse_id = w.id
           AND COALESCE(t.status, 'completed') = 'completed'
           AND t.vn_date >= $5 AND t.vn_date <= $6
       ), 0) AS "soldQty",
       COALESCE((
         SELECT SUM(wi.quantity) FROM warehouse_inventory wi
         JOIN fruits f ON f.id = wi.fruit_id AND f.deleted_at IS NULL
         WHERE wi.warehouse_id = w.id
       ), 0) AS "currentStock"
     FROM warehouses w
     WHERE w.status = 'active'
     ORDER BY "revenue" DESC, w.id ASC`,
    [startDate, endDate, startDate, endDate, startDate, endDate]
  );

  return {
    kpis: {
      todayRevenue: todayStats.revenue,
      todayImportCapital: todayStats.import_capital,
      todayProfit: todayStats.profit,
      todaySoldQty: todayStats.sold_qty,
      totalStockQty: stockTotals.total_qty,
      totalNormalStockQty: stockTotals.normal_qty,
      totalSkinStockQty: stockTotals.skin_qty,
      totalWarehouses: whCountRow?.cnt ?? 0,
      totalInventoryCapital: capitalRow?.cap ?? 0,
      weekRevenue: weekStats.revenue,
      weekProfit: weekStats.profit,
      monthRevenue: monthStats.revenue,
      monthProfit: monthStats.profit,
      periodRevenue: periodStats.revenue,
      periodImportCapital: periodStats.import_capital,
      periodCostOfGoods: periodStats.cogs,
      periodProfit: periodStats.profit,
      periodSoldQty: periodStats.sold_qty,
    },
    dailySeries,
    weeklySeries,
    monthlySeries,
    staffComparison,
    warehouseComparison,
  };
}
