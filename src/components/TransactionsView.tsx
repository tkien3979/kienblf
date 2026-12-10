import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  Ban,
  ChevronDown,
  Edit2,
  Plus,
  Search,
  Sliders,
  X,
} from 'lucide-react';
import {
  apiRequest,
  formatNumber,
  formatVnDateTime,
  formatVnd,
  getTodayVnInput,
} from '../lib/api';
import type {
  AuthUser,
  FruitCategory,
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

interface AllocationItem {
  fruitId: number;
  warehouseId: number;
  quantity: number;
}

function getEffectiveCategory(item: FruitProduct): FruitCategory {
  if (
    item.fruitCategory === 'skin' ||
    item.fruitCategory === 'new_update' ||
    item.fruitCategory === 'normal'
  ) {
    return item.fruitCategory;
  }
  return item.productType === 'skin' ? 'skin' : 'normal';
}

function getFruitLabel(f: FruitProduct): string {
  return f.productType === 'skin' && f.skinName ? `${f.name} (${f.skinName})` : f.name;
}

function formatDateInput(iso: string): string {
  // Convert ISO / GMT+7 date string to YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}/.test(iso)) {
    return iso.slice(0, 10);
  }
  return getTodayVnInput();
}

export function TransactionsView({
  user,
  refreshTrigger,
  onRefresh,
}: TransactionsViewProps) {
  const [activeTab, setActiveTab] = useState<TransactionType>('import');
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [fruits, setFruits] = useState<FruitProduct[]>([]);
  const [allocations, setAllocations] = useState<AllocationItem[]>([]);
  const [staff, setStaff] = useState<AuthUser[]>([]);
  const [history, setHistory] = useState<TransactionRecord[]>([]);

  // Form fields — searchable & free-text product combobox
  const [fruitCategory, setFruitCategory] = useState<FruitCategory>('normal');
  const [fruitId, setFruitId] = useState<number | ''>('');
  const [productQuery, setProductQuery] = useState('');
  const [skinName, setSkinName] = useState('');
  const [comboboxOpen, setComboboxOpen] = useState(false);
  const comboboxRef = useRef<HTMLDivElement | null>(null);

  const [sourceWarehouseId, setSourceWarehouseId] = useState<number | ''>('');
  const [targetWarehouseId, setTargetWarehouseId] = useState<number | ''>('');
  const [performedByUserId, setPerformedByUserId] = useState<number>(user.id);
  const [quantity, setQuantity] = useState('1');
  const [unitPrice, setUnitPrice] = useState('0');
  const [extraPrice, setExtraPrice] = useState('0'); // salePrice on new import OR unitCost on new export
  const [txDate, setTxDate] = useState(getTodayVnInput());
  const [note, setNote] = useState('');
  const [billImageUrl, setBillImageUrl] = useState<string | null>(null);
  const [billFilename, setBillFilename] = useState<string | undefined>(undefined);
  const [adjustDirection, setAdjustDirection] = useState<'add' | 'sub'>('add');

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Edit transaction modal
  const [editingTx, setEditingTx] = useState<TransactionRecord | null>(null);
  const [editFruitId, setEditFruitId] = useState<number | ''>('');
  const [editFruitName, setEditFruitName] = useState('');
  const [editQuantity, setEditQuantity] = useState('1');
  const [editUnitCost, setEditUnitCost] = useState('0');
  const [editUnitSalePrice, setEditUnitSalePrice] = useState('0');
  const [editSourceWarehouseId, setEditSourceWarehouseId] = useState<number | ''>('');
  const [editTargetWarehouseId, setEditTargetWarehouseId] = useState<number | ''>('');
  const [editPerformerId, setEditPerformerId] = useState<number>(user.id);
  const [editDate, setEditDate] = useState(getTodayVnInput());
  const [editNote, setEditNote] = useState('');
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  // Cancel transaction modal
  const [cancellingTx, setCancellingTx] = useState<TransactionRecord | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);

  useEffect(() => {
    function handleOutsideClick(e: MouseEvent) {
      if (comboboxRef.current && !comboboxRef.current.contains(e.target as Node)) {
        setComboboxOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([
      apiRequest<{ warehouses: Warehouse[] }>('/api/warehouses'),
      apiRequest<{ fruits: FruitProduct[] }>('/api/fruits'),
      apiRequest<{ allocations: AllocationItem[] }>('/api/overview/master'),
      apiRequest<{ users: AuthUser[] }>('/api/users'),
      apiRequest<{ transactions: TransactionRecord[] }>('/api/transactions'),
    ]).then(([wRes, fRes, oRes, uRes, tRes]) => {
      if (!active) return;
      const activeWhs = wRes.warehouses.filter((w) => w.status === 'active');
      setWarehouses(activeWhs);
      setFruits(fRes.fruits);
      setAllocations(oRes.allocations);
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

  // Update default unitPrice when switching tab for already selected product
  useEffect(() => {
    if (!fruitId) return;
    const chosen = fruits.find((f) => f.id === Number(fruitId));
    if (!chosen) return;
    if (activeTab === 'import' || activeTab === 'adjustment') {
      setUnitPrice(String(chosen.defaultCostPrice ?? 0));
    } else if (activeTab === 'export') {
      setUnitPrice(String(chosen.salePrice));
    }
  }, [activeTab, fruitId, fruits]);

  const comboboxMatches = useMemo(() => {
    const q = productQuery.trim().toLowerCase();
    const list = fruits.filter((f) => {
      if (!q) return getEffectiveCategory(f) === fruitCategory || fruits.length <= 20;
      return (
        f.name.toLowerCase().includes(q) ||
        (f.skinName || '').toLowerCase().includes(q) ||
        f.sku.toLowerCase().includes(q)
      );
    });
    return list.slice(0, 30);
  }, [fruits, productQuery, fruitCategory]);

  const exactMatch = useMemo(() => {
    const q = productQuery.trim().toLowerCase();
    if (!q) return null;
    return (
      fruits.find((f) => {
        const label = getFruitLabel(f).toLowerCase();
        return f.name.toLowerCase() === q || label === q;
      }) || null
    );
  }, [fruits, productQuery]);

  const chosenFruit = useMemo(() => {
    if (fruitId) {
      return fruits.find((f) => f.id === Number(fruitId)) || null;
    }
    return null;
  }, [fruits, fruitId]);

  const warehouseStockForChosen = useMemo(() => {
    if (!chosenFruit) return null;
    const whId =
      activeTab === 'import'
        ? Number(targetWarehouseId)
        : Number(sourceWarehouseId);
    if (!whId) return null;
    const found = allocations.find(
      (a) => a.fruitId === chosenFruit.id && a.warehouseId === whId
    );
    return found ? found.quantity : 0;
  }, [chosenFruit, allocations, activeTab, sourceWarehouseId, targetWarehouseId]);

  function handlePickExistingFruit(item: FruitProduct) {
    setFruitId(item.id);
    setProductQuery(getFruitLabel(item));
    setFruitCategory(getEffectiveCategory(item));
    setSkinName(item.skinName || '');
    if (activeTab === 'import' || activeTab === 'adjustment') {
      setUnitPrice(String(item.defaultCostPrice ?? 0));
    } else if (activeTab === 'export') {
      setUnitPrice(String(item.salePrice));
    }
    setComboboxOpen(false);
    setError(null);
  }

  function handleProductInputChange(val: string) {
    setProductQuery(val);
    setComboboxOpen(true);
    setError(null);

    // Clear selected fruitId if user edits the text so free-text entry works naturally
    const trimmed = val.trim().toLowerCase();
    if (!trimmed) {
      setFruitId('');
      return;
    }
    const matched = fruits.find(
      (f) =>
        f.name.toLowerCase() === trimmed || getFruitLabel(f).toLowerCase() === trimmed
    );
    if (matched) {
      setFruitId(matched.id);
      setFruitCategory(getEffectiveCategory(matched));
      setSkinName(matched.skinName || '');
      if (activeTab === 'import' || activeTab === 'adjustment') {
        setUnitPrice(String(matched.defaultCostPrice ?? 0));
      } else if (activeTab === 'export') {
        setUnitPrice(String(matched.salePrice));
      }
    } else {
      setFruitId('');
    }
  }

  function handleUseTypedNewFruit() {
    setFruitId('');
    setComboboxOpen(false);
    setError(null);
  }

  const typedNameClean = productQuery.trim();
  const isNewProduct = !fruitId && Boolean(typedNameClean);

  function handlePreSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    if (!fruitId && !typedNameClean) {
      setError('Vui lòng chọn hoặc nhập tên sản phẩm.');
      return;
    }
    if (activeTab === 'transfer' && !fruitId) {
      setError('Chuyển kho chỉ áp dụng cho trái đã tồn tại trong kho nguồn.');
      return;
    }
    if (isNewProduct && fruitCategory === 'skin' && !skinName.trim()) {
      setError('Vui lòng nhập Tên Skin khi tạo trái có skin mới.');
      return;
    }
    setConfirmOpen(true);
  }

  async function handleConfirmSubmit() {
    setSubmitting(true);
    setError(null);
    const idempotencyKey = crypto.randomUUID();
    const isoDate = `${txDate}T12:00:00+07:00`;
    const productType: ProductType = fruitCategory === 'skin' ? 'skin' : 'normal';

    try {
      const productPayload = fruitId
        ? { fruitId: Number(fruitId) }
        : {
            fruitName: typedNameClean,
            fruitCategory,
            productType,
            skinName: fruitCategory === 'skin' ? skinName.trim() : null,
          };

      if (activeTab === 'import') {
        const res = await apiRequest<{ code: string; fruitCreated?: boolean }>(
          '/api/transactions/import',
          {
            method: 'POST',
            body: JSON.stringify({
              targetWarehouseId: Number(targetWarehouseId),
              ...productPayload,
              salePrice: isNewProduct ? Number(extraPrice || unitPrice || 0) : undefined,
              quantity: Number(quantity),
              unitCost: Number(unitPrice),
              performedByUserId,
              transactionDate: isoDate,
              note,
              billImageUrl,
              billFilename,
              idempotencyKey,
            }),
          }
        );
        setSuccessMsg(
          `Nhập kho thành công (${res.code}). ${
            res.fruitCreated ? 'Đã tự động thêm trái mới vào List Trái. ' : ''
          }Số lượng kho và Kho Tổng đã cập nhật.`
        );
      } else if (activeTab === 'export') {
        const res = await apiRequest<{
          code: string;
          totalRevenue: number;
          totalCost: number;
          totalProfit: number;
          fruitCreated?: boolean;
        }>('/api/transactions/export', {
          method: 'POST',
          body: JSON.stringify({
            sourceWarehouseId: Number(sourceWarehouseId),
            ...productPayload,
            quantity: Number(quantity),
            unitSalePrice: Number(unitPrice),
            unitCost: isNewProduct ? Number(extraPrice || 0) : undefined,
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
            ...productPayload,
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
      setExtraPrice('0');
      setConfirmOpen(false);
      onRefresh();
    } catch (err: unknown) {
      setConfirmOpen(false);
      setError(err instanceof Error ? err.message : 'Giao dịch thất bại.');
    } finally {
      setSubmitting(false);
    }
  }

  function openEditTx(tx: TransactionRecord) {
    const item = tx.items[0];
    setEditingTx(tx);
    setEditFruitId(item ? item.fruitId : '');
    setEditFruitName(item ? item.fruitName : '');
    setEditQuantity(String(item ? Math.abs(item.quantity) : tx.totalQuantity));
    setEditUnitCost(String(item?.unitCost ?? 0));
    setEditUnitSalePrice(String(item?.unitSalePrice ?? 0));
    setEditSourceWarehouseId(tx.sourceWarehouseId ?? '');
    setEditTargetWarehouseId(tx.targetWarehouseId ?? '');
    setEditPerformerId(tx.performedByUserId);
    setEditDate(tx.vnDate || formatDateInput(tx.transactionDate));
    setEditNote(tx.note || '');
    setEditError(null);
  }

  async function handleSaveEditTx(e: React.FormEvent) {
    e.preventDefault();
    if (!editingTx) return;
    setEditError(null);
    setEditSaving(true);
    try {
      const origQty = editingTx.items[0]?.quantity ?? editingTx.totalQuantity;
      const sign = editingTx.type === 'adjustment' && origQty < 0 ? -1 : 1;
      const qtyNum = Number(editQuantity) * sign;

      await apiRequest(`/api/transactions/${editingTx.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          fruitId: editFruitId ? Number(editFruitId) : undefined,
          fruitName: !editFruitId && editFruitName.trim() ? editFruitName.trim() : undefined,
          quantity: qtyNum,
          unitCost: Number(editUnitCost),
          unitSalePrice: Number(editUnitSalePrice),
          sourceWarehouseId: editSourceWarehouseId ? Number(editSourceWarehouseId) : undefined,
          targetWarehouseId: editTargetWarehouseId ? Number(editTargetWarehouseId) : undefined,
          performedByUserId: editPerformerId,
          transactionDate: `${editDate}T12:00:00+07:00`,
          note: editNote,
        }),
      });
      setEditingTx(null);
      setSuccessMsg(`Đã cập nhật giao dịch ${editingTx.code} và tính lại tồn kho / FIFO.`);
      onRefresh();
    } catch (err: unknown) {
      setEditError(err instanceof Error ? err.message : 'Không thể sửa giao dịch.');
    } finally {
      setEditSaving(false);
    }
  }

  async function handleConfirmCancelTx() {
    if (!cancellingTx) return;
    setCancelling(true);
    setCancelError(null);
    try {
      await apiRequest(`/api/transactions/${cancellingTx.id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: cancelReason.trim() }),
      });
      setSuccessMsg(
        `Đã hủy giao dịch ${cancellingTx.code}. Lịch sử giao dịch được giữ nguyên và tồn kho / doanh thu đã tự động hoàn tác.`
      );
      setCancellingTx(null);
      setCancelReason('');
      onRefresh();
    } catch (err: unknown) {
      setCancelError(err instanceof Error ? err.message : 'Không thể hủy giao dịch.');
    } finally {
      setCancelling(false);
    }
  }

  const productDisplaySummary = chosenFruit
    ? getFruitLabel(chosenFruit)
    : typedNameClean || 'sản phẩm';

  return (
    <div className="space-y-6">
      <div className="pb-4 border-b border-white/[0.06]">
        <h2 className="text-xl font-bold text-white">Giao dịch Nhập / Xuất / Chuyển kho</h2>
        <p className="text-sm text-slate-400 mt-0.5">
          Gõ tìm trái có sẵn hoặc nhập trực tiếp tên trái mới bằng bàn phím. Mọi giao dịch tự động đồng bộ tồn kho, tính giá vốn FIFO và lưu lịch sử vĩnh viễn.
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

          {/* Category */}
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Phân loại sản phẩm
            </label>
            <select
              value={fruitCategory}
              onChange={(e) => setFruitCategory(e.target.value as FruitCategory)}
              className="w-full px-3 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white focus:outline-none focus:border-[#8B5CF6]"
            >
              <option value="normal">Trái thường</option>
              <option value="skin">Trái có skin</option>
              <option value="new_update">Trái mới cập nhật</option>
            </select>
          </div>

          {/* Searchable + Free-text Product Combobox */}
          <div ref={comboboxRef} className="relative">
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Sản phẩm (Chọn hoặc gõ tên trái mới)
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                required
                value={productQuery}
                onFocus={() => setComboboxOpen(true)}
                onChange={(e) => handleProductInputChange(e.target.value)}
                placeholder="Gõ tìm hoặc nhập tên trái mới..."
                className="w-full pl-9 pr-9 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#8B5CF6]"
              />
              <button
                type="button"
                onClick={() => setComboboxOpen((o) => !o)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-white"
                tabIndex={-1}
                aria-label="Mở danh sách sản phẩm"
              >
                <ChevronDown className="w-4 h-4" />
              </button>
            </div>

            {/* Inline status indicator under combobox */}
            <div className="mt-1 flex items-center justify-between text-[11px]">
              {chosenFruit ? (
                <span className="text-emerald-400">
                  Đã chọn: {chosenFruit.sku} · Tồn kho này:{' '}
                  <strong className="font-mono tabular-nums">
                    {formatNumber(warehouseStockForChosen ?? 0)}
                  </strong>{' '}
                  (Tổng: {formatNumber(chosenFruit.totalQuantity)})
                </span>
              ) : isNewProduct ? (
                <span className="text-[#A78BFA]">
                  Trái mới &ldquo;{typedNameClean}&rdquo; — sẽ tự động lưu khi giao dịch
                </span>
              ) : (
                <span className="text-slate-500">
                  Có thể chọn trong danh sách hoặc gõ tên mới
                </span>
              )}
            </div>

            {comboboxOpen && (
              <div className="absolute left-0 right-0 top-[70px] z-40 rounded-xl bg-[#111624] border border-white/15 shadow-2xl max-h-64 overflow-y-auto divide-y divide-white/[0.06]">
                {typedNameClean && !exactMatch && activeTab !== 'transfer' && (
                  <button
                    type="button"
                    onClick={handleUseTypedNewFruit}
                    className="w-full px-3.5 py-2.5 text-left text-xs hover:bg-[#8B5CF6]/20 flex items-center justify-between gap-2 text-[#A78BFA] font-medium"
                  >
                    <span className="flex items-center gap-2 truncate">
                      <Plus className="w-3.5 h-3.5 shrink-0" />
                      <span>Dùng / tạo trái mới: &ldquo;{typedNameClean}&rdquo;</span>
                    </span>
                    <span className="text-[11px] text-slate-400 shrink-0">Enter / Giữ nguyên</span>
                  </button>
                )}

                {comboboxMatches.length === 0 ? (
                  <div className="px-3.5 py-3 text-xs text-slate-400">
                    {activeTab === 'transfer'
                      ? 'Không tìm thấy trái phù hợp trong danh mục.'
                      : 'Không trùng trái có sẵn — giữ nguyên tên vừa gõ để tạo trái mới.'}
                  </div>
                ) : (
                  comboboxMatches.map((f) => {
                    const whQty =
                      allocations.find(
                        (a) =>
                          a.fruitId === f.id &&
                          a.warehouseId ===
                            (activeTab === 'import'
                              ? Number(targetWarehouseId)
                              : Number(sourceWarehouseId))
                      )?.quantity ?? 0;
                    return (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => handlePickExistingFruit(f)}
                        className={`w-full px-3.5 py-2 text-left text-xs hover:bg-white/[0.06] flex items-center justify-between gap-2 ${
                          Number(fruitId) === f.id ? 'bg-[#8B5CF6]/15 text-white' : 'text-slate-200'
                        }`}
                      >
                        <span className="truncate">
                          <span className="font-medium">{getFruitLabel(f)}</span>
                          <span className="text-slate-500 ml-1.5 font-mono">{f.sku}</span>
                        </span>
                        <span className="font-mono tabular-nums text-[11px] text-slate-400 shrink-0">
                          Kho: {formatNumber(whQty)} · Bán: {formatVnd(f.salePrice)}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            )}
          </div>

          {/* Optional Skin name if typing a brand new skin fruit */}
          {isNewProduct && fruitCategory === 'skin' && (
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Tên Skin mới
              </label>
              <input
                type="text"
                required
                value={skinName}
                onChange={(e) => setSkinName(e.target.value)}
                placeholder="Ví dụ: Eclipse, Chromatic..."
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white focus:outline-none focus:border-[#8B5CF6]"
              />
            </div>
          )}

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

          {/* Unit price */}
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

          {/* Secondary price when creating brand-new fruit on the fly */}
          {isNewProduct && (activeTab === 'import' || activeTab === 'export') && (
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                {activeTab === 'import'
                  ? 'Giá bán niêm yết cho trái mới (VNĐ)'
                  : 'Giá nhập ước tính cho trái mới (VNĐ)'}
              </label>
              <input
                type="number"
                min={0}
                value={extraPrice}
                onChange={(e) => setExtraPrice(e.target.value)}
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
                Dự kiến doanh thu:{' '}
                <strong className="text-white">
                  {formatVnd(Number(quantity || 0) * Number(unitPrice || 0))}
                </strong>
              </span>
            )}
            {activeTab === 'import' && (
              <span>
                Tổng tiền nhập lô:{' '}
                <strong className="text-white">
                  {formatVnd(Number(quantity || 0) * Number(unitPrice || 0))}
                </strong>
              </span>
            )}
          </div>
          <button
            type="submit"
            disabled={(!fruitId && !typedNameClean) || submitting}
            className="px-5 py-2.5 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-sm font-semibold transition-colors disabled:opacity-50"
          >
            Xác nhận giao dịch
          </button>
        </div>
      </form>

      {/* Transaction History (Preserved permanently, supports ADMIN Edit / Cancel) */}
      <div className="rounded-xl bg-[#151B2B] border border-white/[0.08] overflow-hidden">
        <div className="px-5 py-4 border-b border-white/[0.06]">
          <h3 className="text-base font-semibold text-white">Lịch sử giao dịch</h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Giao dịch cũ luôn được lưu giữ vĩnh viễn. Khi sửa hoặc hủy giao dịch, hệ thống tự động tính lại toàn bộ tồn kho và FIFO.
          </p>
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
                <th className="py-3 px-4">Trạng thái</th>
                <th className="py-3 px-4 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06] text-sm">
              {history.length === 0 ? (
                <tr>
                  <td colSpan={11} className="py-10 text-center text-slate-400">
                    Chưa có lịch sử giao dịch nào.
                  </td>
                </tr>
              ) : (
                history.map((tx) => {
                  const item = tx.items[0];
                  const isCancelled = tx.status === 'cancelled';
                  return (
                    <tr
                      key={tx.id}
                      className={`hover:bg-white/[0.02] ${isCancelled ? 'opacity-60' : ''}`}
                    >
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
                      <td className="py-3 px-4 text-xs whitespace-nowrap">
                        <span className={isCancelled ? 'text-red-400' : 'text-emerald-400'}>
                          {isCancelled ? 'Đã hủy' : 'Hoàn tất'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right">
                        {!isCancelled ? (
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditTx(tx)}
                              className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10"
                              title="Sửa giao dịch"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setCancellingTx(tx);
                                setCancelReason('');
                                setCancelError(null);
                              }}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-red-400 hover:bg-red-500/10"
                              title="Hủy giao dịch"
                            >
                              <Ban className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-500">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Confirm Create Transaction */}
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
        } ${quantity} ${productDisplaySummary}?`}
        confirmLabel="Xác nhận lưu"
        loading={submitting}
        onConfirm={() => void handleConfirmSubmit()}
        onCancel={() => setConfirmOpen(false)}
      />

      {/* Edit Transaction Modal */}
      {editingTx && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm overflow-y-auto">
          <div className="w-full max-w-lg rounded-2xl bg-[#151B2B] border border-white/10 p-6 shadow-2xl my-8">
            <div className="flex items-center justify-between pb-3 border-b border-white/[0.06]">
              <h3 className="text-base font-bold text-white">
                Sửa giao dịch <span className="font-mono text-[#A78BFA]">{editingTx.code}</span>
              </h3>
              <button
                type="button"
                onClick={() => setEditingTx(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEditTx} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Sản phẩm có sẵn (hoặc nhập tên mới bên dưới)
                </label>
                <select
                  value={editFruitId}
                  onChange={(e) => {
                    const id = e.target.value ? Number(e.target.value) : '';
                    setEditFruitId(id);
                    const found = fruits.find((f) => f.id === id);
                    if (found) setEditFruitName(found.name);
                  }}
                  className="w-full px-3 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white focus:outline-none focus:border-[#8B5CF6]"
                >
                  <option value="">-- Nhập tên mới --</option>
                  {fruits.map((f) => (
                    <option key={f.id} value={f.id}>
                      {getFruitLabel(f)} ({f.sku})
                    </option>
                  ))}
                </select>
                {!editFruitId && (
                  <input
                    type="text"
                    required
                    value={editFruitName}
                    onChange={(e) => setEditFruitName(e.target.value)}
                    placeholder="Nhập tên trái mới..."
                    className="mt-2 w-full px-3.5 py-2 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white focus:outline-none focus:border-[#8B5CF6]"
                  />
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {(editingTx.type === 'export' ||
                  editingTx.type === 'transfer' ||
                  (editingTx.type === 'adjustment' && editingTx.sourceWarehouseId)) && (
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      Kho xuất / điều chỉnh
                    </label>
                    <select
                      value={editSourceWarehouseId}
                      onChange={(e) => setEditSourceWarehouseId(Number(e.target.value))}
                      className="w-full px-3 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white focus:outline-none focus:border-[#8B5CF6]"
                    >
                      {warehouses.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {(editingTx.type === 'import' ||
                  editingTx.type === 'transfer' ||
                  (editingTx.type === 'adjustment' && editingTx.targetWarehouseId)) && (
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      Kho nhận
                    </label>
                    <select
                      value={editTargetWarehouseId}
                      onChange={(e) => setEditTargetWarehouseId(Number(e.target.value))}
                      className="w-full px-3 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white focus:outline-none focus:border-[#8B5CF6]"
                    >
                      {warehouses.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Số lượng
                  </label>
                  <input
                    type="number"
                    min={1}
                    step={1}
                    required
                    value={editQuantity}
                    onChange={(e) => setEditQuantity(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white font-mono focus:outline-none focus:border-[#8B5CF6]"
                  />
                </div>

                {(editingTx.type === 'import' || editingTx.type === 'adjustment') && (
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      Giá nhập mỗi trái (VNĐ)
                    </label>
                    <input
                      type="number"
                      min={0}
                      required
                      value={editUnitCost}
                      onChange={(e) => setEditUnitCost(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white font-mono focus:outline-none focus:border-[#8B5CF6]"
                    />
                  </div>
                )}

                {editingTx.type === 'export' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      Giá bán mỗi trái (VNĐ)
                    </label>
                    <input
                      type="number"
                      min={0}
                      required
                      value={editUnitSalePrice}
                      onChange={(e) => setEditUnitSalePrice(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white font-mono focus:outline-none focus:border-[#8B5CF6]"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Người thực hiện
                  </label>
                  <select
                    value={editPerformerId}
                    onChange={(e) => setEditPerformerId(Number(e.target.value))}
                    className="w-full px-3 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white focus:outline-none focus:border-[#8B5CF6]"
                  >
                    {staff.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.displayName}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Ngày giao dịch (GMT+7)
                  </label>
                  <input
                    type="date"
                    required
                    value={editDate}
                    onChange={(e) => setEditDate(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white font-mono focus:outline-none focus:border-[#8B5CF6]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Ghi chú</label>
                <textarea
                  rows={2}
                  value={editNote}
                  onChange={(e) => setEditNote(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white focus:outline-none focus:border-[#8B5CF6]"
                />
              </div>

              {editError && <p className="text-xs text-red-400">{editError}</p>}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingTx(null)}
                  className="px-4 py-2 rounded-lg text-sm text-slate-300 bg-white/5 hover:bg-white/10"
                >
                  Đóng
                </button>
                <button
                  type="submit"
                  disabled={editSaving}
                  className="px-4 py-2 rounded-lg text-sm font-semibold text-white bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-50"
                >
                  {editSaving ? 'Đang cập nhật...' : 'Lưu & tính lại tồn kho'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Cancel Transaction Modal */}
      {cancellingTx && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl bg-[#151B2B] border border-white/10 p-6 shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-white/[0.06]">
              <h3 className="text-base font-bold text-white">
                Hủy giao dịch <span className="font-mono text-red-400">{cancellingTx.code}</span>
              </h3>
              <button
                type="button"
                onClick={() => setCancellingTx(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="mt-3 text-sm text-slate-300 leading-relaxed">
              Lịch sử giao dịch và bill cũ sẽ được giữ nguyên với trạng thái <strong>Đã hủy</strong>, đồng thời hệ thống tự động tính lại số lượng tồn kho, vốn và doanh thu.
            </p>
            <div className="mt-4">
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Lý do hủy (tùy chọn)
              </label>
              <input
                type="text"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="Ví dụ: Nhập nhầm số lượng hoặc khách hủy đơn..."
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white focus:outline-none focus:border-red-500"
              />
            </div>
            {cancelError && <p className="mt-2 text-xs text-red-400">{cancelError}</p>}
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCancellingTx(null)}
                className="px-4 py-2 rounded-lg text-sm text-slate-300 bg-white/5 hover:bg-white/10"
              >
                Đóng
              </button>
              <button
                type="button"
                disabled={cancelling}
                onClick={() => void handleConfirmCancelTx()}
                className="px-4 py-2 rounded-lg text-sm font-semibold text-white bg-red-600 hover:bg-red-500 disabled:opacity-50"
              >
                {cancelling ? 'Đang hủy...' : 'Xác nhận hủy giao dịch'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
