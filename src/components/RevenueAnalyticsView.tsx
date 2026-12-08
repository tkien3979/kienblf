import { useEffect, useState } from 'react';
import { BarChart3 } from 'lucide-react';
import { apiRequest, formatNumber, formatVnd, getTodayVnInput } from '../lib/api';
import type { AnalyticsDashboard } from '../types/app';
import { UserNameDisplay } from './ui/VerifiedAdminBadge';

interface RevenueAnalyticsViewProps {
  refreshTrigger: number;
}

const PRESETS = [
  { id: 'today', label: 'Hôm nay' },
  { id: 'yesterday', label: 'Hôm qua' },
  { id: 'last7', label: '7 ngày gần nhất' },
  { id: 'this_week', label: 'Tuần này' },
  { id: 'last_week', label: 'Tuần trước' },
  { id: 'this_month', label: 'Tháng này' },
  { id: 'last_month', label: 'Tháng trước' },
  { id: 'custom', label: 'Tùy chỉnh' },
];

export function RevenueAnalyticsView({ refreshTrigger }: RevenueAnalyticsViewProps) {
  const [preset, setPreset] = useState('last7');
  const [startDate, setStartDate] = useState(getTodayVnInput());
  const [endDate, setEndDate] = useState(getTodayVnInput());
  const [data, setData] = useState<AnalyticsDashboard | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const params = new URLSearchParams({ preset });
    if (preset === 'custom') {
      params.set('startDate', startDate);
      params.set('endDate', endDate);
    }
    apiRequest<AnalyticsDashboard>(`/api/analytics?${params.toString()}`)
      .then((res) => {
        if (active) setData(res);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [preset, startDate, endDate, refreshTrigger]);

  return (
    <div className="space-y-6">
      <div className="pb-4 border-b border-white/[0.06]">
        <h2 className="text-xl font-bold text-white flex items-center gap-2">
          <BarChart3 className="w-5 h-5 text-[#8B5CF6]" />
          <span>Doanh thu &amp; Lợi nhuận FIFO</span>
        </h2>
        <p className="text-sm text-slate-400 mt-0.5">
          Báo cáo tài chính chính xác theo ngày Việt Nam (GMT+7). Giá vốn tính theo từng lô nhập FIFO; chuyển kho không tính doanh thu.
        </p>
      </div>

      {/* Time Filter Bar */}
      <div className="rounded-xl bg-[#151B2B] border border-white/[0.08] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap gap-1.5">
          {PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setPreset(p.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                preset === p.id
                  ? 'bg-[#8B5CF6] text-white'
                  : 'bg-[#0B0F19] text-slate-300 hover:text-white border border-white/[0.06]'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        {preset === 'custom' && (
          <div className="flex items-center gap-2 text-xs">
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="px-3 py-1.5 rounded-lg bg-[#0B0F19] border border-white/10 text-white font-mono"
            />
            <span className="text-slate-400">đến</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="px-3 py-1.5 rounded-lg bg-[#0B0F19] border border-white/10 text-white font-mono"
            />
          </div>
        )}
      </div>

      {loading && !data ? (
        <p className="text-sm text-slate-400">Đang tổng hợp số liệu...</p>
      ) : data ? (
        <>
          {/* Selected Period Summary + Today/Week/Month KPIs */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <div className="rounded-xl bg-[#151B2B] border border-[#3B82F6]/30 p-4">
              <p className="text-xs text-slate-400">Doanh thu kỳ lọc</p>
              <p className="mt-1.5 text-xl font-bold text-white font-mono tabular-nums">
                {formatVnd(data.kpis.periodRevenue)}
              </p>
              <p className="mt-1 text-xs text-slate-400 tabular-nums">
                Bán: {formatNumber(data.kpis.periodSoldQty)} trái
              </p>
            </div>

            <div className="rounded-xl bg-[#151B2B] border border-white/[0.08] p-4">
              <p className="text-xs text-slate-400">Giá vốn hàng bán (FIFO)</p>
              <p className="mt-1.5 text-xl font-bold text-slate-200 font-mono tabular-nums">
                {formatVnd(data.kpis.periodCostOfGoods)}
              </p>
              <p className="mt-1 text-xs text-slate-400 tabular-nums">
                Vốn nhập kỳ: {formatVnd(data.kpis.periodImportCapital)}
              </p>
            </div>

            <div className="rounded-xl bg-[#151B2B] border border-emerald-500/30 p-4">
              <p className="text-xs text-slate-400">Lợi nhuận gộp kỳ lọc</p>
              <p
                className={`mt-1.5 text-xl font-bold font-mono tabular-nums ${
                  data.kpis.periodProfit >= 0 ? 'text-emerald-400' : 'text-red-400'
                }`}
              >
                {formatVnd(data.kpis.periodProfit)}
              </p>
              <p className="mt-1 text-xs text-slate-400">Doanh thu − Giá vốn</p>
            </div>

            <div className="rounded-xl bg-[#151B2B] border border-white/[0.08] p-4">
              <p className="text-xs text-slate-400">Tuần này</p>
              <p className="mt-1.5 text-lg font-bold text-white font-mono tabular-nums">
                {formatVnd(data.kpis.weekRevenue)}
              </p>
              <p className="mt-1 text-xs text-emerald-400 font-mono tabular-nums">
                Lãi: {formatVnd(data.kpis.weekProfit)}
              </p>
            </div>

            <div className="rounded-xl bg-[#151B2B] border border-white/[0.08] p-4">
              <p className="text-xs text-slate-400">Tháng này</p>
              <p className="mt-1.5 text-lg font-bold text-white font-mono tabular-nums">
                {formatVnd(data.kpis.monthRevenue)}
              </p>
              <p className="mt-1 text-xs text-emerald-400 font-mono tabular-nums">
                Lãi: {formatVnd(data.kpis.monthProfit)}
              </p>
            </div>
          </div>

          {/* Daily Revenue & Profit Chart */}
          <div className="rounded-xl bg-[#151B2B] border border-white/[0.08] p-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
              <div>
                <h3 className="text-base font-semibold text-white">
                  Biểu đồ Doanh thu &amp; Lợi nhuận theo ngày
                </h3>
                <p className="text-xs text-slate-400">
                  Mỗi ngày lưu trữ số liệu độc lập theo GMT+7, không bị xóa khi sang ngày mới
                </p>
              </div>
              <div className="flex items-center gap-4 text-xs text-slate-400">
                <span className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-[#3B82F6]" /> Doanh thu
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500" /> Lợi nhuận
                </span>
              </div>
            </div>

            <div className="overflow-x-auto">
              <div className="min-w-[460px] h-56 flex items-end gap-2 pt-4">
                {(() => {
                  const maxVal = Math.max(
                    1,
                    ...data.dailySeries.map((d) => Math.max(d.revenue, Math.abs(d.profit)))
                  );
                  return data.dailySeries.map((day) => {
                    const revH = Math.max(2, Math.round((day.revenue / maxVal) * 100));
                    const profH = Math.max(
                      2,
                      Math.round((Math.max(0, day.profit) / maxVal) * 100)
                    );
                    return (
                      <div
                        key={day.date}
                        className="flex-1 flex flex-col items-center gap-1.5 min-w-[28px]"
                      >
                        <div className="w-full h-40 flex items-end justify-center gap-1">
                          <div
                            className="w-2.5 sm:w-3.5 rounded-t bg-[#3B82F6]"
                            style={{ height: `${day.revenue > 0 ? revH : 2}%` }}
                            title={`${day.date} | Doanh thu: ${formatVnd(day.revenue)}`}
                          />
                          <div
                            className="w-2.5 sm:w-3.5 rounded-t bg-emerald-500"
                            style={{ height: `${day.profit > 0 ? profH : 2}%` }}
                            title={`${day.date} | Lợi nhuận: ${formatVnd(day.profit)}`}
                          />
                        </div>
                        <span className="text-[10px] text-slate-400 font-mono tabular-nums">
                          {day.date.slice(5)}
                        </span>
                      </div>
                    );
                  });
                })()}
              </div>
            </div>
          </div>

          {/* Weekly & Monthly Revenue Charts */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-xl bg-[#151B2B] border border-white/[0.08] p-5">
              <h3 className="text-base font-semibold text-white mb-4">
                Doanh thu theo tuần (8 tuần gần nhất)
              </h3>
              <div className="h-44 flex items-end gap-2">
                {(() => {
                  const maxW = Math.max(1, ...data.weeklySeries.map((w) => w.revenue));
                  return data.weeklySeries.map((w) => (
                    <div key={w.label} className="flex-1 flex flex-col items-center gap-1.5">
                      <div className="w-full h-32 flex items-end justify-center">
                        <div
                          className="w-5 sm:w-7 rounded-t bg-[#8B5CF6]"
                          style={{
                            height: `${w.revenue > 0 ? Math.max(5, Math.round((w.revenue / maxW) * 100)) : 2}%`,
                          }}
                          title={`Tuần ${w.label}: Doanh thu ${formatVnd(w.revenue)} | Lãi ${formatVnd(w.profit)}`}
                        />
                      </div>
                      <span className="text-[10px] text-slate-400 font-mono">{w.label}</span>
                    </div>
                  ));
                })()}
              </div>
            </div>

            <div className="rounded-xl bg-[#151B2B] border border-white/[0.08] p-5">
              <h3 className="text-base font-semibold text-white mb-4">
                Doanh thu theo tháng (6 tháng gần nhất)
              </h3>
              <div className="h-44 flex items-end gap-3">
                {(() => {
                  const maxM = Math.max(1, ...data.monthlySeries.map((m) => m.revenue));
                  return data.monthlySeries.map((m) => (
                    <div key={m.label} className="flex-1 flex flex-col items-center gap-1.5">
                      <div className="w-full h-32 flex items-end justify-center">
                        <div
                          className="w-6 sm:w-8 rounded-t bg-[#3B82F6]"
                          style={{
                            height: `${m.revenue > 0 ? Math.max(5, Math.round((m.revenue / maxM) * 100)) : 2}%`,
                          }}
                          title={`Tháng ${m.label}: Doanh thu ${formatVnd(m.revenue)} | Lãi ${formatVnd(m.profit)}`}
                        />
                      </div>
                      <span className="text-[10px] text-slate-400 font-mono">{m.label}</span>
                    </div>
                  ));
                })()}
              </div>
            </div>
          </div>

          {/* Staff Comparison & Warehouse Efficiency */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-xl bg-[#151B2B] border border-white/[0.08] p-5">
              <h3 className="text-base font-semibold text-white mb-4">
                So sánh doanh thu các nhân viên
              </h3>
              <div className="space-y-3">
                {(() => {
                  const maxStaff = Math.max(1, ...data.staffComparison.map((s) => s.revenue));
                  return data.staffComparison.map((s) => (
                    <div key={s.userId} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-white inline-flex items-center gap-1.5">
                          <UserNameDisplay
                            name={s.displayName}
                            role={s.role}
                            badgeClassName="w-3.5 h-3.5"
                          />
                          <span className="text-slate-400">({s.soldQty} trái)</span>
                        </span>
                        <span className="font-mono tabular-nums text-slate-200">
                          {formatVnd(s.revenue)}{' '}
                          <span className="text-emerald-400">(+{formatVnd(s.profit)})</span>
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-[#0B0F19] overflow-hidden">
                        <div
                          className="h-full bg-[#8B5CF6] rounded-full"
                          style={{ width: `${Math.round((s.revenue / maxStaff) * 100)}%` }}
                        />
                      </div>
                    </div>
                  ));
                })()}
              </div>
            </div>

            <div className="rounded-xl bg-[#151B2B] border border-white/[0.08] p-5">
              <h3 className="text-base font-semibold text-white mb-4">
                So sánh hiệu quả các kho
              </h3>
              <div className="space-y-3">
                {(() => {
                  const maxWh = Math.max(1, ...data.warehouseComparison.map((w) => w.revenue));
                  return data.warehouseComparison.map((w) => (
                    <div key={w.warehouseId} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-white">
                          {w.warehouseName}{' '}
                          <span className="text-slate-400">
                            (Bán {w.soldQty} · Tồn {w.currentStock})
                          </span>
                        </span>
                        <span className="font-mono tabular-nums text-slate-200">
                          {formatVnd(w.revenue)}{' '}
                          <span className="text-emerald-400">(+{formatVnd(w.profit)})</span>
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-[#0B0F19] overflow-hidden">
                        <div
                          className="h-full bg-[#3B82F6] rounded-full"
                          style={{ width: `${Math.round((w.revenue / maxWh) * 100)}%` }}
                        />
                      </div>
                    </div>
                  ));
                })()}
              </div>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
