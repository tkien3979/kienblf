import { useEffect, useState } from 'react';
import {
  ArrowRight,
  Bell,
  Boxes,
  DollarSign,
  Flame,
  MessageSquare,
  Package,
  Sparkles,
  TrendingUp,
  Warehouse as WarehouseIcon,
} from 'lucide-react';
import { apiRequest, formatNumber, formatVnDateTime, formatVnd } from '../lib/api';
import type {
  AnalyticsDashboard,
  AuthUser,
  FruitProduct,
  NotificationItem,
  TransactionBillRecord,
  TransactionRecord,
  Warehouse,
} from '../types/app';
import { ProductThumb } from './ui/ProductThumb';
import { UserNameDisplay } from './ui/VerifiedAdminBadge';

interface DashboardViewProps {
  user: AuthUser;
  unreadChatCount: number;
  notifications: NotificationItem[];
  onNavigate: (page: string) => void;
  refreshTrigger: number;
}

interface MasterOverviewPayload {
  summary: {
    totalStockQty: number;
    totalNormalQty: number;
    totalSkinQty: number;
    totalWarehouses: number;
    totalInventoryCapital?: number;
  };
  warehouses: Warehouse[];
  products: FruitProduct[];
}

export function DashboardView({
  user,
  unreadChatCount,
  notifications,
  onNavigate,
  refreshTrigger,
}: DashboardViewProps) {
  const isAdmin = user.role === 'admin';
  const [master, setMaster] = useState<MasterOverviewPayload | null>(null);
  const [analytics, setAnalytics] = useState<AnalyticsDashboard | null>(null);
  const [recentTx, setRecentTx] = useState<TransactionRecord[]>([]);
  const [recentBills, setRecentBills] = useState<TransactionBillRecord[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);

    const tasks: Promise<void>[] = [
      apiRequest<MasterOverviewPayload>('/api/overview/master').then((res) => {
        if (active) setMaster(res);
      }),
    ];

    if (isAdmin) {
      tasks.push(
        apiRequest<AnalyticsDashboard>('/api/analytics?preset=last7').then((res) => {
          if (active) setAnalytics(res);
        }),
        apiRequest<{ transactions: TransactionRecord[] }>('/api/transactions').then((res) => {
          if (active) setRecentTx(res.transactions.slice(0, 5));
        }),
        apiRequest<{ bills: TransactionBillRecord[] }>('/api/bills').then((res) => {
          if (active) setRecentBills(res.bills.slice(0, 4));
        })
      );
    }

    Promise.all(tasks)
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [isAdmin, refreshTrigger]);

  const unreadNotifs = notifications.filter((n) => !n.isRead).length;

  if (loading && !master) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-28 rounded-xl bg-[#151B2B] border border-white/[0.06] animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-white/[0.06]">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center gap-1.5 flex-wrap">
            <span>Xin chào,</span>
            <UserNameDisplay name={user.displayName} role={user.role} badgeClassName="w-5 h-5" />
          </h2>
          <p className="text-sm text-slate-400 mt-0.5">
            {isAdmin
              ? 'Tổng quan doanh thu, lợi nhuận FIFO và tồn kho toàn hệ thống KIENPLUS7979.'
              : 'Tổng quan tồn kho trái ác quỷ, Skin trái và thông báo nội bộ.'}
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => onNavigate('chat')}
            className="px-4 py-2 rounded-lg bg-[#151B2B] border border-white/10 hover:border-[#3B82F6]/60 text-sm font-medium text-slate-200 flex items-center gap-2 transition-colors whitespace-nowrap"
          >
            <MessageSquare className="w-4 h-4 text-[#3B82F6]" />
            <span>Chat nội bộ</span>
            {unreadChatCount > 0 && (
              <span className="font-mono text-xs font-semibold text-[#3B82F6] tabular-nums">
                ({unreadChatCount})
              </span>
            )}
          </button>
          {isAdmin && (
            <button
              type="button"
              onClick={() => onNavigate('transactions')}
              className="px-4 py-2 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-sm font-semibold flex items-center gap-2 transition-colors whitespace-nowrap"
            >
              <span>Tạo giao dịch</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* ADMIN KPI GRID */}
      {isAdmin && analytics && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="rounded-xl bg-[#151B2B] border border-white/[0.08] p-5">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Doanh thu hôm nay</span>
                <DollarSign className="w-4 h-4 text-[#3B82F6]" />
              </div>
              <p className="mt-2 text-2xl font-bold text-white font-mono tabular-nums">
                {formatVnd(analytics.kpis.todayRevenue)}
              </p>
              <p className="mt-1 text-xs text-slate-400 tabular-nums">
                Đã bán {formatNumber(analytics.kpis.todaySoldQty)} trái hôm nay
              </p>
            </div>

            <div className="rounded-xl bg-[#151B2B] border border-white/[0.08] p-5">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Lợi nhuận hôm nay</span>
                <TrendingUp className="w-4 h-4 text-emerald-400" />
              </div>
              <p
                className={`mt-2 text-2xl font-bold font-mono tabular-nums ${
                  analytics.kpis.todayProfit >= 0 ? 'text-emerald-400' : 'text-red-400'
                }`}
              >
                {formatVnd(analytics.kpis.todayProfit)}
              </p>
              <p className="mt-1 text-xs text-slate-400 tabular-nums">
                Vốn nhập hôm nay: {formatVnd(analytics.kpis.todayImportCapital)}
              </p>
            </div>

            <div className="rounded-xl bg-[#151B2B] border border-white/[0.08] p-5">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Tổng tồn kho toàn công ty</span>
                <Boxes className="w-4 h-4 text-[#8B5CF6]" />
              </div>
              <p className="mt-2 text-2xl font-bold text-white font-mono tabular-nums">
                {formatNumber(analytics.kpis.totalStockQty)} trái
              </p>
              <p className="mt-1 text-xs text-slate-400 tabular-nums">
                Vốn tồn FIFO: {formatVnd(analytics.kpis.totalInventoryCapital)}
              </p>
            </div>

            <div className="rounded-xl bg-[#151B2B] border border-white/[0.08] p-5">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Doanh thu tháng này</span>
                <WarehouseIcon className="w-4 h-4 text-[#3B82F6]" />
              </div>
              <p className="mt-2 text-2xl font-bold text-white font-mono tabular-nums">
                {formatVnd(analytics.kpis.monthRevenue)}
              </p>
              <p className="mt-1 text-xs text-emerald-400 tabular-nums">
                Lãi tháng: {formatVnd(analytics.kpis.monthProfit)}
              </p>
            </div>
          </div>

          {/* Admin 7-Day Revenue Bar Chart + Recent Transactions */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 rounded-xl bg-[#151B2B] border border-white/[0.08] p-5">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3 className="text-base font-semibold text-white">Doanh thu &amp; Lợi nhuận 7 ngày</h3>
                  <p className="text-xs text-slate-400">Tính theo ngày Việt Nam (GMT+7)</p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('revenue')}
                  className="text-xs font-medium text-[#8B5CF6] hover:text-purple-300"
                >
                  Xem chi tiết
                </button>
              </div>

              <div className="h-52 flex items-end gap-2 pt-4">
                {(() => {
                  const maxVal = Math.max(
                    1,
                    ...analytics.dailySeries.map((d) => Math.max(d.revenue, Math.abs(d.profit)))
                  );
                  return analytics.dailySeries.map((day) => {
                    const revH = Math.max(4, Math.round((day.revenue / maxVal) * 100));
                    const profH = Math.max(
                      4,
                      Math.round((Math.max(0, day.profit) / maxVal) * 100)
                    );
                    return (
                      <div key={day.date} className="flex-1 flex flex-col items-center gap-2 min-w-0">
                        <div className="w-full h-36 flex items-end justify-center gap-1">
                          <div
                            className="w-3 sm:w-4 rounded-t bg-[#3B82F6] transition-all"
                            style={{ height: `${day.revenue > 0 ? revH : 2}%` }}
                            title={`Doanh thu ${day.date}: ${formatVnd(day.revenue)}`}
                          />
                          <div
                            className="w-3 sm:w-4 rounded-t bg-emerald-500 transition-all"
                            style={{ height: `${day.profit > 0 ? profH : 2}%` }}
                            title={`Lợi nhuận ${day.date}: ${formatVnd(day.profit)}`}
                          />
                        </div>
                        <span className="text-[11px] text-slate-400 font-mono tabular-nums truncate">
                          {day.date.slice(5)}
                        </span>
                      </div>
                    );
                  });
                })()}
              </div>
              <div className="mt-3 pt-3 border-t border-white/[0.06] flex items-center gap-6 text-xs text-slate-400">
                <span className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-sm bg-[#3B82F6]" /> Doanh thu
                </span>
                <span className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500" /> Lợi nhuận gộp
                </span>
              </div>
            </div>

            {/* Notifications & Recent Bills */}
            <div className="rounded-xl bg-[#151B2B] border border-white/[0.08] p-5 flex flex-col">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-base font-semibold text-white flex items-center gap-2">
                  <Bell className="w-4 h-4 text-[#8B5CF6]" />
                  <span>Thông báo mới</span>
                  {unreadNotifs > 0 && (
                    <span className="text-xs font-mono text-[#8B5CF6]">({unreadNotifs})</span>
                  )}
                </h3>
              </div>

              <div className="space-y-3 flex-1 overflow-y-auto max-h-60">
                {notifications.length === 0 ? (
                  <p className="text-xs text-slate-500 py-6 text-center">Chưa có thông báo nào.</p>
                ) : (
                  notifications.slice(0, 5).map((n) => (
                    <div
                      key={n.id}
                      className="pb-3 border-b border-white/[0.06] last:border-0 last:pb-0"
                    >
                      <p className="text-xs font-semibold text-slate-100">{n.title}</p>
                      <p className="text-xs text-slate-400 mt-0.5 line-clamp-2">{n.body}</p>
                      <p className="text-[11px] text-slate-500 mt-1">{formatVnDateTime(n.createdAt)}</p>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* Recent Transactions & Recent Bills */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-xl bg-[#151B2B] border border-white/[0.08] p-5">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-base font-semibold text-white">Giao dịch gần đây</h3>
                <button
                  type="button"
                  onClick={() => onNavigate('transactions')}
                  className="text-xs text-[#3B82F6] hover:text-blue-400"
                >
                  Tất cả
                </button>
              </div>
              {recentTx.length === 0 ? (
                <p className="text-xs text-slate-500 py-8 text-center">
                  Chưa có giao dịch nhập/xuất nào.
                </p>
              ) : (
                <div className="divide-y divide-white/[0.06]">
                  {recentTx.map((tx) => (
                    <div key={tx.id} className="py-2.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-white truncate">
                          <span className="font-mono text-xs text-slate-400 mr-2">{tx.code}</span>
                          {tx.items[0]?.fruitName || 'Giao dịch'}
                        </p>
                        <p className="text-xs text-slate-400 flex items-center gap-1 flex-wrap">
                          <span>
                            {tx.type === 'import'
                              ? 'Nhập kho'
                              : tx.type === 'export'
                                ? 'Bán hàng'
                                : tx.type === 'transfer'
                                  ? 'Chuyển kho'
                                  : 'Điều chỉnh'}
                          </span>
                          <span>·</span>
                          <span>
                            SL: <span className="font-mono">{tx.totalQuantity}</span>
                          </span>
                          <span>·</span>
                          <UserNameDisplay
                            name={tx.performedByName}
                            role={tx.performedByRole}
                            badgeClassName="w-3.5 h-3.5"
                          />
                        </p>
                      </div>
                      <div className="text-right shrink-0 font-mono text-xs tabular-nums">
                        {tx.type === 'export' ? (
                          <>
                            <p className="text-white font-semibold">{formatVnd(tx.totalRevenue)}</p>
                            <p className="text-emerald-400">+{formatVnd(tx.totalProfit)}</p>
                          </>
                        ) : (
                          <p className="text-slate-400">{tx.vnDate}</p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-xl bg-[#151B2B] border border-white/[0.08] p-5">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-base font-semibold text-white">Bill giao dịch gần đây</h3>
                <button
                  type="button"
                  onClick={() => onNavigate('bills')}
                  className="text-xs text-[#3B82F6] hover:text-blue-400"
                >
                  Kho Bill
                </button>
              </div>
              {recentBills.length === 0 ? (
                <p className="text-xs text-slate-500 py-8 text-center">
                  Chưa có bill giao dịch nào được lưu.
                </p>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  {recentBills.map((bill) => (
                    <div
                      key={bill.id}
                      onClick={() => onNavigate('bills')}
                      className="rounded-lg bg-[#0B0F19] border border-white/[0.06] p-2.5 flex items-center gap-2.5 cursor-pointer hover:border-[#8B5CF6]/50 transition-colors"
                    >
                      <img
                        src={bill.imageUrl}
                        alt={bill.transactionCode}
                        referrerPolicy="no-referrer"
                        className="w-11 h-11 rounded object-cover shrink-0"
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-mono font-semibold text-white truncate">
                          {bill.transactionCode}
                        </p>
                        <p className="text-[11px] text-slate-400 truncate">{bill.fruitSummary}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {/* STAFF DASHBOARD (NO FINANCIAL DATA) */}
      {!isAdmin && master && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="rounded-xl bg-[#151B2B] border border-white/[0.08] p-5">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Tổng số trái trong Kho Tổng</span>
                <Package className="w-4 h-4 text-[#8B5CF6]" />
              </div>
              <p className="mt-2 text-2xl font-bold text-white font-mono tabular-nums">
                {formatNumber(master.summary.totalStockQty)} trái
              </p>
              <p className="mt-1 text-xs text-slate-400">
                Trên {master.summary.totalWarehouses} kho nhân viên
              </p>
            </div>

            <div className="rounded-xl bg-[#151B2B] border border-white/[0.08] p-5">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Tổng Trái thường</span>
                <Flame className="w-4 h-4 text-[#3B82F6]" />
              </div>
              <p className="mt-2 text-2xl font-bold text-white font-mono tabular-nums">
                {formatNumber(master.summary.totalNormalQty)} trái
              </p>
              <button
                type="button"
                onClick={() => onNavigate('normal-fruits')}
                className="mt-1 text-xs text-[#3B82F6] hover:underline"
              >
                Xem danh mục Trái thường
              </button>
            </div>

            <div className="rounded-xl bg-[#151B2B] border border-white/[0.08] p-5">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Tổng Skin trái</span>
                <Sparkles className="w-4 h-4 text-[#8B5CF6]" />
              </div>
              <p className="mt-2 text-2xl font-bold text-white font-mono tabular-nums">
                {formatNumber(master.summary.totalSkinQty)} Skin
              </p>
              <button
                type="button"
                onClick={() => onNavigate('skin-fruits')}
                className="mt-1 text-xs text-[#8B5CF6] hover:underline"
              >
                Xem danh mục Skin trái
              </button>
            </div>
          </div>

          {/* Notifications for Staff */}
          <div className="rounded-xl bg-[#151B2B] border border-white/[0.08] p-5">
            <h3 className="text-base font-semibold text-white mb-3 flex items-center gap-2">
              <Bell className="w-4 h-4 text-[#8B5CF6]" />
              <span>Thông báo từ hệ thống</span>
            </h3>
            {notifications.length === 0 ? (
              <p className="text-xs text-slate-500 py-4">Chưa có thông báo mới.</p>
            ) : (
              <div className="divide-y divide-white/[0.06]">
                {notifications.slice(0, 6).map((n) => (
                  <div key={n.id} className="py-2.5">
                    <p className="text-sm font-medium text-white">{n.title}</p>
                    <p className="text-xs text-slate-400 mt-0.5">{n.body}</p>
                    <p className="text-[11px] text-slate-500 mt-1">{formatVnDateTime(n.createdAt)}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}

      {/* Warehouses List + Product Snapshot (Both Admin & Staff) */}
      {master && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="rounded-xl bg-[#151B2B] border border-white/[0.08] p-5">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-base font-semibold text-white">Danh sách các kho</h3>
              <button
                type="button"
                onClick={() => onNavigate('staff-warehouses')}
                className="text-xs text-[#3B82F6] hover:text-blue-400"
              >
                Xem chi tiết kho
              </button>
            </div>
            {master.warehouses.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">Chưa có kho nào.</p>
            ) : (
              <div className="divide-y divide-white/[0.06]">
                {master.warehouses.map((wh) => (
                  <div key={wh.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-white truncate">{wh.name}</p>
                      <p className="text-xs text-slate-400 flex items-center gap-1">
                        <span>Chủ kho:</span>
                        <UserNameDisplay
                          name={wh.ownerDisplayName}
                          role={wh.ownerRole}
                          badgeClassName="w-3.5 h-3.5"
                        />
                      </p>
                    </div>
                    <div className="text-right font-mono text-xs tabular-nums shrink-0">
                      <p className="text-white font-semibold">{formatNumber(wh.totalQuantity)} trái</p>
                      <p className="text-slate-400">
                        Thường: {wh.normalQuantity} · Skin: {wh.skinQuantity}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-xl bg-[#151B2B] border border-white/[0.08] p-5">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-base font-semibold text-white">Sản phẩm nổi bật trong kho</h3>
              <button
                type="button"
                onClick={() => onNavigate('master-warehouse')}
                className="text-xs text-[#8B5CF6] hover:text-purple-300"
              >
                Mở Kho Tổng
              </button>
            </div>
            {master.products.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">
                Chưa có sản phẩm nào trong danh mục.
              </p>
            ) : (
              <div className="divide-y divide-white/[0.06]">
                {master.products.slice(0, 6).map((p) => (
                  <div key={p.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <ProductThumb
                        imageUrl={p.imageUrl}
                        name={p.name}
                        productType={p.productType}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-white truncate">
                          {p.productType === 'skin' && p.skinName ? `${p.name} · ${p.skinName}` : p.name}
                        </p>
                        <p className="text-xs text-slate-400">
                          {p.productType === 'skin' ? 'Skin trái' : 'Trái thường'} · {p.sku}
                        </p>
                      </div>
                    </div>
                    <div className="text-right font-mono text-xs tabular-nums shrink-0">
                      <p className="text-white font-semibold">{formatNumber(p.totalQuantity)} cái</p>
                      <p className="text-[#3B82F6]">{formatVnd(p.salePrice)}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
