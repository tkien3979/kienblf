import { useEffect, useState } from 'react';
import { Bell, History, Send, Settings } from 'lucide-react';
import { apiRequest, formatVnDateTime } from '../lib/api';
import type { AuditLogItem, AuthUser } from '../types/app';
import { UserNameDisplay } from './ui/VerifiedAdminBadge';

interface SettingsViewProps {
  refreshTrigger: number;
  onRefresh: () => void;
}

export function SettingsView({ refreshTrigger, onRefresh }: SettingsViewProps) {
  const [companyName, setCompanyName] = useState('KIENPLUS7979');
  const [companyNotice, setCompanyNotice] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsMsg, setSettingsMsg] = useState<string | null>(null);

  // Send Notification
  const [notifTitle, setNotifTitle] = useState('');
  const [notifBody, setNotifBody] = useState('');
  const [targetUserId, setTargetUserId] = useState<string>('');
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [sendingNotif, setSendingNotif] = useState(false);
  const [notifMsg, setNotifMsg] = useState<string | null>(null);

  const [logs, setLogs] = useState<AuditLogItem[]>([]);

  useEffect(() => {
    let active = true;
    Promise.all([
      apiRequest<{ settings: Record<string, string> }>('/api/settings'),
      apiRequest<{ users: AuthUser[] }>('/api/users'),
      apiRequest<{ logs: AuditLogItem[] }>('/api/audit-logs'),
    ]).then(([sRes, uRes, lRes]) => {
      if (!active) return;
      setCompanyName(sRes.settings.company_name || 'KIENPLUS7979');
      setCompanyNotice(sRes.settings.company_notice || '');
      setUsers(uRes.users.filter((u) => u.role !== 'admin'));
      setLogs(lRes.logs);
    });
    return () => {
      active = false;
    };
  }, [refreshTrigger]);

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setSavingSettings(true);
    setSettingsMsg(null);
    try {
      await apiRequest('/api/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          company_name: companyName.trim(),
          company_notice: companyNotice.trim(),
        }),
      });
      setSettingsMsg('Đã lưu cài đặt hệ thống.');
      onRefresh();
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleSendNotification(e: React.FormEvent) {
    e.preventDefault();
    setSendingNotif(true);
    setNotifMsg(null);
    try {
      await apiRequest('/api/notifications', {
        method: 'POST',
        body: JSON.stringify({
          title: notifTitle.trim(),
          body: notifBody.trim(),
          targetUserId: targetUserId ? Number(targetUserId) : null,
        }),
      });
      setNotifTitle('');
      setNotifBody('');
      setNotifMsg('Đã gửi thông báo tới nhân viên.');
      onRefresh();
    } finally {
      setSendingNotif(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="pb-4 border-b border-white/[0.06]">
        <h2 className="text-xl font-bold text-white flex items-center gap-2">
          <Settings className="w-5 h-5 text-[#8B5CF6]" />
          <span>Cài đặt hệ thống &amp; Thông báo</span>
        </h2>
        <p className="text-sm text-slate-400 mt-0.5">
          Quản lý cấu hình website KIENPLUS7979, gửi thông báo cho nhân viên và xem nhật ký hoạt động ADMIN.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Website Settings */}
        <form
          onSubmit={handleSaveSettings}
          className="rounded-xl bg-[#151B2B] border border-white/[0.08] p-5 space-y-4"
        >
          <h3 className="text-base font-semibold text-white">Cấu hình chung</h3>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Tên thương hiệu hiển thị
            </label>
            <input
              type="text"
              required
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white focus:outline-none focus:border-[#8B5CF6]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Thông điệp nội bộ
            </label>
            <input
              type="text"
              value={companyNotice}
              onChange={(e) => setCompanyNotice(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white focus:outline-none focus:border-[#8B5CF6]"
            />
          </div>
          {settingsMsg && <p className="text-xs text-emerald-400">{settingsMsg}</p>}
          <button
            type="submit"
            disabled={savingSettings}
            className="px-4 py-2 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-sm font-semibold disabled:opacity-50"
          >
            {savingSettings ? 'Đang lưu...' : 'Lưu cài đặt'}
          </button>
        </form>

        {/* Send Announcement */}
        <form
          onSubmit={handleSendNotification}
          className="rounded-xl bg-[#151B2B] border border-white/[0.08] p-5 space-y-4"
        >
          <h3 className="text-base font-semibold text-white flex items-center gap-2">
            <Bell className="w-4 h-4 text-[#3B82F6]" />
            <span>Gửi thông báo cho nhân viên</span>
          </h3>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Người nhận</label>
            <select
              value={targetUserId}
              onChange={(e) => setTargetUserId(e.target.value)}
              className="w-full px-3 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white focus:outline-none focus:border-[#8B5CF6]"
            >
              <option value="">Tất cả nhân viên</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.displayName} (@{u.username})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Tiêu đề</label>
            <input
              type="text"
              required
              value={notifTitle}
              onChange={(e) => setNotifTitle(e.target.value)}
              placeholder="Ví dụ: Cập nhật giá bán tuần mới"
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white focus:outline-none focus:border-[#8B5CF6]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Nội dung</label>
            <textarea
              rows={2}
              required
              value={notifBody}
              onChange={(e) => setNotifBody(e.target.value)}
              placeholder="Nội dung thông báo..."
              className="w-full px-3.5 py-2 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white focus:outline-none focus:border-[#8B5CF6]"
            />
          </div>
          {notifMsg && <p className="text-xs text-emerald-400">{notifMsg}</p>}
          <button
            type="submit"
            disabled={sendingNotif}
            className="px-4 py-2 rounded-lg bg-[#3B82F6] hover:bg-blue-500 text-white text-sm font-semibold inline-flex items-center gap-2 disabled:opacity-50"
          >
            <Send className="w-4 h-4" />
            <span>{sendingNotif ? 'Đang gửi...' : 'Gửi thông báo'}</span>
          </button>
        </form>
      </div>

      {/* Audit Logs */}
      <div className="rounded-xl bg-[#151B2B] border border-white/[0.08] overflow-hidden">
        <div className="px-5 py-4 border-b border-white/[0.06] flex items-center gap-2">
          <History className="w-4 h-4 text-[#8B5CF6]" />
          <h3 className="text-base font-semibold text-white">Nhật ký hoạt động quản trị (Audit Log)</h3>
        </div>
        <div className="overflow-x-auto max-h-96 overflow-y-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-white/[0.06] text-xs font-medium text-slate-400">
                <th className="py-2.5 px-4">Thời gian</th>
                <th className="py-2.5 px-4">Người thao tác</th>
                <th className="py-2.5 px-4">Hành động</th>
                <th className="py-2.5 px-4">Chi tiết</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06] text-xs">
              {logs.map((l) => (
                <tr key={l.id}>
                  <td className="py-2.5 px-4 text-slate-400 whitespace-nowrap">
                    {formatVnDateTime(l.createdAt)}
                  </td>
                  <td className="py-2.5 px-4 text-white font-medium">
                    <UserNameDisplay
                      name={l.actorName}
                      role={l.actorRole}
                      badgeClassName="w-3.5 h-3.5"
                    />
                  </td>
                  <td className="py-2.5 px-4 font-mono text-[#A78BFA]">{l.action}</td>
                  <td className="py-2.5 px-4 text-slate-300">{l.details}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
