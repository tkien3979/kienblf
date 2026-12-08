import { useEffect, useMemo, useState } from 'react';
import { Flame, Search, Sparkles } from 'lucide-react';
import { apiRequest, formatNumber, formatVnd } from '../lib/api';
import type { AuthUser, FruitProduct, ProductType } from '../types/app';
import { ProductThumb } from './ui/ProductThumb';

interface ProductTypeListViewProps {
  user: AuthUser;
  productType: ProductType;
  refreshTrigger: number;
}

export function ProductTypeListView({
  user,
  productType,
  refreshTrigger,
}: ProductTypeListViewProps) {
  const isAdmin = user.role === 'admin';
  const [fruits, setFruits] = useState<FruitProduct[]>([]);
  const [search, setSearch] = useState('');
  const [stockFilter, setStockFilter] = useState<'all' | 'in_stock'>('all');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    apiRequest<{ fruits: FruitProduct[] }>(`/api/fruits?type=${productType}`)
      .then((res) => {
        if (active) setFruits(res.fruits);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [productType, refreshTrigger]);

  const filtered = useMemo(() => {
    return fruits.filter((f) => {
      if (stockFilter === 'in_stock' && f.totalQuantity <= 0) return false;
      if (!search.trim()) return true;
      const q = search.trim().toLowerCase();
      return (
        f.name.toLowerCase().includes(q) ||
        f.sku.toLowerCase().includes(q) ||
        (f.skinName && f.skinName.toLowerCase().includes(q)) ||
        (f.baseFruitName && f.baseFruitName.toLowerCase().includes(q))
      );
    });
  }, [fruits, search, stockFilter]);

  const isSkin = productType === 'skin';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-white/[0.06]">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center gap-2">
            {isSkin ? (
              <Sparkles className="w-5 h-5 text-[#8B5CF6]" />
            ) : (
              <Flame className="w-5 h-5 text-[#3B82F6]" />
            )}
            <span>{isSkin ? 'Skin trái' : 'Trái thường'}</span>
          </h2>
          <p className="text-sm text-slate-400 mt-0.5">
            {isSkin
              ? 'Danh mục phiên bản Skin độc lập, không gộp số lượng với Trái thường.'
              : 'Danh mục các trái ác quỷ thông thường trong Blox Fruits.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 p-1 bg-[#151B2B] border border-white/[0.08] rounded-xl">
            <button
              type="button"
              onClick={() => setStockFilter('all')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap ${
                stockFilter === 'all' ? 'bg-[#8B5CF6] text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              Tất cả
            </button>
            <button
              type="button"
              onClick={() => setStockFilter('in_stock')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap ${
                stockFilter === 'in_stock' ? 'bg-[#8B5CF6] text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              Còn hàng
            </button>
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={isSkin ? 'Tìm Skin hoặc trái gốc...' : 'Tìm tên trái hoặc mã...'}
              className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#151B2B] border border-white/[0.08] text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#8B5CF6]"
            />
          </div>
        </div>
      </div>

      {loading ? (
        <p className="text-sm text-slate-400">Đang tải danh mục...</p>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl bg-[#151B2B] border border-white/[0.08] p-12 text-center text-sm text-slate-400">
          Chưa có sản phẩm {isSkin ? 'Skin trái' : 'Trái thường'} nào phù hợp.
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {filtered.map((item) => (
            <div
              key={item.id}
              className="rounded-xl bg-[#151B2B] border border-white/[0.08] p-4 flex flex-col gap-3"
            >
              <ProductThumb
                imageUrl={item.imageUrl}
                name={item.name}
                productType={item.productType}
                size="lg"
              />
              <div>
                <h3 className="text-base font-semibold text-white">
                  {isSkin && item.skinName ? `${item.name} · ${item.skinName}` : item.name}
                </h3>
                <p className="text-xs text-slate-400 mt-0.5 font-mono">
                  {item.sku}
                  {item.baseFruitName ? ` · Gốc: ${item.baseFruitName}` : ''}
                </p>
                {item.description && (
                  <p className="text-xs text-slate-400 mt-2 line-clamp-2">{item.description}</p>
                )}
              </div>

              <div className="mt-auto pt-3 border-t border-white/[0.06] space-y-1 font-mono text-xs tabular-nums">
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Tồn toàn công ty</span>
                  <span className="text-white font-bold">{formatNumber(item.totalQuantity)}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Giá bán</span>
                  <span className="text-[#3B82F6] font-semibold">{formatVnd(item.salePrice)}</span>
                </div>
                {isAdmin && (
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">Giá nhập</span>
                    <span className="text-emerald-400">{formatVnd(item.defaultCostPrice)}</span>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
