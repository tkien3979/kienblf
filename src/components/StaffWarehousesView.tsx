import { useEffect, useMemo, useState } from 'react';
import { Plus, Search, Warehouse as WarehouseIcon, X } from 'lucide-react';
import { apiRequest, formatNumber, formatVnd } from '../lib/api';
import type { AuthUser, Warehouse, WarehouseStockItem } from '../types/app';
import { ProductThumb } from './ui/ProductThumb';
import { UserNameDisplay } from './ui/VerifiedAdminBadge';

interface StaffWarehousesViewProps {
  user: AuthUser;
  refreshTrigger: number;
  onRefresh: () => void;
}

export function StaffWarehousesView({
  user,
  refreshTrigger,
  onRefresh,
}: StaffWarehousesViewProps) {
  const isAdmin = user.role === 'admin';
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [stockItems, setStockItems] = useState<WarehouseStockItem[]>([]);
  const [stockTab, setStockTab] = useState<'normal' | 'skin'>('normal');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  // Create warehouse modal (ADMIN only)
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [staffList, setStaffList] = useState<AuthUser[]>([]);
  const [newWhName, setNewWhName] = useState('');
  const [newWhOwnerId, setNewWhOwnerId] = useState<number>(user.id);
  const [newWhDesc, setNewWhDesc] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    let active = true;
    apiRequest<{ warehouses: Warehouse[] }>('/api/warehouses')
      .then((res) => {
        if (!active) return;
        setWarehouses(res.warehouses);
        if (res.warehouses.length > 0) {
          setSelectedId((prev) =>
            prev && res.warehouses.some((w) => w.id === prev) ? prev : res.warehouses[0].id
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    if (isAdmin) {
      apiRequest<{ users: AuthUser[] }>('/api/users').then((res) => {
        if (active) setStaffList(res.users);
      });
    }
    return () => {
      active = false;
    };
  }, [isAdmin, refreshTrigger]);

  useEffect(() => {
    if (!selectedId) {
      setStockItems([]);
      return;
    }
    let active = true;
    apiRequest<{ items: WarehouseStockItem[] }>(`/api/warehouses/${selectedId}/stock`).then(
      (res) => {
        if (active) setStockItems(res.items);
      }
    );
    return () => {
      active = false;
    };
  }, [selectedId, refreshTrigger]);

  const selectedWh = warehouses.find((w) => w.id === selectedId) || null;

  const displayedItems = useMemo(() => {
    return stockItems.filter((item) => {
      if (item.productType !== stockTab) return false;
      if (!search.trim()) return true;
      const q = search.trim().toLowerCase();
      return (
        item.fruitName.toLowerCase().includes(q) ||
        item.sku.toLowerCase().includes(q) ||
        (item.skinName && item.skinName.toLowerCase().includes(q))
      );
    });
  }, [stockItems, stockTab, search]);

  async function handleCreateWarehouse(e: React.FormEvent) {
    e.preventDefault();
    setCreateError(null);
    setCreating(true);
    try {
      const res = await apiRequest<{ id: number }>('/api/warehouses', {
        method: 'POST',
        body: JSON.stringify({
          name: newWhName.trim(),
          ownerUserId: newWhOwnerId,
          description: newWhDesc.trim(),
        }),
      });
      setShowCreateModal(false);
      setNewWhName('');
      setNewWhDesc('');
      setSelectedId(res.id);
      onRefresh();
    } catch (err: unknown) {
      setCreateError(err instanceof Error ? err.message : 'Không thể tạo kho mới.');
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-white/[0.06]">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center gap-2">
            <WarehouseIcon className="w-5 h-5 text-[#3B82F6]" />
            <span>Kho Nhân viên</span>
          </h2>
          <p className="text-sm text-slate-400 mt-0.5">
            Theo dõi tồn kho riêng của từng nhân viên, tách biệt Trái thường và Skin trái.
          </p>
        </div>

        {isAdmin && (
          <button
            type="button"
            onClick={() => setShowCreateModal(true)}
            className="px-4 py-2 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-sm font-semibold flex items-center gap-2 transition-colors w-fit whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>Tạo kho mới</span>
          </button>
        )}
      </div>

      {/* Warehouse Switcher Grid */}
      {loading ? (
        <p className="text-sm text-slate-400">Đang tải danh sách kho...</p>
      ) : warehouses.length === 0 ? (
        <div className="rounded-xl bg-[#151B2B] border border-white/[0.08] p-10 text-center text-slate-400 text-sm">
          Chưa có kho nhân viên nào được tạo.
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {warehouses.map((wh) => {
              const active = wh.id === selectedId;
              return (
                <button
                  key={wh.id}
                  type="button"
                  onClick={() => setSelectedId(wh.id)}
                  className={`text-left rounded-xl p-4 border transition-colors ${
                    active
                      ? 'bg-[#151B2B] border-[#8B5CF6] shadow-lg shadow-[#8B5CF6]/10'
                      : 'bg-[#151B2B]/70 border-white/[0.08] hover:border-white/20'
                  }`}
                >
                  <p className="text-sm font-semibold text-white truncate">{wh.name}</p>
                  <p className="text-xs text-slate-400 mt-0.5 flex items-center gap-1">
                    <span className="shrink-0">Chủ kho:</span>
                    <UserNameDisplay
                      name={wh.ownerDisplayName}
                      role={wh.ownerRole}
                      badgeClassName="w-3.5 h-3.5"
                    />
                  </p>
                  <div className="mt-3 pt-2.5 border-t border-white/[0.06] flex items-center justify-between text-xs font-mono tabular-nums">
                    <span className="text-white font-semibold">
                      {formatNumber(wh.totalQuantity)} trái
                    </span>
                    <span className="text-slate-400">
                      {wh.normalQuantity}T / {wh.skinQuantity}S
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {selectedWh && (
            <div className="rounded-xl bg-[#151B2B] border border-white/[0.08] p-5 space-y-5">
              {/* Selected Warehouse Details */}
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-white/[0.06]">
                <div>
                  <h3 className="text-lg font-bold text-white">{selectedWh.name}</h3>
                  <p className="text-xs text-slate-400 mt-0.5 flex items-center gap-1 flex-wrap">
                    <span>Chủ sở hữu:</span>
                    <UserNameDisplay
                      name={selectedWh.ownerDisplayName}
                      role={selectedWh.ownerRole}
                      className="text-slate-200"
                      badgeClassName="w-3.5 h-3.5"
                    />
                    {selectedWh.description ? <span>· {selectedWh.description}</span> : null}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-6 font-mono text-xs tabular-nums">
                  <div>
                    <span className="text-slate-400 block">Tổng số lượng</span>
                    <span className="text-base font-bold text-white">
                      {formatNumber(selectedWh.totalQuantity)}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block">Trái thường</span>
                    <span className="text-base font-bold text-[#3B82F6]">
                      {formatNumber(selectedWh.normalQuantity)}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block">Skin trái</span>
                    <span className="text-base font-bold text-[#8B5CF6]">
                      {formatNumber(selectedWh.skinQuantity)}
                    </span>
                  </div>
                  {isAdmin && (
                    <div>
                      <span className="text-slate-400 block">Vốn tồn kho</span>
                      <span className="text-base font-bold text-emerald-400">
                        {formatVnd(selectedWh.totalInventoryValue)}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Strictly Separated Tabs: TRÁI THƯỜNG | SKIN TRÁI */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-1 p-1 bg-[#0B0F19] border border-white/[0.08] rounded-xl w-fit">
                  <button
                    type="button"
                    onClick={() => setStockTab('normal')}
                    className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                      stockTab === 'normal'
                        ? 'bg-[#3B82F6] text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    TRÁI THƯỜNG ({selectedWh.normalQuantity})
                  </button>
                  <button
                    type="button"
                    onClick={() => setStockTab('skin')}
                    className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                      stockTab === 'skin'
                        ? 'bg-[#8B5CF6] text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    SKIN TRÁI ({selectedWh.skinQuantity})
                  </button>
                </div>

                <div className="relative w-full sm:w-64">
                  <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Lọc trong kho này..."
                    className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#0B0F19] border border-white/[0.08] text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#8B5CF6]"
                  />
                </div>
              </div>

              {displayedItems.length === 0 ? (
                <div className="py-10 text-center text-sm text-slate-400">
                  Kho này hiện chưa có {stockTab === 'normal' ? 'Trái thường' : 'Skin trái'} nào.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                  {displayedItems.map((item) => (
                    <div
                      key={item.fruitId}
                      className="rounded-xl bg-[#0B0F19] border border-white/[0.08] p-3.5 flex flex-col gap-3"
                    >
                      <ProductThumb
                        imageUrl={item.imageUrl}
                        name={item.fruitName}
                        productType={item.productType}
                        size="lg"
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-white truncate">
                          {item.productType === 'skin' && item.skinName
                            ? `${item.fruitName} · ${item.skinName}`
                            : item.fruitName}
                        </p>
                        <p className="text-xs text-slate-400 font-mono mt-0.5">{item.sku}</p>
                      </div>
                      <div className="mt-auto pt-2.5 border-t border-white/[0.06] flex items-center justify-between font-mono text-xs tabular-nums">
                        <span className="text-slate-300">
                          Tồn: <strong className="text-white">{formatNumber(item.quantity)}</strong>
                        </span>
                        <span className="text-[#3B82F6] font-semibold">
                          {formatVnd(item.salePrice)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* Create Warehouse Modal */}
      {showCreateModal && isAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl bg-[#151B2B] border border-white/10 p-6 shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-white/[0.06]">
              <h3 className="text-base font-bold text-white">Tạo kho nhân viên mới</h3>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateWarehouse} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Tên kho</label>
                <input
                  type="text"
                  required
                  value={newWhName}
                  onChange={(e) => setNewWhName(e.target.value)}
                  placeholder="Ví dụ: Kho Nhân viên A"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white focus:outline-none focus:border-[#8B5CF6]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Chủ sở hữu kho
                </label>
                <select
                  value={newWhOwnerId}
                  onChange={(e) => setNewWhOwnerId(Number(e.target.value))}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white focus:outline-none focus:border-[#8B5CF6]"
                >
                  {staffList.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.displayName} (@{u.username})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">Mô tả</label>
                <input
                  type="text"
                  value={newWhDesc}
                  onChange={(e) => setNewWhDesc(e.target.value)}
                  placeholder="Ghi chú kho..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white focus:outline-none focus:border-[#8B5CF6]"
                />
              </div>
              {createError && <p className="text-xs text-red-400">{createError}</p>}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 rounded-lg text-sm text-slate-300 bg-white/5 hover:bg-white/10"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="px-4 py-2 rounded-lg text-sm font-semibold text-white bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-50"
                >
                  {creating ? 'Đang tạo...' : 'Tạo kho'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
