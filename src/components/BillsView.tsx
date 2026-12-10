import { useEffect, useState } from 'react';
import { Download, FileImage, Plus, Search, X, ZoomIn } from 'lucide-react';
import { apiRequest, formatNumber, formatVnDateTime, formatVnd } from '../lib/api';
import type {
  AuthUser,
  TransactionBillRecord,
  TransactionRecord,
  Warehouse,
} from '../types/app';
import { ImageDropzone } from './ui/ImageDropzone';
import { UserNameDisplay } from './ui/VerifiedAdminBadge';

interface BillsViewProps {
  refreshTrigger: number;
  onRefresh: () => void;
}

export function BillsView({ refreshTrigger, onRefresh }: BillsViewProps) {
  const [bills, setBills] = useState<TransactionBillRecord[]>([]);
  const [transactions, setTransactions] = useState<TransactionRecord[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [staff, setStaff] = useState<AuthUser[]>([]);
  const [loading, setLoading] = useState(true);

  // Filters
  const [search, setSearch] = useState('');
  const [dateFilter, setDateFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [warehouseFilter, setWarehouseFilter] = useState('');
  const [staffFilter, setStaffFilter] = useState('');

  // Zoom modal
  const [zoomedBill, setZoomedBill] = useState<TransactionBillRecord | null>(null);

  // Attach bill modal
  const [showAttach, setShowAttach] = useState(false);
  const [attachTxId, setAttachTxId] = useState<number | ''>('');
  const [attachImageUrl, setAttachImageUrl] = useState<string | null>(null);
  const [attachFilename, setAttachFilename] = useState<string | undefined>(undefined);
  const [attachNote, setAttachNote] = useState('');
  const [attaching, setAttaching] = useState(false);
  const [attachError, setAttachError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([
      apiRequest<{ warehouses: Warehouse[] }>('/api/warehouses'),
      apiRequest<{ users: AuthUser[] }>('/api/users'),
      apiRequest<{ transactions: TransactionRecord[] }>('/api/transactions'),
    ]).then(([wRes, uRes, tRes]) => {
      if (!active) return;
      setWarehouses(wRes.warehouses);
      setStaff(uRes.users);
      setTransactions(tRes.transactions);
      if (tRes.transactions.length > 0) {
        setAttachTxId((prev) => prev || tRes.transactions[0].id);
      }
    });
    return () => {
      active = false;
    };
  }, [refreshTrigger]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const params = new URLSearchParams();
    if (search.trim()) params.set('search', search.trim());
    if (dateFilter) params.set('date', dateFilter);
    if (typeFilter) params.set('type', typeFilter);
    if (warehouseFilter) params.set('warehouseId', warehouseFilter);
    if (staffFilter) params.set('staffId', staffFilter);

    apiRequest<{ bills: TransactionBillRecord[] }>(`/api/bills?${params.toString()}`)
      .then((res) => {
        if (active) setBills(res.bills);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [search, dateFilter, typeFilter, warehouseFilter, staffFilter, refreshTrigger]);

  async function handleAttachBill(e: React.FormEvent) {
    e.preventDefault();
    if (!attachTxId || !attachImageUrl) {
      setAttachError('Vui lòng chọn giao dịch và tải ảnh bill lên.');
      return;
    }
    setAttaching(true);
    setAttachError(null);
    try {
      await apiRequest(`/api/bills/${attachTxId}`, {
        method: 'POST',
        body: JSON.stringify({
          imageUrl: attachImageUrl,
          originalFilename: attachFilename || 'bill.png',
          note: attachNote.trim(),
        }),
      });
      setShowAttach(false);
      setAttachImageUrl(null);
      setAttachNote('');
      onRefresh();
    } catch (err: unknown) {
      setAttachError(err instanceof Error ? err.message : 'Không thể lưu bill.');
    } finally {
      setAttaching(false);
    }
  }

  async function handleDownloadBill(
    e: React.MouseEvent<HTMLAnchorElement>,
    bill: TransactionBillRecord
  ) {
    e.preventDefault();
    const filename = bill.originalFilename || `${bill.transactionCode}.png`;
    try {
      const response = await fetch(bill.imageUrl);
      if (!response.ok) throw new Error('Download failed');
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(objectUrl);
    } catch {
      const fallback = document.createElement('a');
      fallback.href = bill.imageUrl;
      fallback.target = '_blank';
      fallback.rel = 'noopener noreferrer';
      fallback.download = filename;
      document.body.appendChild(fallback);
      fallback.click();
      fallback.remove();
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-white/[0.06]">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center gap-2">
            <FileImage className="w-5 h-5 text-[#8B5CF6]" />
            <span>Bill giao dịch</span>
          </h2>
          <p className="text-sm text-slate-400 mt-0.5">
            Kho lưu trữ vĩnh viễn toàn bộ hình ảnh bill và thông số tài chính của từng giao dịch.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowAttach(true)}
          className="px-4 py-2 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-sm font-semibold flex items-center gap-2 transition-colors w-fit whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span>Upload Bill bổ sung</span>
        </button>
      </div>

      {/* Filters */}
      <div className="rounded-xl bg-[#151B2B] border border-white/[0.08] p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm mã GD, tên trái..."
            className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#0B0F19] border border-white/10 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#8B5CF6]"
          />
        </div>

        <input
          type="date"
          value={dateFilter}
          onChange={(e) => setDateFilter(e.target.value)}
          className="w-full px-3 py-2 rounded-lg bg-[#0B0F19] border border-white/10 text-sm text-white font-mono focus:outline-none focus:border-[#8B5CF6]"
        />

        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          className="w-full px-3 py-2 rounded-lg bg-[#0B0F19] border border-white/10 text-sm text-white focus:outline-none focus:border-[#8B5CF6]"
        >
          <option value="">Tất cả loại GD</option>
          <option value="import">Nhập kho</option>
          <option value="export">Xuất bán</option>
          <option value="transfer">Chuyển kho</option>
          <option value="adjustment">Điều chỉnh</option>
        </select>

        <select
          value={warehouseFilter}
          onChange={(e) => setWarehouseFilter(e.target.value)}
          className="w-full px-3 py-2 rounded-lg bg-[#0B0F19] border border-white/10 text-sm text-white focus:outline-none focus:border-[#8B5CF6]"
        >
          <option value="">Tất cả kho</option>
          {warehouses.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
            </option>
          ))}
        </select>

        <select
          value={staffFilter}
          onChange={(e) => setStaffFilter(e.target.value)}
          className="w-full px-3 py-2 rounded-lg bg-[#0B0F19] border border-white/10 text-sm text-white focus:outline-none focus:border-[#8B5CF6]"
        >
          <option value="">Tất cả nhân viên</option>
          {staff.map((u) => (
            <option key={u.id} value={u.id}>
              {u.displayName}
            </option>
          ))}
        </select>
      </div>

      {/* Bills Grid */}
      {loading ? (
        <p className="text-sm text-slate-400">Đang tải danh sách bill...</p>
      ) : bills.length === 0 ? (
        <div className="rounded-xl bg-[#151B2B] border border-white/[0.08] p-12 text-center text-sm text-slate-400">
          Không tìm thấy bill giao dịch nào khớp bộ lọc.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {bills.map((bill) => (
            <div
              key={bill.id}
              className="rounded-xl bg-[#151B2B] border border-white/[0.08] overflow-hidden flex flex-col"
            >
              <div
                onClick={() => setZoomedBill(bill)}
                className="relative h-52 bg-[#0B0F19] cursor-pointer group overflow-hidden"
              >
                <img
                  src={bill.imageUrl}
                  alt={bill.transactionCode}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent flex items-end justify-between p-3">
                  <div>
                    <p className="font-mono text-xs font-bold text-white flex items-center gap-2">
                      <span>{bill.transactionCode}</span>
                      {bill.transactionStatus === 'cancelled' && (
                        <span className="text-[10px] font-sans font-semibold text-red-300 bg-red-950/80 px-1.5 py-0.5 rounded">
                          GD đã hủy
                        </span>
                      )}
                    </p>
                    <p className="text-[11px] text-slate-300">
                      {formatVnDateTime(bill.transactionDate)}
                    </p>
                  </div>
                  <span className="p-2 rounded-lg bg-black/50 text-white">
                    <ZoomIn className="w-4 h-4" />
                  </span>
                </div>
              </div>

              <div className="p-4 space-y-2.5 text-xs flex-1 flex flex-col">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-sm text-white truncate">
                    {bill.fruitSummary}
                  </span>
                  <span className="font-mono text-slate-300 shrink-0">
                    SL: {formatNumber(bill.totalQuantity)}
                  </span>
                </div>

                <div className="text-slate-400 space-y-1">
                  <p className="flex items-center gap-1 flex-wrap">
                    <span>Loại:</span>
                    <span className="text-slate-200">
                      {bill.transactionType === 'export'
                        ? 'Xuất bán'
                        : bill.transactionType === 'import'
                          ? 'Nhập kho'
                          : bill.transactionType === 'transfer'
                            ? 'Chuyển kho'
                            : 'Điều chỉnh'}
                    </span>
                    <span>· NV:</span>
                    <UserNameDisplay
                      name={bill.performedByName}
                      role={bill.performedByRole}
                      className="text-slate-200"
                      badgeClassName="w-3.5 h-3.5"
                    />
                  </p>
                  <p>
                    Kho: <span className="text-slate-200">{bill.warehouseLabel}</span>
                  </p>
                </div>

                <div className="pt-2 border-t border-white/[0.06] grid grid-cols-2 gap-2 font-mono tabular-nums">
                  <div>
                    <span className="text-slate-500 block text-[11px]">Giá nhập / Vốn</span>
                    <span className="text-slate-200">{formatVnd(bill.totalCost)}</span>
                  </div>
                  <div className="text-right">
                    <span className="text-slate-500 block text-[11px]">Tổng tiền / Lãi</span>
                    <span className="text-white font-semibold">{formatVnd(bill.totalAmount)}</span>
                    {bill.transactionType === 'export' && (
                      <span className="block text-emerald-400">
                        +{formatVnd(bill.totalProfit)}
                      </span>
                    )}
                  </div>
                </div>

                {bill.note && (
                  <p className="text-slate-400 italic pt-1 border-t border-white/[0.04]">
                    {bill.note}
                  </p>
                )}

                <div className="mt-auto pt-3 flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => setZoomedBill(bill)}
                    className="text-xs font-medium text-[#3B82F6] hover:text-blue-400"
                  >
                    Phóng to ảnh
                  </button>
                  <a
                    href={bill.imageUrl}
                    download={bill.originalFilename || `${bill.transactionCode}.png`}
                    onClick={(e) => void handleDownloadBill(e, bill)}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[#8B5CF6] hover:text-purple-300"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Tải về máy</span>
                  </a>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Lightbox Zoom Modal */}
      {zoomedBill && (
        <div
          onClick={() => setZoomedBill(null)}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-3xl rounded-2xl bg-[#151B2B] border border-white/10 overflow-hidden shadow-2xl"
          >
            <div className="px-5 py-3.5 border-b border-white/[0.08] flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-white font-mono">
                  {zoomedBill.transactionCode} — {zoomedBill.fruitSummary}
                </h3>
                <p className="text-xs text-slate-400 flex items-center gap-1 flex-wrap">
                  <UserNameDisplay
                    name={zoomedBill.performedByName}
                    role={zoomedBill.performedByRole}
                    badgeClassName="w-3.5 h-3.5"
                  />
                  <span>·</span>
                  <span>{zoomedBill.warehouseLabel}</span>
                </p>
              </div>
              <div className="flex items-center gap-3">
                <a
                  href={zoomedBill.imageUrl}
                  download={zoomedBill.originalFilename || `${zoomedBill.transactionCode}.png`}
                  onClick={(e) => void handleDownloadBill(e, zoomedBill)}
                  className="px-3 py-1.5 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Tải ảnh</span>
                </a>
                <button
                  type="button"
                  onClick={() => setZoomedBill(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            <div className="bg-[#0B0F19] p-4 flex items-center justify-center max-h-[75vh] overflow-auto">
              <img
                src={zoomedBill.imageUrl}
                alt={zoomedBill.transactionCode}
                referrerPolicy="no-referrer"
                className="max-w-full max-h-[68vh] object-contain rounded-lg"
              />
            </div>
          </div>
        </div>
      )}

      {/* Attach Bill Modal */}
      {showAttach && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl bg-[#151B2B] border border-white/10 p-6 shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-white/[0.06]">
              <h3 className="text-base font-bold text-white">Upload Bill cho giao dịch</h3>
              <button
                type="button"
                onClick={() => setShowAttach(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleAttachBill} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Chọn giao dịch
                </label>
                <select
                  required
                  value={attachTxId}
                  onChange={(e) => setAttachTxId(Number(e.target.value))}
                  className="w-full px-3 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white focus:outline-none focus:border-[#8B5CF6]"
                >
                  {transactions.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.code} · {t.items[0]?.fruitName || t.type} ({t.vnDate})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Ảnh bill
                </label>
                <ImageDropzone
                  category="bills"
                  value={attachImageUrl}
                  onChange={(url, fname) => {
                    setAttachImageUrl(url);
                    setAttachFilename(fname);
                  }}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Ghi chú</label>
                <input
                  type="text"
                  value={attachNote}
                  onChange={(e) => setAttachNote(e.target.value)}
                  placeholder="Ghi chú bill..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white focus:outline-none focus:border-[#8B5CF6]"
                />
              </div>
              {attachError && <p className="text-xs text-red-400">{attachError}</p>}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAttach(false)}
                  className="px-4 py-2 rounded-lg text-sm text-slate-300 bg-white/5 hover:bg-white/10"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={attaching}
                  className="px-4 py-2 rounded-lg text-sm font-semibold text-white bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-50"
                >
                  {attaching ? 'Đang lưu...' : 'Lưu Bill'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
