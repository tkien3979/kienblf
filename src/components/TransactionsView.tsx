import { useEffect, useState } from 'react';
import { ArrowLeftRight, ArrowDownToLine, ArrowUpFromLine, Sliders } from 'lucide-react';
import {
  apiRequest,
  formatNumber,
  formatVnDateTime,
  formatVnd,
  getTodayVnInput,
} from '../lib/api';
import type {
  AuthUser,
  FruitProduct,
  ProductType,
  TransactionRecord,
  TransactionType,
  Warehouse,
} from '../types/app';
import { ImageDropzone } from './ui/ImageDropzone';
import { ConfirmModal } from './ui/ConfirmModal';

interface TransactionsViewProps {
  user: AuthUser;
  refreshTrigger: number;
  onRefresh: () => void;
}

export function TransactionsView({
  user,
  refreshTrigger,
  onRefresh,
}: TransactionsViewProps) {
  const [activeTab, setActiveTab] = useState<TransactionType>('import');
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [fruits, setFruits] = useState<FruitProduct[]>([]);
  const [staff, setStaff] = useState<AuthUser[]>([]);
  const [history, setHistory] = useState<TransactionRecord[]>([]);

  // Form fields
  const [productTypeFilter, setProductTypeFilter] = useState<ProductType>('normal');
  const [fruitId, setFruitId] = useState<number | ''>('');
  const [sourceWarehouseId, setSourceWarehouseId] = useState<number | ''>('');
  const [targetWarehouseId, setTargetWarehouseId] = useState<number | ''>('');
  const [performedByUserId, setPerformedByUserId] = useState<number>(user.id);
  const [quantity, setQuantity] = useState('1');
  const [unitPrice, setUnitPrice] = useState('0');
  const [txDate, setTxDate] = useState(getTodayVnInput());
  const [note, setNote] = useState('');
  const [billImageUrl, setBillImageUrl] = useState<string | null>(null);
  const [billFilename, setBillFilename] = useState<string | undefined>(undefined);
  const [adjustDirection, setAdjustDirection] = useState<'add' | 'sub'>('add');

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([
      apiRequest<{ warehouses: Warehouse[] }>('/api/warehouses'),
      apiRequest<{ fruits: FruitProduct[] }>('/api/fruits'),
      apiRequest<{ users: AuthUser[] }>('/api/users'),
      apiRequest<{ transactions: TransactionRecord[] }>('/api/transactions'),
    ]).then(([wRes, fRes, uRes, tRes]) => {
      if (!active) return;
      const activeWhs = wRes.warehouses.filter((w) => w.status === 'active');
      setWarehouses(activeWhs);
      setFruits(fRes.fruits);
      setStaff(uRes.users);
      setHistory(tRes.transactions);

      if (activeWhs.length > 0) {
        setSourceWarehouseId((prev) => prev || activeWhs[0].id);
        setTargetWarehouseId((prev) => prev || (activeWhs[1]?.id ?? activeWhs[0].id));
      }
    });
    return () => {
      active = false;
    };
  }, [refreshTrigger]);

  const selectableFruits = fruits.filter((f) => f.productType === productTypeFilter);

  useEffect(() => {
    if (selectableFruits.length === 0) {
      setFruitId('');
      return;
    }
    const current = selectableFruits.find((f) => f.id === Number(fruitId));
    const chosen = current || selectableFruits[0];
    setFruitId(chosen.id);
    if (activeTab === 'import' || activeTab === 'adjustment') {
      setUnitPrice(String(chosen.defaultCostPrice ?? 0));
    } else if (activeTab === 'export') {
      setUnitPrice(String(chosen.salePrice));
    }
  }, [productTypeFilter, activeTab, fruits]);

  function handleSelectFruit(idStr: string) {
    const idNum = Number(idStr);
    setFruitId(idNum || '');
    const chosen = fruits.find((f) => f.id === idNum);
    if (chosen) {
      if (activeTab === 'import' || activeTab === 'adjustment') {
        setUnitPrice(String(chosen.defaultCostPrice ?? 0));
      } else if (activeTab === 'export') {
        setUnitPrice(String(chosen.salePrice));
      }
    }
  }

  function handlePreSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    if (!fruitId) {
      setError('Vui lòng chọn sản phẩm.');
      return;
    }
    setConfirmOpen(true);
  }

  async function handleConfirmSubmit() {
    setSubmitting(true);
    setError(null);
    const idempotencyKey = crypto.randomUUID();
    const isoDate = `${txDate}T12:00:00+07:00`;

    try {
      if (activeTab === 'import') {
        const res = await apiRequest<{ code: string }>('/api/transactions/import', {
          method: 'POST',
          body: JSON.stringify({
            targetWarehouseId: Number(targetWarehouseId),
            fruitId: Number(fruitId),
            quantity: Number(quantity),
            unitCost: Number(unitPrice),
            performedByUserId,
            transactionDate: isoDate,
            note,
            billImageUrl,
            billFilename,
            idempotencyKey,
          }),
        });
        setSuccessMsg(`Nhập kho thành công (${res.code}). Số lượng kho và Kho Tổng đã cập nhật.`);
      } else if (activeTab === 'export') {
        const res = await apiRequest<{
          code: string;
          totalRevenue: number;
          totalCost: number;
          totalProfit: number;
        }>('/api/transactions/export', {
          method: 'POST',
          body: JSON.stringify({
            sourceWarehouseId: Number(sourceWarehouseId),
            fruitId: Number(fruitId),
            quantity: Number(quantity),
            unitSalePrice: Number(unitPrice),
            performedByUserId,
            transactionDate: isoDate,
            note,
            billImageUrl,
            billFilename,
            idempotencyKey,
          }),
        });
        setSuccessMsg(
          `Xuất bán thành công (${res.code}) · Doanh thu: ${formatVnd(res.totalRevenue)} · Giá vốn FIFO: ${formatVnd(res.totalCost)} · Lãi: ${formatVnd(res.totalProfit)}.`
        );
      } else if (activeTab === 'transfer') {
        const res = await apiRequest<{ code: string }>('/api/transactions/transfer', {
          method: 'POST',
          body: JSON.stringify({
            sourceWarehouseId: Number(sourceWarehouseId),
            targetWarehouseId: Number(targetWarehouseId),
            fruitId: Number(fruitId),
            quantity: Number(quantity),
            performedByUserId,
            transactionDate: isoDate,
            note,
            billImageUrl,
            billFilename,
            idempotencyKey,
          }),
        });
        setSuccessMsg(`Chuyển kho thành công (${res.code}). Kho Tổng không thay đổi.`);
      } else {
        const qtyNum = Number(quantity);
        const deltaQuantity = adjustDirection === 'add' ? qtyNum : -qtyNum;
        const res = await apiRequest<{ code: string }>('/api/transactions/adjustment', {
          method: 'POST',
          body: JSON.stringify({
            warehouseId: Number(sourceWarehouseId),
            fruitId: Number(fruitId),
            deltaQuantity,
            unitCost: Number(unitPrice),
            performedByUserId,
            transactionDate: isoDate,
            note,
            billImageUrl,
            billFilename,
            idempotencyKey,
          }),
        });
        setSuccessMsg(`Điều chỉnh tồn kho thành công (${res.code}).`);
      }

      setNote('');
      setBillImageUrl(null);
      setBillFilename(undefined);
      setConfirmOpen(false);
      onRefresh();
    } catch (err: unknown) {
      setConfirmOpen(false);
      setError(err instanceof Error ? err.message : 'Giao dịch thất bại.');
    } finally {
      setSubmitting(false);
    }
  }

  const chosenFruit = fruits.find((f) => f.id === Number(fruitId));

  return (
    <div className="space-y-6">
      <div className="pb-4 border-b border-white/[0.06]">
        <h2 className="text-xl font-bold text-white">Giao dịch Nhập / Xuất / Chuyển kho</h2>
        <p className="text-sm text-slate-400 mt-0.5">
          Chỉ ADMIN thực hiện. Mọi giao dịch được bảo vệ an toàn, tính giá vốn FIFO tự động và lưu lịch sử vĩnh viễn.
        </p>
      </div>

      {/* Mode Tabs */}
      <div className="flex flex-wrap gap-2">
        {[
          { id: 'import', label: 'Nhập kho', icon: ArrowDownToLine, color: 'bg-emerald-600' },
          { id: 'export', label: 'Xuất kho / Bán hàng', icon: ArrowUpFromLine, color: 'bg-[#8B5CF6]' },
          { id: 'transfer', label: 'Chuyển kho', icon: ArrowLeftRight, color: 'bg-[#3B82F6]' },
          { id: 'adjustment', label: 'Điều chỉnh sai số', icon: Sliders, color: 'bg-amber-600' },
        ].map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setActiveTab(t.id as TransactionType);
                setError(null);
                setSuccessMsg(null);
              }}
              className={`px-4 py-2 rounded-xl text-sm font-medium flex items-center gap-2 border transition-colors whitespace-nowrap ${
                active
                  ? `${t.color} text-white border-transparent`
                  : 'bg-[#151B2B] border-white/[0.08] text-slate-300 hover:text-white'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* Transaction Form */}
      <form
        onSubmit={handlePreSubmit}
        className="rounded-xl bg-[#151B2B] border border-white/[0.08] p-6 space-y-5"
      >
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {/* Warehouse selectors */}
          {activeTab === 'import' && (
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Kho nhận hàng
              </label>
              <select
                required
                value={targetWarehouseId}
                onChange={(e) => setTargetWarehouseId(Number(e.target.value))}
                className="w-full px-3 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white focus:outline-none focus:border-[#8B5CF6]"
              >
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} ({w.ownerDisplayName})
                  </option>
                ))}
              </select>
            </div>
          )}

          {(activeTab === 'export' || activeTab === 'transfer' || activeTab === 'adjustment') && (
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                {activeTab === 'adjustment' ? 'Kho điều chỉnh' : 'Kho xuất hàng'}
              </label>
              <select
                required
                value={sourceWarehouseId}
                onChange={(e) => setSourceWarehouseId(Number(e.target.value))}
                className="w-full px-3 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white focus:outline-none focus:border-[#8B5CF6]"
              >
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} ({w.ownerDisplayName})
                  </option>
                ))}
              </select>
            </div>
          )}

          {activeTab === 'transfer' && (
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Kho nhận chuyển đến
              </label>
              <select
                required
                value={targetWarehouseId}
                onChange={(e) => setTargetWarehouseId(Number(e.target.value))}
                className="w-full px-3 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white focus:outline-none focus:border-[#8B5CF6]"
              >
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} ({w.ownerDisplayName})
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Product Type */}
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Loại sản phẩm
            </label>
            <select
              value={productTypeFilter}
              onChange={(e) => setProductTypeFilter(e.target.value as ProductType)}
              className="w-full px-3 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white focus:outline-none focus:border-[#8B5CF6]"
            >
              <option value="normal">Trái thường</option>
              <option value="skin">Skin trái</option>
            </select>
          </div>

          {/* Product */}
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Sản phẩm</label>
            <select
              required
              value={fruitId}
              onChange={(e) => handleSelectFruit(e.target.value)}
              className="w-full px-3 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white focus:outline-none focus:border-[#8B5CF6]"
            >
              {selectableFruits.length === 0 ? (
                <option value="">Chưa có sản phẩm thuộc loại này</option>
              ) : (
                selectableFruits.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.skinName ? `${f.name} (${f.skinName})` : f.name} · {f.sku}
                  </option>
                ))
              )}
            </select>
          </div>

          {activeTab === 'adjustment' && (
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Hướng điều chỉnh
              </label>
              <select
                value={adjustDirection}
                onChange={(e) => setAdjustDirection(e.target.value as 'add' | 'sub')}
                className="w-full px-3 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white focus:outline-none focus:border-[#8B5CF6]"
              >
                <option value="add">Cộng tăng tồn kho (+)</option>
                <option value="sub">Trừ giảm tồn kho (-)</option>
              </select>
            </div>
          )}

          {/* Quantity */}
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Số lượng</label>
            <input
              type="number"
              min={1}
              step={1}
              required
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white font-mono focus:outline-none focus:border-[#8B5CF6]"
            />
          </div>

          {/* Unit price (for import / export / positive adjustment) */}
          {(activeTab === 'import' || activeTab === 'export' || activeTab === 'adjustment') && (
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                {activeTab === 'export' ? 'Giá bán mỗi trái (VNĐ)' : 'Giá nhập mỗi trái (VNĐ)'}
              </label>
              <input
                type="number"
                min={0}
                required
                value={unitPrice}
                onChange={(e) => setUnitPrice(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white font-mono focus:outline-none focus:border-[#8B5CF6]"
              />
            </div>
          )}

          {/* Performer */}
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Người thực hiện
            </label>
            <select
              value={performedByUserId}
              onChange={(e) => setPerformedByUserId(Number(e.target.value))}
              className="w-full px-3 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white focus:outline-none focus:border-[#8B5CF6]"
            >
              {staff.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.displayName} (@{u.username})
                </option>
              ))}
            </select>
          </div>

          {/* Date */}
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Ngày giao dịch (GMT+7)
            </label>
            <input
              type="date"
              required
              value={txDate}
              onChange={(e) => setTxDate(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white font-mono focus:outline-none focus:border-[#8B5CF6]"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Ghi chú {activeTab === 'adjustment' ? '(Bắt buộc ghi rõ lý do)' : ''}
            </label>
            <textarea
              rows={3}
              required={activeTab === 'adjustment'}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Ghi chú giao dịch, tên khách hoặc mã đơn..."
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white focus:outline-none focus:border-[#8B5CF6]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Ảnh Bill giao dịch (Lưu vĩnh viễn)
            </label>
            <ImageDropzone
              category="bills"
              value={billImageUrl}
              onChange={(url, fname) => {
                setBillImageUrl(url);
                setBillFilename(fname);
              }}
              label="Tải lên ảnh bill (tùy chọn)"
            />
          </div>
        </div>

        {error && (
          <div className="rounded-xl bg-red-500/10 border border-red-500/30 px-4 py-2.5 text-sm text-red-400">
            {error}
          </div>
        )}
        {successMsg && (
          <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 px-4 py-2.5 text-sm text-emerald-400">
            {successMsg}
          </div>
        )}

        <div className="flex items-center justify-between pt-2 border-t border-white/[0.06]">
          <div className="text-xs text-slate-400 font-mono tabular-nums">
            {activeTab === 'export' && (
              <span>
                Dự kiến doanh thu: <strong className="text-white">{formatVnd(Number(quantity || 0) * Number(unitPrice || 0))}</strong>
              </span>
            )}
            {activeTab === 'import' && (
              <span>
                Tổng tiền nhập lô: <strong className="text-white">{formatVnd(Number(quantity || 0) * Number(unitPrice || 0))}</strong>
              </span>
            )}
          </div>
          <button
            type="submit"
            disabled={!fruitId || submitting}
            className="px-5 py-2.5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-sm font-semibold transition-colors disabled:opacity-50"
          >
            Xác nhận giao dịch
          </button>
        </div>
      </form>

      {/* Immutable Transaction History */}
      <div className="rounded-xl bg-[#151B2B] border border-white/[0.08] overflow-hidden">
        <div className="px-5 py-4 border-b border-white/[0.06]">
          <h3 className="text-base font-semibold text-white">Lịch sử giao dịch đã xác nhận</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-white/[0.06] text-xs font-medium text-slate-400">
                <th className="py-3 px-4">Mã GD</th>
                <th className="py-3 px-4">Thời gian</th>
                <th className="py-3 px-4">Loại</th>
                <th className="py-3 px-4">Sản phẩm</th>
                <th className="py-3 px-4">Kho liên quan</th>
                <th className="py-3 px-4 text-right">SL</th>
                <th className="py-3 px-4 text-right">Doanh thu</th>
                <th className="py-3 px-4 text-right">Giá vốn FIFO</th>
                <th className="py-3 px-4 text-right">Lợi nhuận</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06] text-sm">
              {history.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-slate-400">
                    Chưa có lịch sử giao dịch nào.
                  </td>
                </tr>
              ) : (
                history.map((tx) => {
                  const item = tx.items[0];
                  return (
                    <tr key={tx.id} className="hover:bg-white/[0.02]">
                      <td className="py-3 px-4 font-mono text-xs text-white font-semibold">
                        {tx.code}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-400 whitespace-nowrap">
                        {formatVnDateTime(tx.transactionDate)}
                      </td>
                      <td className="py-3 px-4 text-xs">
                        <span
                          className={
                            tx.type === 'export'
                              ? 'text-[#A78BFA]'
                              : tx.type === 'import'
                                ? 'text-emerald-400'
                                : tx.type === 'transfer'
                                  ? 'text-[#60A5FA]'
                                  : 'text-amber-400'
                          }
                        >
                          {tx.type === 'import'
                            ? 'Nhập kho'
                            : tx.type === 'export'
                              ? 'Bán hàng'
                              : tx.type === 'transfer'
                                ? 'Chuyển kho'
                                : 'Điều chỉnh'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-slate-200">
                        {item
                          ? item.skinName
                            ? `${item.fruitName} (${item.skinName})`
                            : item.fruitName
                          : '—'}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-300">
                        {tx.type === 'import'
                          ? tx.targetWarehouseName
                          : tx.type === 'export'
                            ? tx.sourceWarehouseName
                            : tx.type === 'transfer'
                              ? `${tx.sourceWarehouseName} → ${tx.targetWarehouseName}`
                              : tx.sourceWarehouseName || tx.targetWarehouseName}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-white">
                        {formatNumber(tx.totalQuantity)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-white">
                        {tx.type === 'export' ? formatVnd(tx.totalRevenue) : '—'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-300">
                        {tx.type === 'export' || tx.type === 'import'
                          ? formatVnd(tx.totalCost)
                          : '—'}
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-mono tabular-nums font-semibold ${
                          (tx.totalProfit ?? 0) >= 0 ? 'text-emerald-400' : 'text-red-400'
                        }`}
                      >
                        {tx.type === 'export' ? formatVnd(tx.totalProfit) : '—'}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      <ConfirmModal
        open={confirmOpen}
        title="Xác nhận thực hiện giao dịch"
        description={`Bạn chắc chắn muốn ${
          activeTab === 'import'
            ? 'nhập'
            : activeTab === 'export'
              ? 'xuất bán'
              : activeTab === 'transfer'
                ? 'chuyển kho'
                : 'điều chỉnh'
        } ${quantity} ${chosenFruit ? chosenFruit.name : 'sản phẩm'}? Lịch sử giao dịch sau khi xác nhận không thể xóa.`}
        confirmLabel="Xác nhận lưu"
        loading={submitting}
        onConfirm={() => void handleConfirmSubmit()}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}
