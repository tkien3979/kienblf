import { useEffect, useState } from 'react';
import { Edit2, Eye, EyeOff, FolderPlus, Plus, Trash2, X } from 'lucide-react';
import { apiRequest, formatNumber, formatVnd } from '../lib/api';
import type { FruitCategory, FruitProduct, ProductStatus, ProductType } from '../types/app';
import { ConfirmModal } from './ui/ConfirmModal';
import { ImageDropzone } from './ui/ImageDropzone';
import { ProductThumb } from './ui/ProductThumb';

interface CatalogManagerViewProps {
  refreshTrigger: number;
  onRefresh: () => void;
}

function getEffectiveCategory(item: FruitProduct): FruitCategory {
  if (item.fruitCategory === 'skin' || item.fruitCategory === 'new_update' || item.fruitCategory === 'normal') {
    return item.fruitCategory;
  }
  return item.productType === 'skin' ? 'skin' : 'normal';
}

export function CatalogManagerView({ refreshTrigger, onRefresh }: CatalogManagerViewProps) {
  const [fruits, setFruits] = useState<FruitProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<FruitProduct | null>(null);
  const [deletingFruit, setDeletingFruit] = useState<FruitProduct | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Form states
  const [name, setName] = useState('');
  const [fruitCategory, setFruitCategory] = useState<FruitCategory>('normal');
  const [baseFruitId, setBaseFruitId] = useState<number | ''>('');
  const [skinName, setSkinName] = useState('');
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [defaultCostPrice, setDefaultCostPrice] = useState('0');
  const [salePrice, setSalePrice] = useState('0');
  const [description, setDescription] = useState('');
  const [status, setStatus] = useState<ProductStatus>('active');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    apiRequest<{ fruits: FruitProduct[] }>('/api/fruits')
      .then((res) => {
        if (active) setFruits(res.fruits);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [refreshTrigger]);

  const normalFruits = fruits.filter((f) => f.productType === 'normal');

  function openCreate() {
    setEditing(null);
    setName('');
    setFruitCategory('normal');
    setBaseFruitId('');
    setSkinName('');
    setImageUrl(null);
    setDefaultCostPrice('0');
    setSalePrice('0');
    setDescription('');
    setStatus('active');
    setError(null);
    setShowModal(true);
  }

  function openEdit(item: FruitProduct) {
    setEditing(item);
    setName(item.name);
    setFruitCategory(getEffectiveCategory(item));
    setBaseFruitId(item.baseFruitId ?? '');
    setSkinName(item.skinName || '');
    setImageUrl(item.imageUrl);
    setDefaultCostPrice(String(item.defaultCostPrice ?? 0));
    setSalePrice(String(item.salePrice));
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
      const productType: ProductType = fruitCategory === 'skin' ? 'skin' : 'normal';
      const payload = {
        name: name.trim(),
        fruitCategory,
        productType,
        baseFruitId: productType === 'skin' && baseFruitId ? Number(baseFruitId) : null,
        skinName: productType === 'skin' ? skinName.trim() : null,
        imageUrl,
        defaultCostPrice: Number(defaultCostPrice),
        salePrice: Number(salePrice),
        description: description.trim(),
        status,
      };

      if (editing) {
        await apiRequest(`/api/fruits/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
      } else {
        await apiRequest('/api/fruits', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      }

      setShowModal(false);
      onRefresh();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Không thể lưu sản phẩm.');
    } finally {
      setSaving(false);
    }
  }

  async function toggleStatus(item: FruitProduct) {
    const nextStatus: ProductStatus = item.status === 'active' ? 'hidden' : 'active';
    await apiRequest(`/api/fruits/${item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: nextStatus }),
    });
    onRefresh();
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
            <FolderPlus className="w-5 h-5 text-[#8B5CF6]" />
            <span>Quản lý danh mục trái &amp; Skin</span>
          </h2>
          <p className="text-sm text-slate-400 mt-0.5">
            ADMIN tự upload ảnh thật từ máy tính hoặc điện thoại, thêm trái mới, Skin mới và quản lý giá niêm yết.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreate}
          className="px-4 py-2 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-sm font-semibold flex items-center gap-2 transition-colors w-fit whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span>Thêm sản phẩm mới</span>
        </button>
      </div>

      <div className="rounded-xl bg-[#151B2B] border border-white/[0.08] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-white/[0.06] text-xs font-medium text-slate-400">
                <th className="py-3 px-4">Sản phẩm</th>
                <th className="py-3 px-4">Loại</th>
                <th className="py-3 px-4">Mã SP</th>
                <th className="py-3 px-4 text-right">Giá nhập</th>
                <th className="py-3 px-4 text-right">Giá bán</th>
                <th className="py-3 px-4 text-right">Tồn kho</th>
                <th className="py-3 px-4">Trạng thái</th>
                <th className="py-3 px-4 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06] text-sm">
              {loading ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-400">
                    Đang tải danh mục...
                  </td>
                </tr>
              ) : fruits.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-400">
                    Chưa có sản phẩm nào. Nhấn &ldquo;Thêm sản phẩm mới&rdquo; để upload ảnh và tạo trái/Skin đầu tiên.
                  </td>
                </tr>
              ) : (
                fruits.map((item) => (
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
                          {item.baseFruitName && (
                            <p className="text-xs text-slate-400">Trái gốc: {item.baseFruitName}</p>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs">
                      {(() => {
                        const cat = getEffectiveCategory(item);
                        return (
                          <span
                            className={
                              cat === 'skin'
                                ? 'text-[#A78BFA]'
                                : cat === 'new_update'
                                  ? 'text-emerald-400'
                                  : 'text-[#60A5FA]'
                            }
                          >
                            {cat === 'skin'
                              ? 'Trái có skin'
                              : cat === 'new_update'
                                ? 'Trái mới cập nhật'
                                : 'Trái thường'}
                          </span>
                        );
                      })()}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-400">{item.sku}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-300">
                      {formatVnd(item.defaultCostPrice)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-white font-medium">
                      {formatVnd(item.salePrice)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-white">
                      {formatNumber(item.totalQuantity)}
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <span className={item.status === 'active' ? 'text-emerald-400' : 'text-red-400'}>
                        {item.status === 'active' ? 'Đang kinh doanh' : 'Đang ẩn'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEdit(item)}
                          className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10"
                          title="Chỉnh sửa"
                        >
                          <Edit2 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void toggleStatus(item)}
                          className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10"
                          title={item.status === 'active' ? 'Ẩn sản phẩm' : 'Khôi phục sản phẩm'}
                        >
                          {item.status === 'active' ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeletingFruit(item)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-red-400 hover:bg-red-500/10"
                          title="Xóa sản phẩm"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add/Edit Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm overflow-y-auto">
          <div className="w-full max-w-lg rounded-2xl bg-[#151B2B] border border-white/10 p-6 shadow-2xl my-8">
            <div className="flex items-center justify-between pb-3 border-b border-white/[0.06]">
              <h3 className="text-base font-bold text-white">
                {editing ? `Cập nhật: ${editing.name}` : 'Thêm sản phẩm mới vào danh mục'}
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
                  Ảnh sản phẩm (PNG, JPG, JPEG, WEBP)
                </label>
                <ImageDropzone
                  category="fruits"
                  value={imageUrl}
                  onChange={(url) => setImageUrl(url)}
                  label="Kéo thả ảnh trái / Skin hoặc chọn từ máy"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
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

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Trạng thái kinh doanh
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
                  {fruitCategory === 'skin' ? 'Tên trái / Tên chính' : 'Tên trái'}
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ví dụ: Dragon, Kitsune, Leopard..."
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
                      Trái gốc (tùy chọn)
                    </label>
                    <select
                      value={baseFruitId}
                      onChange={(e) =>
                        setBaseFruitId(e.target.value ? Number(e.target.value) : '')
                      }
                      className="w-full px-3 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white focus:outline-none focus:border-[#8B5CF6]"
                    >
                      <option value="">-- Không chọn --</option>
                      {normalFruits.map((nf) => (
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
                    Giá nhập mặc định (VNĐ)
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
                    Giá bán niêm yết (VNĐ)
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

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Mô tả</label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Ghi chú phân loại, độ hiếm..."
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
                  {saving ? 'Đang lưu...' : editing ? 'Lưu thay đổi' : 'Lưu sản phẩm'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmModal
        open={Boolean(deletingFruit)}
        title="Xác nhận xóa sản phẩm"
        description={`Bạn có chắc muốn xóa "${deletingFruit?.name}"? Toàn bộ lịch sử giao dịch và bill cũ vẫn được bảo toàn.`}
        confirmLabel="Xóa sản phẩm"
        danger
        loading={deleting}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeletingFruit(null)}
      />
    </div>
  );
}
