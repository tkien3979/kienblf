import { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpDown,
  Edit2,
  Grid2X2,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { apiRequest, formatNumber, formatVnd } from '../lib/api';
import type {
  AuthUser,
  FruitCategory,
  FruitProduct,
  ProductStatus,
  Warehouse,
} from '../types/app';
import { ConfirmModal } from './ui/ConfirmModal';
import { ImageDropzone } from './ui/ImageDropzone';
import { ProductThumb } from './ui/ProductThumb';
import { UserNameDisplay } from './ui/VerifiedAdminBadge';

interface FruitListViewProps {
  user: AuthUser;
  refreshTrigger: number;
  onRefresh: () => void;
}

interface AllocationItem {
  fruitId: number;
  warehouseId: number;
  warehouseName: string;
  ownerDisplayName: string;
  ownerRole?: 'admin' | 'staff';
  quantity: number;
}

type CategoryFilter = 'all' | FruitCategory;
type SortOption = 'newest' | 'price_asc' | 'price_desc' | 'name_asc';

const CATEGORY_TABS: Array<{ id: CategoryFilter; label: string }> = [
  { id: 'all', label: 'Tất cả' },
  { id: 'normal', label: 'Trái thường' },
  { id: 'skin', label: 'Trái có skin' },
  { id: 'new_update', label: 'Trái mới cập nhật' },
];

function getEffectiveCategory(item: FruitProduct): FruitCategory {
  if (item.fruitCategory === 'skin' || item.fruitCategory === 'new_update' || item.fruitCategory === 'normal') {
    return item.fruitCategory;
  }
  return item.productType === 'skin' ? 'skin' : 'normal';
}

function getCategoryLabel(cat: FruitCategory): string {
  if (cat === 'skin') return 'Trái có skin';
  if (cat === 'new_update') return 'Trái mới cập nhật';
  return 'Trái thường';
}

function getCategoryAccent(cat: FruitCategory): string {
  if (cat === 'skin') return 'text-[#A78BFA]';
  if (cat === 'new_update') return 'text-emerald-400';
  return 'text-[#60A5FA]';
}

export function FruitListView({ user, refreshTrigger, onRefresh }: FruitListViewProps) {
  const isAdmin = user.role === 'admin';

  const [fruits, setFruits] = useState<FruitProduct[]>([]);
  const [allocations, setAllocations] = useState<AllocationItem[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [sortBy, setSortBy] = useState<SortOption>('newest');

  // Detail modal
  const [selectedFruit, setSelectedFruit] = useState<FruitProduct | null>(null);

  // Add/Edit modal (ADMIN)
  const [showFormModal, setShowFormModal] = useState(false);
  const [editing, setEditing] = useState<FruitProduct | null>(null);
  const [name, setName] = useState('');
  const [fruitCategory, setFruitCategory] = useState<FruitCategory>('normal');
  const [skinName, setSkinName] = useState('');
  const [baseFruitId, setBaseFruitId] = useState<number | ''>('');
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [defaultCostPrice, setDefaultCostPrice] = useState('0');
  const [salePrice, setSalePrice] = useState('0');
  const [initialQuantity, setInitialQuantity] = useState('0');
  const [warehouseId, setWarehouseId] = useState<number | ''>('');
  const [description, setDescription] = useState('');
  const [status, setStatus] = useState<ProductStatus>('active');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Delete confirm modal (ADMIN)
  const [deletingFruit, setDeletingFruit] = useState<FruitProduct | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([
      apiRequest<{ fruits: FruitProduct[] }>('/api/fruits'),
      apiRequest<{ allocations: AllocationItem[]; warehouses: Warehouse[] }>('/api/overview/master'),
    ])
      .then(([fRes, oRes]) => {
        if (!active) return;
        setFruits(fRes.fruits);
        setAllocations(oRes.allocations);
        const activeWhs = oRes.warehouses.filter((w) => w.status === 'active');
        setWarehouses(activeWhs);
        if (activeWhs.length > 0) {
          setWarehouseId((prev) => prev || activeWhs[0].id);
        }
        setSelectedFruit((prev) =>
          prev ? fRes.fruits.find((f) => f.id === prev.id) || null : null
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [refreshTrigger]);

  const normalFruitsForLink = useMemo(
    () => fruits.filter((f) => f.productType === 'normal'),
    [fruits]
  );

  const filteredFruits = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = fruits.filter((item) => {
      const cat = getEffectiveCategory(item);
      if (categoryFilter !== 'all' && cat !== categoryFilter) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        (item.skinName || '').toLowerCase().includes(q) ||
        item.sku.toLowerCase().includes(q) ||
        (item.baseFruitName || '').toLowerCase().includes(q)
      );
    });

    const sorted = [...list];
    if (sortBy === 'price_asc') {
      sorted.sort((a, b) => a.salePrice - b.salePrice || a.name.localeCompare(b.name));
    } else if (sortBy === 'price_desc') {
      sorted.sort((a, b) => b.salePrice - a.salePrice || a.name.localeCompare(b.name));
    } else if (sortBy === 'name_asc') {
      sorted.sort((a, b) => a.name.localeCompare(b.name));
    }
    return sorted;
  }, [fruits, search, categoryFilter, sortBy]);

  const groupedSections = useMemo(() => {
    const order: Array<{ key: FruitCategory; title: string; subtitle: string }> = [
      { key: 'normal', title: 'Trái thường', subtitle: 'Danh sách các trái nguyên bản trong kho' },
      { key: 'skin', title: 'Trái có skin', subtitle: 'Các phiên bản Skin trái riêng biệt' },
      { key: 'new_update', title: 'Trái mới cập nhật', subtitle: 'Các trái mới ra mắt hoặc mới thêm khi game update' },
    ];
    return order
      .map((sec) => ({
        ...sec,
        items: filteredFruits.filter((f) => getEffectiveCategory(f) === sec.key),
      }))
      .filter((sec) => sec.items.length > 0);
  }, [filteredFruits]);

  const categoryCounts = useMemo(() => {
    const counts = { all: fruits.length, normal: 0, skin: 0, new_update: 0 };
    for (const f of fruits) {
      counts[getEffectiveCategory(f)] += 1;
    }
    return counts;
  }, [fruits]);

  function openCreate(defaultCat: FruitCategory = 'normal') {
    setEditing(null);
    setName('');
    setFruitCategory(defaultCat);
    setSkinName('');
    setBaseFruitId('');
    setImageUrl(null);
    setDefaultCostPrice('0');
    setSalePrice('0');
    setInitialQuantity('0');
    setDescription('');
    setStatus('active');
    setFormError(null);
    setShowFormModal(true);
  }

  function openEdit(item: FruitProduct) {
    setEditing(item);
    setName(item.name);
    setFruitCategory(getEffectiveCategory(item));
    setSkinName(item.skinName || '');
    setBaseFruitId(item.baseFruitId ?? '');
    setImageUrl(item.imageUrl);
    setDefaultCostPrice(String(item.defaultCostPrice ?? 0));
    setSalePrice(String(item.salePrice));
    setInitialQuantity(String(item.totalQuantity));
    setDescription(item.description || '');
    setStatus(item.status);
    setFormError(null);
    setShowFormModal(true);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    setSaving(true);
    try {
      const productType = fruitCategory === 'skin' ? 'skin' : 'normal';
      if (editing) {
        await apiRequest(`/api/fruits/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            name: name.trim(),
            fruitCategory,
            productType,
            skinName: productType === 'skin' ? skinName.trim() : null,
            baseFruitId: productType === 'skin' && baseFruitId ? Number(baseFruitId) : null,
            imageUrl,
            defaultCostPrice: Number(defaultCostPrice),
            salePrice: Number(salePrice),
            targetStockQuantity: Number(initialQuantity),
            adjustWarehouseId: warehouseId ? Number(warehouseId) : undefined,
            description: description.trim(),
            status,
          }),
        });
      } else {
        await apiRequest('/api/fruits', {
          method: 'POST',
          body: JSON.stringify({
            name: name.trim(),
            fruitCategory,
            productType,
            skinName: productType === 'skin' ? skinName.trim() : null,
            baseFruitId: productType === 'skin' && baseFruitId ? Number(baseFruitId) : null,
            imageUrl,
            defaultCostPrice: Number(defaultCostPrice),
            salePrice: Number(salePrice),
            initialQuantity: Number(initialQuantity || 0),
            initialWarehouseId: warehouseId ? Number(warehouseId) : undefined,
            description: description.trim(),
            status,
          }),
        });
      }
      setShowFormModal(false);
      onRefresh();
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : 'Không thể lưu trái.');
    } finally {
      setSaving(false);
    }
  }

  async function handleConfirmDelete() {
    if (!deletingFruit) return;
    setDeleting(true);
    try {
      await apiRequest(`/api/fruits/${deletingFruit.id}`, { method: 'DELETE' });
      setDeletingFruit(null);
      setSelectedFruit(null);
      onRefresh();
    } finally {
      setDeleting(false);
    }
  }

  function renderFruitCard(item: FruitProduct) {
    const cat = getEffectiveCategory(item);
    const displayName =
      item.productType === 'skin' && item.skinName
        ? `${item.name} · ${item.skinName}`
        : item.name;

    return (
      <div
        key={item.id}
        className="group rounded-xl bg-[#151B2B] border border-white/[0.08] hover:border-[#8B5CF6]/50 transition-colors overflow-hidden flex flex-col"
      >
        <button
          type="button"
          onClick={() => setSelectedFruit(item)}
          className="text-left focus:outline-none flex-1 flex flex-col"
        >
          <div className="relative aspect-square w-full bg-[#0B0F19] overflow-hidden border-b border-white/[0.06]">
            {item.imageUrl ? (
              <img
                src={item.imageUrl}
                alt={displayName}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center p-4">
                <ProductThumb
                  imageUrl={null}
                  name={displayName}
                  productType={item.productType}
                  size="lg"
                />
              </div>
            )}
            {item.status === 'hidden' && (
              <span className="absolute top-2 left-2 px-2 py-0.5 rounded bg-red-950/90 border border-red-500/40 text-[11px] font-medium text-red-300">
                Đang ẩn
              </span>
            )}
          </div>

          <div className="p-3.5 flex-1 flex flex-col justify-between gap-2 w-full">
            <div>
              <h3 className="text-sm font-semibold text-white leading-snug line-clamp-2">
                {displayName}
              </h3>
              <p className="mt-1 font-mono tabular-nums text-sm font-bold text-[#A78BFA]">
                {formatVnd(item.salePrice)}
              </p>
            </div>

            <div className="pt-2 border-t border-white/[0.06] flex items-center justify-between text-xs gap-2">
              <span className={getCategoryAccent(cat)}>{getCategoryLabel(cat)}</span>
              <span className="font-mono tabular-nums text-slate-300">
                Tồn: <strong className="text-white">{formatNumber(item.totalQuantity)}</strong>
              </span>
            </div>
          </div>
        </button>

        {isAdmin && (
          <div className="px-3.5 py-2 border-t border-white/[0.06] bg-[#0B0F19]/40 flex items-center justify-between gap-2">
            <span className="font-mono text-[11px] text-slate-500 truncate">{item.sku}</span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => openEdit(item)}
                className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10"
                title="Sửa trái"
              >
                <Edit2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setDeletingFruit(item)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-red-400 hover:bg-red-500/10"
                title="Xóa trái"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  const selectedAllocs = selectedFruit
    ? allocations.filter((a) => a.fruitId === selectedFruit.id)
    : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-white/[0.06]">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center gap-2">
            <Grid2X2 className="w-5 h-5 text-[#8B5CF6]" />
            <span>List Trái Blox Fruits</span>
          </h2>
          <p className="text-sm text-slate-400 mt-0.5">
            Toàn bộ trái thường, trái có skin và trái mới cập nhật. Bấm vào ảnh trái để xem chi tiết tồn kho theo từng kho.
          </p>
        </div>

        {isAdmin && (
          <button
            type="button"
            onClick={() =>
              openCreate(categoryFilter === 'all' ? 'normal' : categoryFilter)
            }
            className="px-4 py-2 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-sm font-semibold flex items-center gap-2 transition-colors w-fit whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>Thêm trái mới</span>
          </button>
        )}
      </div>

      {/* Category Filter Tabs + Search + Sort */}
      <div className="space-y-3">
        <div className="flex flex-wrap gap-2">
          {CATEGORY_TABS.map((tab) => {
            const active = categoryFilter === tab.id;
            const count = categoryCounts[tab.id];
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCategoryFilter(tab.id)}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap flex items-center gap-2 ${
                  active
                    ? 'bg-[#8B5CF6] text-white border-transparent'
                    : 'bg-[#151B2B] text-slate-300 border-white/[0.08] hover:text-white'
                }`}
              >
                <span>{tab.label}</span>
                <span className={`font-mono tabular-nums ${active ? 'text-white/90' : 'text-slate-400'}`}>
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm tên trái, tên skin hoặc mã SP..."
              className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-[#151B2B] border border-white/[0.08] text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#8B5CF6]"
            />
          </div>

          <div className="flex items-center gap-2 sm:w-64">
            <ArrowUpDown className="w-4 h-4 text-slate-400 shrink-0" />
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortOption)}
              className="w-full px-3 py-2.5 rounded-xl bg-[#151B2B] border border-white/[0.08] text-sm text-white focus:outline-none focus:border-[#8B5CF6]"
            >
              <option value="newest">Mới nhất</option>
              <option value="price_asc">Giá bán: Thấp đến cao</option>
              <option value="price_desc">Giá bán: Cao đến thấp</option>
              <option value="name_asc">Tên A → Z</option>
            </select>
          </div>
        </div>
      </div>

      {/* Product Grid */}
      {loading ? (
        <p className="text-sm text-slate-400">Đang tải danh sách trái...</p>
      ) : filteredFruits.length === 0 ? (
        <div className="rounded-xl bg-[#151B2B] border border-white/[0.08] p-12 text-center text-sm text-slate-400">
          Không tìm thấy trái nào khớp từ khóa hoặc bộ lọc hiện tại.
        </div>
      ) : categoryFilter === 'all' && sortBy === 'newest' ? (
        <div className="space-y-8">
          {groupedSections.map((sec) => (
            <section key={sec.key} className="space-y-3">
              <div className="flex items-baseline justify-between border-b border-white/[0.06] pb-2">
                <div>
                  <h3 className={`text-base font-bold ${getCategoryAccent(sec.key)}`}>
                    {sec.title} ({sec.items.length})
                  </h3>
                  <p className="text-xs text-slate-400">{sec.subtitle}</p>
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
                {sec.items.map(renderFruitCard)}
              </div>
            </section>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
          {filteredFruits.map(renderFruitCard)}
        </div>
      )}

      {/* Detail Modal */}
      {selectedFruit && (
        <div
          onClick={() => setSelectedFruit(null)}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm overflow-y-auto"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl rounded-2xl bg-[#151B2B] border border-white/10 overflow-hidden shadow-2xl my-8"
          >
            <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-lg font-bold text-white truncate">
                  {selectedFruit.productType === 'skin' && selectedFruit.skinName
                    ? `${selectedFruit.name} · ${selectedFruit.skinName}`
                    : selectedFruit.name}
                </h3>
                <p className="text-xs text-slate-400 font-mono">
                  {selectedFruit.sku} ·{' '}
                  <span className={getCategoryAccent(getEffectiveCategory(selectedFruit))}>
                    {getCategoryLabel(getEffectiveCategory(selectedFruit))}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedFruit(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-5">
              <div className="aspect-square rounded-xl overflow-hidden bg-[#0B0F19] border border-white/[0.08]">
                {selectedFruit.imageUrl ? (
                  <img
                    src={selectedFruit.imageUrl}
                    alt={selectedFruit.name}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center p-6">
                    <ProductThumb
                      imageUrl={null}
                      name={selectedFruit.name}
                      productType={selectedFruit.productType}
                      size="lg"
                    />
                  </div>
                )}
              </div>

              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-3 rounded-xl bg-[#0B0F19] border border-white/[0.06] p-3.5">
                  <div>
                    <span className="text-[11px] text-slate-400 block">Giá bán niêm yết</span>
                    <span className="font-mono tabular-nums text-base font-bold text-[#A78BFA]">
                      {formatVnd(selectedFruit.salePrice)}
                    </span>
                  </div>
                  <div>
                    <span className="text-[11px] text-slate-400 block">Tổng tồn kho</span>
                    <span className="font-mono tabular-nums text-base font-bold text-white">
                      {formatNumber(selectedFruit.totalQuantity)}
                    </span>
                  </div>
                  {isAdmin && (
                    <div className="col-span-2 pt-2 border-t border-white/[0.06]">
                      <span className="text-[11px] text-slate-400 block">Giá nhập mặc định (ADMIN)</span>
                      <span className="font-mono tabular-nums text-sm font-semibold text-slate-200">
                        {formatVnd(selectedFruit.defaultCostPrice)}
                      </span>
                    </div>
                  )}
                </div>

                {selectedFruit.baseFruitName && (
                  <p className="text-xs text-slate-300">
                    Trái gốc: <strong className="text-white">{selectedFruit.baseFruitName}</strong>
                  </p>
                )}

                {selectedFruit.description && (
                  <div className="text-xs text-slate-300 bg-[#0B0F19]/60 rounded-lg p-3 border border-white/[0.06]">
                    {selectedFruit.description}
                  </div>
                )}

                <div>
                  <h4 className="text-xs font-semibold text-slate-300 mb-2">
                    Phân bổ số lượng theo từng kho
                  </h4>
                  {selectedAllocs.length === 0 ? (
                    <p className="text-xs text-slate-500">Hiện đang hết hàng tại các kho.</p>
                  ) : (
                    <div className="space-y-1.5 max-h-40 overflow-y-auto">
                      {selectedAllocs.map((a) => (
                        <div
                          key={a.warehouseId}
                          className="flex items-center justify-between text-xs px-3 py-2 rounded-lg bg-[#0B0F19] border border-white/[0.06]"
                        >
                          <span className="text-slate-200 truncate">
                            {a.warehouseName} ·{' '}
                            <UserNameDisplay
                              name={a.ownerDisplayName}
                              role={a.ownerRole}
                              className="text-slate-400"
                              badgeClassName="w-3 h-3"
                            />
                          </span>
                          <span className="font-mono tabular-nums font-semibold text-white shrink-0 ml-2">
                            {formatNumber(a.quantity)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {isAdmin && (
                  <div className="flex items-center justify-end gap-2 pt-2 border-t border-white/[0.06]">
                    <button
                      type="button"
                      onClick={() => {
                        const target = selectedFruit;
                        setSelectedFruit(null);
                        openEdit(target);
                      }}
                      className="px-3.5 py-2 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-xs font-semibold flex items-center gap-1.5"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                      <span>Sửa thông tin</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeletingFruit(selectedFruit)}
                      className="px-3.5 py-2 rounded-lg bg-red-600/20 hover:bg-red-600/30 text-red-300 text-xs font-semibold flex items-center gap-1.5"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Xóa trái</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ADMIN Create / Edit Modal */}
      {showFormModal && isAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm overflow-y-auto">
          <div className="w-full max-w-lg rounded-2xl bg-[#151B2B] border border-white/10 p-6 shadow-2xl my-8">
            <div className="flex items-center justify-between pb-3 border-b border-white/[0.06]">
              <h3 className="text-base font-bold text-white">
                {editing ? `Cập nhật trái: ${editing.name}` : 'Thêm trái mới vào List Trái'}
              </h3>
              <button
                type="button"
                onClick={() => setShowFormModal(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSave} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Ảnh trái (Cloudinary / thiết bị)
                </label>
                <ImageDropzone
                  category="fruits"
                  value={imageUrl}
                  onChange={(url) => setImageUrl(url)}
                  label="Tải lên ảnh trái hoặc kéo thả vào đây"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Phân loại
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

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Trạng thái
                  </label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as ProductStatus)}
                    className="w-full px-3 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white focus:outline-none focus:border-[#8B5CF6]"
                  >
                    <option value="active">Đang kinh doanh</option>
                    <option value="hidden">Tạm ẩn</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Tên trái
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ví dụ: Dragon, Kitsune, Gas..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white focus:outline-none focus:border-[#8B5CF6]"
                />
              </div>

              {fruitCategory === 'skin' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      Tên Skin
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
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      Liên kết trái gốc (tùy chọn)
                    </label>
                    <select
                      value={baseFruitId}
                      onChange={(e) =>
                        setBaseFruitId(e.target.value ? Number(e.target.value) : '')
                      }
                      className="w-full px-3 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white focus:outline-none focus:border-[#8B5CF6]"
                    >
                      <option value="">-- Không chọn --</option>
                      {normalFruitsForLink.map((nf) => (
                        <option key={nf.id} value={nf.id}>
                          {nf.name} ({nf.sku})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Giá nhập (VNĐ)
                  </label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={defaultCostPrice}
                    onChange={(e) => setDefaultCostPrice(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white font-mono focus:outline-none focus:border-[#8B5CF6]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Giá bán (VNĐ)
                  </label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={salePrice}
                    onChange={(e) => setSalePrice(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white font-mono focus:outline-none focus:border-[#8B5CF6]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    {editing ? 'Tổng số lượng tồn kho' : 'Số lượng tồn kho ban đầu'}
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={initialQuantity}
                    onChange={(e) => setInitialQuantity(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white font-mono focus:outline-none focus:border-[#8B5CF6]"
                  />
                </div>
                {warehouses.length > 0 && (
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      Kho áp dụng tồn kho
                    </label>
                    <select
                      value={warehouseId}
                      onChange={(e) => setWarehouseId(Number(e.target.value))}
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
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Ghi chú</label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Ghi chú thêm về trái..."
                  className="w-full px-3.5 py-2 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white focus:outline-none focus:border-[#8B5CF6]"
                />
              </div>

              {formError && <p className="text-xs text-red-400">{formError}</p>}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowFormModal(false)}
                  className="px-4 py-2 rounded-lg text-sm text-slate-300 bg-white/5 hover:bg-white/10"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-lg text-sm font-semibold text-white bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-50"
                >
                  {saving ? 'Đang lưu...' : editing ? 'Lưu thay đổi' : 'Thêm vào List Trái'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmModal
        open={Boolean(deletingFruit)}
        title="Xác nhận xóa trái"
        description={`Bạn có chắc muốn xóa "${deletingFruit?.name}"? Nếu sản phẩm đã có lịch sử giao dịch cũ, hệ thống sẽ giữ nguyên toàn bộ lịch sử hóa đơn & doanh thu trước đó.`}
        confirmLabel="Xóa trái"
        danger
        loading={deleting}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeletingFruit(null)}
      />
    </div>
  );
}
