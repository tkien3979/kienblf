import { useEffect, useMemo, useState } from 'react';
import { Edit2, PackagePlus, Plus, Search, Trash2, X } from 'lucide-react';
import { apiRequest, formatNumber, formatVnd } from '../lib/api';
import type { FruitCategory, FruitProduct, ProductStatus, Warehouse } from '../types/app';
import { ConfirmModal } from './ui/ConfirmModal';
import { ImageDropzone } from './ui/ImageDropzone';
import { ProductThumb } from './ui/ProductThumb';

interface BaseFruitsViewProps {
  refreshTrigger: number;
  onRefresh: () => void;
}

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

export function BaseFruitsView({ refreshTrigger, onRefresh }: BaseFruitsViewProps) {
  const [fruits, setFruits] = useState<FruitProduct[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | FruitCategory>('all');

  // Form Modal
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<FruitProduct | null>(null);
  const [name, setName] = useState('');
  const [fruitCategory, setFruitCategory] = useState<FruitCategory>('normal');
  const [skinName, setSkinName] = useState('');
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [defaultCostPrice, setDefaultCostPrice] = useState('0');
  const [salePrice, setSalePrice] = useState('0');
  const [stockQuantity, setStockQuantity] = useState('0');
  const [warehouseId, setWarehouseId] = useState<number | ''>('');
  const [description, setDescription] = useState('');
  const [status, setStatus] = useState<ProductStatus>('active');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Delete Confirm
  const [deletingFruit, setDeletingFruit] = useState<FruitProduct | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([
      apiRequest<{ fruits: FruitProduct[] }>('/api/fruits'),
      apiRequest<{ warehouses: Warehouse[] }>('/api/warehouses'),
    ])
      .then(([fRes, wRes]) => {
        if (!active) return;
        setFruits(fRes.fruits);
        const activeWhs = wRes.warehouses.filter((w) => w.status === 'active');
        setWarehouses(activeWhs);
        if (activeWhs.length > 0) {
          setWarehouseId((prev) => prev || activeWhs[0].id);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [refreshTrigger]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return fruits.filter((item) => {
      const cat = getEffectiveCategory(item);
      if (categoryFilter !== 'all' && cat !== categoryFilter) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        (item.skinName || '').toLowerCase().includes(q) ||
        item.sku.toLowerCase().includes(q) ||
        (item.description || '').toLowerCase().includes(q)
      );
    });
  }, [fruits, search, categoryFilter]);

  function openCreate() {
    setEditing(null);
    setName('');
    setFruitCategory('normal');
    setSkinName('');
    setImageUrl(null);
    setDefaultCostPrice('0');
    setSalePrice('0');
    setStockQuantity('0');
    setDescription('');
    setStatus('active');
    setError(null);
    setShowModal(true);
  }

  function openEdit(item: FruitProduct) {
    setEditing(item);
    setName(item.name);
    setFruitCategory(getEffectiveCategory(item));
    setSkinName(item.skinName || '');
    setImageUrl(item.imageUrl);
    setDefaultCostPrice(String(item.defaultCostPrice ?? 0));
    setSalePrice(String(item.salePrice));
    setStockQuantity(String(item.totalQuantity));
    setDescription(item.description || '');
    setStatus(item.status);
    setError(null);
    setShowModal(true);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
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
            imageUrl,
            defaultCostPrice: Number(defaultCostPrice),
            salePrice: Number(salePrice),
            targetStockQuantity: Number(stockQuantity),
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
            imageUrl,
            defaultCostPrice: Number(defaultCostPrice),
            salePrice: Number(salePrice),
            initialQuantity: Number(stockQuantity || 0),
            initialWarehouseId: warehouseId ? Number(warehouseId) : undefined,
            description: description.trim(),
            status,
          }),
        });
      }
      setShowModal(false);
      onRefresh();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Không thể lưu trái gốc.');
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
      onRefresh();
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-white/[0.06]">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center gap-2">
            <PackagePlus className="w-5 h-5 text-[#8B5CF6]" />
            <span>Nhập Trái Gốc</span>
          </h2>
          <p className="text-sm text-slate-400 mt-0.5">
            Quản lý danh sách trái gốc và trái mới khi game cập nhật. Tồn kho tự động đồng bộ theo mọi giao dịch nhập / bán và hiển thị ngay trong List Trái.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreate}
          className="px-4 py-2 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-sm font-semibold flex items-center gap-2 transition-colors w-fit whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span>Thêm trái gốc mới</span>
        </button>
      </div>

      {/* Search & Category Filter */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm theo tên trái, mã SP hoặc ghi chú..."
            className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-[#151B2B] border border-white/[0.08] text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#8B5CF6]"
          />
        </div>

        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value as 'all' | FruitCategory)}
          className="sm:w-56 px-3 py-2.5 rounded-xl bg-[#151B2B] border border-white/[0.08] text-sm text-white focus:outline-none focus:border-[#8B5CF6]"
        >
          <option value="all">Tất cả phân loại</option>
          <option value="normal">Trái thường</option>
          <option value="skin">Trái có skin</option>
          <option value="new_update">Trái mới cập nhật</option>
        </select>
      </div>

      {/* Base Fruits Table */}
      <div className="rounded-xl bg-[#151B2B] border border-white/[0.08] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-white/[0.06] text-xs font-medium text-slate-400">
                <th className="py-3 px-4">Trái</th>
                <th className="py-3 px-4">Phân loại</th>
                <th className="py-3 px-4 text-right">Giá nhập</th>
                <th className="py-3 px-4 text-right">Giá bán</th>
                <th className="py-3 px-4 text-right">Tồn kho</th>
                <th className="py-3 px-4">Ghi chú</th>
                <th className="py-3 px-4 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06] text-sm">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-400">
                    Đang tải danh sách trái gốc...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-400">
                    Chưa có trái nào phù hợp. Bấm &ldquo;Thêm trái gốc mới&rdquo; để nhập trái vào hệ thống.
                  </td>
                </tr>
              ) : (
                filtered.map((item) => {
                  const cat = getEffectiveCategory(item);
                  return (
                    <tr key={item.id} className="hover:bg-white/[0.02]">
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-3">
                          <ProductThumb
                            imageUrl={item.imageUrl}
                            name={item.name}
                            productType={item.productType}
                            size="sm"
                          />
                          <div>
                            <p className="font-medium text-white">
                              {item.productType === 'skin' && item.skinName
                                ? `${item.name} · ${item.skinName}`
                                : item.name}
                            </p>
                            <p className="font-mono text-[11px] text-slate-400">{item.sku}</p>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs">
                        <span
                          className={
                            cat === 'skin'
                              ? 'text-[#A78BFA]'
                              : cat === 'new_update'
                                ? 'text-emerald-400'
                                : 'text-[#60A5FA]'
                          }
                        >
                          {getCategoryLabel(cat)}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-300">
                        {formatVnd(item.defaultCostPrice)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-white">
                        {formatVnd(item.salePrice)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-bold text-white">
                        {formatNumber(item.totalQuantity)}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-400 max-w-xs truncate">
                        {item.description || '—'}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => openEdit(item)}
                            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10"
                            title="Sửa thông tin trái"
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeletingFruit(item)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-red-400 hover:bg-red-500/10"
                            title="Xóa trái"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm overflow-y-auto">
          <div className="w-full max-w-lg rounded-2xl bg-[#151B2B] border border-white/10 p-6 shadow-2xl my-8">
            <div className="flex items-center justify-between pb-3 border-b border-white/[0.06]">
              <h3 className="text-base font-bold text-white">
                {editing ? `Sửa thông tin: ${editing.name}` : 'Nhập trái gốc mới'}
              </h3>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSave} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Hình ảnh trái
                </label>
                <ImageDropzone
                  category="fruits"
                  value={imageUrl}
                  onChange={(url) => setImageUrl(url)}
                  label="Kéo thả hoặc chọn ảnh trái từ thiết bị"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Phân loại trong List Trái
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
                    Trạng thái hiển thị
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
                  placeholder="Ví dụ: Dragon, Kitsune, Yeti..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white focus:outline-none focus:border-[#8B5CF6]"
                />
              </div>

              {fruitCategory === 'skin' && (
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
                    Số lượng tồn kho
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    required
                    value={stockQuantity}
                    onChange={(e) => setStockQuantity(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white font-mono focus:outline-none focus:border-[#8B5CF6]"
                  />
                </div>
                {warehouses.length > 0 && (
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      Kho lưu trữ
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
                  placeholder="Ghi chú về trái gốc, bản cập nhật..."
                  className="w-full px-3.5 py-2 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white focus:outline-none focus:border-[#8B5CF6]"
                />
              </div>

              {error && <p className="text-xs text-red-400">{error}</p>}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-4 py-2 rounded-lg text-sm text-slate-300 bg-white/5 hover:bg-white/10"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-lg text-sm font-semibold text-white bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-50"
                >
                  {saving ? 'Đang lưu...' : editing ? 'Lưu cập nhật' : 'Lưu trái gốc'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmModal
        open={Boolean(deletingFruit)}
        title="Xác nhận xóa trái gốc"
        description={`Bạn chắc chắn muốn xóa "${deletingFruit?.name}" khỏi danh sách? Toàn bộ lịch sử giao dịch và bill cũ liên quan vẫn được bảo toàn.`}
        confirmLabel="Xóa trái"
        danger
        loading={deleting}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeletingFruit(null)}
      />
    </div>
  );
}
