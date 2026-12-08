import { useEffect, useState } from 'react';
import { KeyRound, Lock, Plus, Shield, Unlock, UserCog, X } from 'lucide-react';
import { apiRequest, formatNumber, formatVnDateTime } from '../lib/api';
import type { AuthUser, Warehouse } from '../types/app';
import { ConfirmModal } from './ui/ConfirmModal';
import { ImageDropzone } from './ui/ImageDropzone';
import { UserNameDisplay } from './ui/VerifiedAdminBadge';

interface StaffRow extends AuthUser {
  transactionCount?: number;
  messageCount?: number;
}

interface StaffManagerViewProps {
  refreshTrigger: number;
  onRefresh: () => void;
}

export function StaffManagerView({ refreshTrigger, onRefresh }: StaffManagerViewProps) {
  const [users, setUsers] = useState<StaffRow[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [loading, setLoading] = useState(true);

  // Create Staff Modal
  const [showCreate, setShowCreate] = useState(false);
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [createWarehouse, setCreateWarehouse] = useState(true);
  const [warehouseName, setWarehouseName] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  // Edit / Assign Warehouse / Reset Password
  const [editingUser, setEditingUser] = useState<StaffRow | null>(null);
  const [editDisplayName, setEditDisplayName] = useState('');
  const [assignWarehouseId, setAssignWarehouseId] = useState<string>('');

  const [resetUser, setResetUser] = useState<StaffRow | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [resetError, setResetError] = useState<string | null>(null);

  const [lockTarget, setLockTarget] = useState<StaffRow | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([
      apiRequest<{ users: StaffRow[] }>('/api/users'),
      apiRequest<{ warehouses: Warehouse[] }>('/api/warehouses'),
    ])
      .then(([uRes, wRes]) => {
        if (!active) return;
        setUsers(uRes.users);
        setWarehouses(wRes.warehouses);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [refreshTrigger]);

  async function handleCreateStaff(e: React.FormEvent) {
    e.preventDefault();
    setCreateError(null);
    setCreating(true);
    try {
      await apiRequest('/api/users', {
        method: 'POST',
        body: JSON.stringify({
          username: username.trim(),
          displayName: displayName.trim(),
          password,
          avatarUrl,
          createWarehouse,
          warehouseName: warehouseName.trim() || `Kho ${displayName.trim()}`,
        }),
      });
      setShowCreate(false);
      setUsername('');
      setDisplayName('');
      setPassword('');
      setAvatarUrl(null);
      setWarehouseName('');
      onRefresh();
    } catch (err: unknown) {
      setCreateError(err instanceof Error ? err.message : 'Không thể tạo nhân viên.');
    } finally {
      setCreating(false);
    }
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editingUser) return;
    await apiRequest(`/api/users/${editingUser.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        displayName: editDisplayName.trim(),
        ...(assignWarehouseId ? { assignWarehouseId: Number(assignWarehouseId) } : {}),
      }),
    });
    setEditingUser(null);
    onRefresh();
  }

  async function handleResetPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!resetUser) return;
    setResetError(null);
    try {
      await apiRequest(`/api/users/${resetUser.id}/reset-password`, {
        method: 'POST',
        body: JSON.stringify({ newPassword }),
      });
      setResetUser(null);
      setNewPassword('');
    } catch (err: unknown) {
      setResetError(err instanceof Error ? err.message : 'Không thể đổi mật khẩu.');
    }
  }

  async function handleConfirmLockToggle() {
    if (!lockTarget) return;
    const nextStatus = lockTarget.status === 'active' ? 'locked' : 'active';
    await apiRequest(`/api/users/${lockTarget.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: nextStatus }),
    });
    setLockTarget(null);
    onRefresh();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-white/[0.06]">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center gap-2">
            <UserCog className="w-5 h-5 text-[#8B5CF6]" />
            <span>Quản lý nhân viên &amp; Phân quyền</span>
          </h2>
          <p className="text-sm text-slate-400 mt-0.5">
            Hệ thống chỉ có duy nhất 1 tài khoản ADMIN. Tạo, cấp kho, đổi mật khẩu hoặc khóa tài khoản nhân viên.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowCreate(true)}
          className="px-4 py-2 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-sm font-semibold flex items-center gap-2 transition-colors w-fit whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span>Tạo tài khoản nhân viên</span>
        </button>
      </div>

      <div className="rounded-xl bg-[#151B2B] border border-white/[0.08] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-white/[0.06] text-xs font-medium text-slate-400">
                <th className="py-3 px-4">Nhân sự</th>
                <th className="py-3 px-4">Tên đăng nhập</th>
                <th className="py-3 px-4">Vai trò</th>
                <th className="py-3 px-4">Kho sở hữu</th>
                <th className="py-3 px-4 text-right">Hoạt động</th>
                <th className="py-3 px-4">Trạng thái</th>
                <th className="py-3 px-4">Ngày tạo</th>
                <th className="py-3 px-4 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06] text-sm">
              {loading ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-400">
                    Đang tải danh sách nhân viên...
                  </td>
                </tr>
              ) : (
                users.map((u) => (
                  <tr key={u.id} className="hover:bg-white/[0.02]">
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-lg bg-[#0B0F19] border border-white/10 flex items-center justify-center text-xs font-bold text-[#8B5CF6] overflow-hidden shrink-0">
                          {u.avatarUrl ? (
                            <img
                              src={u.avatarUrl}
                              alt={u.displayName}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            u.displayName.slice(0, 1).toUpperCase()
                          )}
                        </div>
                        <span className="font-medium text-white">
                          <UserNameDisplay
                            name={u.displayName}
                            role={u.role}
                            badgeClassName="w-4 h-4"
                          />
                        </span>
                      </div>
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-300">@{u.username}</td>
                    <td className="py-3 px-4 text-xs">
                      {u.role === 'admin' ? (
                        <span className="text-[#A78BFA] font-semibold inline-flex items-center gap-1">
                          <Shield className="w-3.5 h-3.5" /> ADMIN
                        </span>
                      ) : (
                        <span className="text-slate-300">Nhân viên</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-300">
                      {u.warehouseName || <span className="text-slate-500">Chưa gán kho</span>}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs text-slate-400 tabular-nums">
                      {formatNumber(u.transactionCount)} GD · {formatNumber(u.messageCount)} tin
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <span className={u.status === 'active' ? 'text-emerald-400' : 'text-red-400'}>
                        {u.status === 'active' ? 'Hoạt động' : 'Đã khóa'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-400 whitespace-nowrap">
                      {formatVnDateTime(u.createdAt)}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingUser(u);
                            setEditDisplayName(u.displayName);
                            setAssignWarehouseId(u.warehouseId ? String(u.warehouseId) : '');
                          }}
                          className="text-xs text-[#3B82F6] hover:text-blue-400 whitespace-nowrap"
                        >
                          Sửa / Gán kho
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setResetUser(u);
                            setNewPassword('');
                            setResetError(null);
                          }}
                          className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10"
                          title="Đổi mật khẩu"
                        >
                          <KeyRound className="w-4 h-4" />
                        </button>
                        {u.role !== 'admin' && (
                          <button
                            type="button"
                            onClick={() => setLockTarget(u)}
                            className={`p-1.5 rounded-lg hover:bg-white/10 ${
                              u.status === 'active' ? 'text-red-400' : 'text-emerald-400'
                            }`}
                            title={u.status === 'active' ? 'Khóa tài khoản' : 'Mở khóa tài khoản'}
                          >
                            {u.status === 'active' ? (
                              <Lock className="w-4 h-4" />
                            ) : (
                              <Unlock className="w-4 h-4" />
                            )}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create Staff Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm overflow-y-auto">
          <div className="w-full max-w-md rounded-2xl bg-[#151B2B] border border-white/10 p-6 shadow-2xl my-8">
            <div className="flex items-center justify-between pb-3 border-b border-white/[0.06]">
              <h3 className="text-base font-bold text-white">Tạo tài khoản nhân viên mới</h3>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateStaff} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Ảnh đại diện (tùy chọn)
                </label>
                <ImageDropzone
                  category="avatars"
                  value={avatarUrl}
                  onChange={(url) => setAvatarUrl(url)}
                  label="Tải ảnh đại diện"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Tên hiển thị
                </label>
                <input
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Ví dụ: Nhân viên A"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white focus:outline-none focus:border-[#8B5CF6]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Tên đăng nhập
                </label>
                <input
                  type="text"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="nhanvien_a"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white font-mono focus:outline-none focus:border-[#8B5CF6]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Mật khẩu (tối thiểu 6 ký tự)
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Nhập mật khẩu đăng nhập"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white focus:outline-none focus:border-[#8B5CF6]"
                />
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={createWarehouse}
                  onChange={(e) => setCreateWarehouse(e.target.checked)}
                  className="rounded border-white/20 bg-[#0B0F19]"
                />
                <span>Tự động tạo kho riêng cho nhân viên này</span>
              </label>

              {createWarehouse && (
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Tên kho riêng
                  </label>
                  <input
                    type="text"
                    value={warehouseName}
                    onChange={(e) => setWarehouseName(e.target.value)}
                    placeholder={displayName ? `Kho ${displayName}` : 'Kho Nhân viên A'}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white focus:outline-none focus:border-[#8B5CF6]"
                  />
                </div>
              )}

              {createError && <p className="text-xs text-red-400">{createError}</p>}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="px-4 py-2 rounded-lg text-sm text-slate-300 bg-white/5 hover:bg-white/10"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="px-4 py-2 rounded-lg text-sm font-semibold text-white bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-50"
                >
                  {creating ? 'Đang tạo...' : 'Tạo nhân viên'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Staff Modal */}
      {editingUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl bg-[#151B2B] border border-white/10 p-6 shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-white/[0.06]">
              <h3 className="text-base font-bold text-white">
                Cập nhật tài khoản @{editingUser.username}
              </h3>
              <button
                type="button"
                onClick={() => setEditingUser(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveEdit} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Tên hiển thị
                </label>
                <input
                  type="text"
                  required
                  value={editDisplayName}
                  onChange={(e) => setEditDisplayName(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white focus:outline-none focus:border-[#8B5CF6]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Gán kho sở hữu
                </label>
                <select
                  value={assignWarehouseId}
                  onChange={(e) => setAssignWarehouseId(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white focus:outline-none focus:border-[#8B5CF6]"
                >
                  <option value="">-- Giữ nguyên --</option>
                  {warehouses.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} (Hiện tại: {w.ownerDisplayName})
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingUser(null)}
                  className="px-4 py-2 rounded-lg text-sm text-slate-300 bg-white/5 hover:bg-white/10"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg text-sm font-semibold text-white bg-[#8B5CF6] hover:bg-[#7C3AED]"
                >
                  Lưu thay đổi
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reset Password Modal */}
      {resetUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-2xl bg-[#151B2B] border border-white/10 p-6 shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-white/[0.06]">
              <h3 className="text-base font-bold text-white">
                Đổi mật khẩu @{resetUser.username}
              </h3>
              <button
                type="button"
                onClick={() => setResetUser(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleResetPassword} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Mật khẩu mới (tối thiểu 6 ký tự)
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white focus:outline-none focus:border-[#8B5CF6]"
                />
              </div>
              {resetError && <p className="text-xs text-red-400">{resetError}</p>}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setResetUser(null)}
                  className="px-4 py-2 rounded-lg text-sm text-slate-300 bg-white/5 hover:bg-white/10"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg text-sm font-semibold text-white bg-[#8B5CF6] hover:bg-[#7C3AED]"
                >
                  Cập nhật mật khẩu
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmModal
        open={Boolean(lockTarget)}
        title={lockTarget?.status === 'active' ? 'Khóa tài khoản nhân viên' : 'Mở khóa tài khoản'}
        description={
          lockTarget?.status === 'active'
            ? `Nhân viên "${lockTarget?.displayName}" sẽ bị ngắt quyền truy cập và không thể đăng nhập.`
            : `Khôi phục quyền truy cập cho "${lockTarget?.displayName}".`
        }
        danger={lockTarget?.status === 'active'}
        confirmLabel={lockTarget?.status === 'active' ? 'Khóa tài khoản' : 'Mở khóa'}
        onConfirm={() => void handleConfirmLockToggle()}
        onCancel={() => setLockTarget(null)}
      />
    </div>
  );
}
