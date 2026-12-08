import { useEffect, useMemo, useState } from 'react';
import { Boxes, Search, X } from 'lucide-react';
import { apiRequest, formatNumber, formatVnd } from '../lib/api';
import type { AuthUser, FruitProduct, Warehouse } from '../types/app';
import { ProductThumb } from './ui/ProductThumb';
import { UserNameDisplay } from './ui/VerifiedAdminBadge';

interface MasterWarehouseViewProps {
  user: AuthUser;
  refreshTrigger: number;
}

interface AllocationRow {
  fruitId: number;
  warehouseId: number;
  warehouseName: string;
  ownerDisplayName: string;
  ownerRole?: string;
  quantity: number;
}

interface MasterOverviewResponse {
  summary: {
    totalStockQty: number;
    totalNormalQty: number;
    totalSkinQty: number;
    totalWarehouses: number;
    totalInventoryCapital?: number;
  };
  warehouses: Warehouse[];
  products: FruitProduct[];
  allocations: AllocationRow[];
}

export function MasterWarehouseView({ user, refreshTrigger }: MasterWarehouseViewProps) {
  const isAdmin = user.role === 'admin';
  const [data, setData] = useState<MasterOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'all' | 'normal' | 'skin'>('all');
  const [search, setSearch] = useState('');
  const [selectedProduct, setSelectedProduct] = useState<FruitProduct | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    apiRequest<MasterOverviewResponse>('/api/overview/master')
      .then((res) => {
        if (active) setData(res);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [refreshTrigger]);

  const filteredProducts = useMemo(() => {
    if (!data) return [];
    return data.products.filter((p) => {
      if (tab !== 'all' && p.productType !== tab) return false;
      if (!search.trim()) return true;
      const q = search.trim().toLowerCase();
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.skinName && p.skinName.toLowerCase().includes(q))
      );
    });
  }, [data, tab, search]);

  const selectedAllocations = useMemo(() => {
    if (!data || !selectedProduct) return [];
    return data.allocations.filter((a) => a.fruitId === selectedProduct.id);
  }, [data, selectedProduct]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-white/[0.06]">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center gap-2">
            <Boxes className="w-5 h-5 text-[#8B5CF6]" />
            <span>Kho Tổng</span>
          </h2>
          <p className="text-sm text-slate-400 mt-0.5">
            Tổng hợp tự động toàn bộ số lượng trái từ tất cả các kho nhân viên (không cộng trùng).
          </p>
        </div>
      </div>

      {/* Summary Cards */}
      {data && (
        <div className={`grid grid-cols-2 ${isAdmin ? 'lg:grid-cols-5' : 'lg:grid-cols-4'} gap-4`}>
          <div className="rounded-xl bg-[#151B2B] border border-white/[0.08] p-4">
            <p className="text-xs text-slate-400">Tổng số lượng toàn công ty</p>
            <p className="mt-1.5 text-2xl font-bold text-white font-mono tabular-nums">
              {formatNumber(data.summary.totalStockQty)}
            </p>
          </div>
          <div className="rounded-xl bg-[#151B2B] border border-white/[0.08] p-4">
            <p className="text-xs text-slate-400">Tổng số Trái thường</p>
            <p className="mt-1.5 text-2xl font-bold text-[#3B82F6] font-mono tabular-nums">
              {formatNumber(data.summary.totalNormalQty)}
            </p>
          </div>
          <div className="rounded-xl bg-[#151B2B] border border-white/[0.08] p-4">
            <p className="text-xs text-slate-400">Tổng số Skin trái</p>
            <p className="mt-1.5 text-2xl font-bold text-[#8B5CF6] font-mono tabular-nums">
              {formatNumber(data.summary.totalSkinQty)}
            </p>
          </div>
          <div className="rounded-xl bg-[#151B2B] border border-white/[0.08] p-4">
            <p className="text-xs text-slate-400">Tổng số kho nhân viên</p>
            <p className="mt-1.5 text-2xl font-bold text-white font-mono tabular-nums">
              {formatNumber(data.summary.totalWarehouses)}
            </p>
          </div>
          {isAdmin && (
            <div className="col-span-2 lg:col-span-1 rounded-xl bg-[#151B2B] border border-emerald-500/25 p-4">
              <p className="text-xs text-slate-400">Tổng vốn tồn kho (FIFO)</p>
              <p className="mt-1.5 text-xl font-bold text-emerald-400 font-mono tabular-nums">
                {formatVnd(data.summary.totalInventoryCapital)}
              </p>
            </div>
          )}
        </div>
      )}

      {/* Filter Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-[#151B2B] border border-white/[0.08] rounded-xl w-fit">
          {[
            { id: 'all', label: 'Tất cả sản phẩm' },
            { id: 'normal', label: 'Trái thường' },
            { id: 'skin', label: 'Skin trái' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id as typeof tab)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                tab === item.id
                  ? 'bg-[#8B5CF6] text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm tên trái, tên Skin, mã SKU..."
            className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#151B2B] border border-white/[0.08] text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#8B5CF6]"
          />
        </div>
      </div>

      {/* Master Product Table */}
      <div className="rounded-xl bg-[#151B2B] border border-white/[0.08] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-white/[0.06] text-xs font-medium text-slate-400">
                <th className="py-3 px-4">Sản phẩm</th>
                <th className="py-3 px-4">Phân loại</th>
                <th className="py-3 px-4">Mã SP</th>
                <th className="py-3 px-4 text-right">Giá bán</th>
                {isAdmin && <th className="py-3 px-4 text-right">Giá nhập mặc định</th>}
                <th className="py-3 px-4 text-right">Tổng tồn Kho Tổng</th>
                <th className="py-3 px-4 text-right">Phân bổ kho</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06] text-sm">
              {loading ? (
                <tr>
                  <td colSpan={isAdmin ? 7 : 6} className="py-10 text-center text-slate-400">
                    Đang tải dữ liệu Kho Tổng...
                  </td>
                </tr>
              ) : filteredProducts.length === 0 ? (
                <tr>
                  <td colSpan={isAdmin ? 7 : 6} className="py-10 text-center text-slate-400">
                    Không tìm thấy sản phẩm phù hợp.
                  </td>
                </tr>
              ) : (
                filteredProducts.map((p) => (
                  <tr
                    key={p.id}
                    onClick={() => setSelectedProduct(p)}
                    className="hover:bg-white/[0.03] cursor-pointer transition-colors"
                  >
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-3">
                        <ProductThumb
                          imageUrl={p.imageUrl}
                          name={p.name}
                          productType={p.productType}
                          size="sm"
                        />
                        <div>
                          <p className="font-medium text-white">
                            {p.productType === 'skin' && p.skinName
                              ? `${p.name} · ${p.skinName}`
                              : p.name}
                          </p>
                          {p.baseFruitName && (
                            <p className="text-xs text-slate-400">Trái gốc: {p.baseFruitName}</p>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <span
                        className={
                          p.productType === 'skin' ? 'text-[#A78BFA] font-medium' : 'text-[#60A5FA] font-medium'
                        }
                      >
                        {p.productType === 'skin' ? 'Skin trái' : 'Trái thường'}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-400">{p.sku}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-white">
                      {formatVnd(p.salePrice)}
                    </td>
                    {isAdmin && (
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-300">
                        {formatVnd(p.defaultCostPrice)}
                      </td>
                    )}
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-bold text-white">
                      {formatNumber(p.totalQuantity)}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedProduct(p);
                        }}
                        className="text-xs font-medium text-[#3B82F6] hover:text-blue-400 whitespace-nowrap"
                      >
                        Xem phân bổ
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Allocation Modal */}
      {selectedProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-2xl bg-[#151B2B] border border-white/10 p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4 pb-4 border-b border-white/[0.06]">
              <div className="flex items-center gap-3">
                <ProductThumb
                  imageUrl={selectedProduct.imageUrl}
                  name={selectedProduct.name}
                  productType={selectedProduct.productType}
                  size="md"
                />
                <div>
                  <h3 className="text-base font-bold text-white">
                    Phân bổ tồn kho: {selectedProduct.name}
                    {selectedProduct.skinName ? ` (${selectedProduct.skinName})` : ''}
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {selectedProduct.productType === 'skin' ? 'Skin trái' : 'Trái thường'} ·{' '}
                    {selectedProduct.sku} · Giá bán: {formatVnd(selectedProduct.salePrice)}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedProduct(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/5"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="mt-4">
              {selectedAllocations.length === 0 ? (
                <p className="text-sm text-slate-400 py-8 text-center">
                  Sản phẩm này hiện chưa có tồn kho tại kho nhân viên nào.
                </p>
              ) : (
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-white/[0.08] text-xs text-slate-400">
                      <th className="py-2">Kho</th>
                      <th className="py-2">Sản phẩm</th>
                      <th className="py-2 text-right">Số lượng</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {selectedAllocations.map((alloc) => (
                      <tr key={alloc.warehouseId}>
                        <td className="py-2.5 text-white font-medium">
                          {alloc.warehouseName}
                          <span className="block text-xs text-slate-400 font-normal">
                            <UserNameDisplay
                              name={alloc.ownerDisplayName}
                              role={alloc.ownerRole}
                              badgeClassName="w-3.5 h-3.5"
                            />
                          </span>
                        </td>
                        <td className="py-2.5 text-slate-300">
                          {selectedProduct.skinName
                            ? `${selectedProduct.name} (${selectedProduct.skinName})`
                            : selectedProduct.name}
                        </td>
                        <td className="py-2.5 text-right font-mono tabular-nums font-semibold text-white">
                          {formatNumber(alloc.quantity)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-white/15">
                      <td colSpan={2} className="py-3 font-semibold text-white">
                        Tổng {selectedProduct.name}
                      </td>
                      <td className="py-3 text-right font-mono tabular-nums font-bold text-[#8B5CF6]">
                        {formatNumber(selectedProduct.totalQuantity)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
