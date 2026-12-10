import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  BarChart3,
  Bell,
  Boxes,
  FileImage,
  Flame,
  FolderPlus,
  Grid2X2,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  PackagePlus,
  Settings,
  ShieldCheck,
  Sparkles,
  UserCog,
  Warehouse as WarehouseIcon,
  X,
} from 'lucide-react';
import { apiRequest, formatVnDateTime, getAuthToken, setAuthToken } from './lib/api';
import type { AuthUser, ChatMessage, ChatRoom, NotificationItem } from './types/app';
import { LoginView } from './components/LoginView';
import { DashboardView } from './components/DashboardView';
import { MasterWarehouseView } from './components/MasterWarehouseView';
import { StaffWarehousesView } from './components/StaffWarehousesView';
import { ProductTypeListView } from './components/ProductTypeListView';
import { FruitListView } from './components/FruitListView';
import { BaseFruitsView } from './components/BaseFruitsView';
import { CatalogManagerView } from './components/CatalogManagerView';
import { TransactionsView } from './components/TransactionsView';
import { BillsView } from './components/BillsView';
import { RevenueAnalyticsView } from './components/RevenueAnalyticsView';
import { ChatView } from './components/ChatView';
import { StaffManagerView } from './components/StaffManagerView';
import { SettingsView } from './components/SettingsView';
import { UserNameDisplay } from './components/ui/VerifiedAdminBadge';

interface NavItem {
  id: string;
  label: string;
  icon: typeof LayoutDashboard;
  adminOnly?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'fruit-list', label: 'List Trái', icon: Grid2X2 },
  { id: 'master-warehouse', label: 'Kho Tổng', icon: Boxes },
  { id: 'staff-warehouses', label: 'Kho Nhân viên', icon: WarehouseIcon },
  { id: 'normal-fruits', label: 'Trái thường', icon: Flame },
  { id: 'skin-fruits', label: 'Skin trái', icon: Sparkles },
  { id: 'base-fruits', label: 'Nhập Trái Gốc', icon: PackagePlus, adminOnly: true },
  { id: 'catalog', label: 'Quản lý danh mục', icon: FolderPlus, adminOnly: true },
  { id: 'transactions', label: 'Giao dịch', icon: ArrowLeftRight, adminOnly: true },
  { id: 'bills', label: 'Bill giao dịch', icon: FileImage, adminOnly: true },
  { id: 'revenue', label: 'Doanh thu', icon: BarChart3, adminOnly: true },
  { id: 'chat', label: 'Chat nội bộ', icon: MessageSquare },
  { id: 'staff', label: 'Nhân viên', icon: UserCog, adminOnly: true },
  { id: 'settings', label: 'Cài đặt', icon: Settings, adminOnly: true },
];

export default function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [activePage, setActivePage] = useState<string>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [showNotifPanel, setShowNotifPanel] = useState(false);
  const [unreadChatCount, setUnreadChatCount] = useState(0);
  const [refreshTrigger, setRefreshTrigger] = useState(0);

  const [incomingChatMsg, setIncomingChatMsg] = useState<ChatMessage | null>(null);
  const [deletedChatMsgId, setDeletedChatMsgId] = useState<number | null>(null);
  const [companyName, setCompanyName] = useState('KIENPLUS7979');
  const wsRef = useRef<WebSocket | null>(null);

  function triggerRefresh() {
    setRefreshTrigger((n) => n + 1);
  }

  async function refreshNotificationsAndUnread() {
    try {
      const [nRes, rRes, sRes] = await Promise.all([
        apiRequest<{ notifications: NotificationItem[] }>('/api/notifications'),
        apiRequest<{ rooms: ChatRoom[] }>('/api/chat/rooms'),
        apiRequest<{ settings: Record<string, string> }>('/api/settings'),
      ]);
      setNotifications(nRes.notifications);
      setUnreadChatCount(
        rRes.rooms.reduce((sum, r) => sum + Number(r.unreadCount || 0), 0)
      );
      if (sRes.settings.company_name) {
        setCompanyName(sRes.settings.company_name);
      }
    } catch {
      // ignore if logged out
    }
  }

  useEffect(() => {
    if (!user) return;
    void refreshNotificationsAndUnread();

    const token = getAuthToken();
    if (!token) return;

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${proto}//${window.location.host}/ws?token=${encodeURIComponent(token)}`;
    let closedByUser = false;
    let reconnectTimer: number | null = null;

    function connectWs() {
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onmessage = (evt) => {
        try {
          const parsed = JSON.parse(evt.data) as { event: string; payload: unknown };
          if (parsed.event === 'chat:message') {
            const msg = parsed.payload as ChatMessage;
            setIncomingChatMsg(msg);
            if (msg.senderId !== user?.id) {
              void refreshNotificationsAndUnread();
            }
          } else if (parsed.event === 'chat:deleted') {
            const del = parsed.payload as { id: number };
            setDeletedChatMsgId(del.id);
          } else if (
            parsed.event === 'notification:new' ||
            parsed.event === 'catalog:updated' ||
            parsed.event === 'inventory:updated'
          ) {
            void refreshNotificationsAndUnread();
            triggerRefresh();
          }
        } catch {
          // ignore malformed event
        }
      };

      ws.onclose = () => {
        if (!closedByUser) {
          reconnectTimer = window.setTimeout(connectWs, 3000);
        }
      };
    }

    connectWs();

    return () => {
      closedByUser = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [user]);

  function handleLogout() {
    wsRef.current?.close();
    setAuthToken(null);
    setUser(null);
    setActivePage('dashboard');
    setNotifications([]);
    setUnreadChatCount(0);
  }

  async function handleMarkAllNotifsRead() {
    await apiRequest('/api/notifications/read-all', { method: 'POST' });
    setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
  }

  if (!user) {
    return <LoginView onAuthenticated={(u) => setUser(u)} />;
  }

  const isAdmin = user.role === 'admin';
  const visibleNav = NAV_ITEMS.filter((item) => !item.adminOnly || isAdmin);
  const currentNav = visibleNav.find((n) => n.id === activePage) || visibleNav[0];
  const unreadNotifCount = notifications.filter((n) => !n.isRead).length;

  function selectPage(id: string) {
    const target = visibleNav.find((n) => n.id === id);
    if (!target) return;
    setActivePage(target.id);
    setMobileMenuOpen(false);
  }

  return (
    <div className="min-h-screen bg-[#0B0F19] text-slate-100 flex">
      {/* Desktop Left Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-[#151B2B] border-r border-white/[0.08]">
        <div className="h-16 px-5 flex items-center gap-3 border-b border-white/[0.06]">
          <div className="w-9 h-9 rounded-xl bg-[#8B5CF6]/15 border border-[#8B5CF6]/40 flex items-center justify-center text-[#8B5CF6] shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <span className="font-display text-lg font-bold tracking-tight text-white truncate">
            {companyName}
          </span>
        </div>

        <nav className="flex-1 overflow-y-auto p-3 space-y-1">
          {visibleNav.map((item) => {
            const Icon = item.icon;
            const active = currentNav.id === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => selectPage(item.id)}
                className={`w-full px-3.5 py-2.5 rounded-xl text-sm font-medium flex items-center justify-between gap-2 transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#8B5CF6] text-white shadow-sm'
                    : 'text-slate-300 hover:text-white hover:bg-white/[0.04]'
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.id === 'chat' && unreadChatCount > 0 && (
                  <span
                    className={`font-mono text-xs font-bold ${
                      active ? 'text-white' : 'text-[#3B82F6]'
                    }`}
                  >
                    {unreadChatCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-white/[0.06] flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-white truncate">
              <UserNameDisplay name={user.displayName} role={user.role} badgeClassName="w-3.5 h-3.5" />
            </p>
            <p className="text-xs text-slate-400 truncate">
              {isAdmin ? 'ADMIN · Toàn quyền' : 'Nhân viên'}
            </p>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="p-2 rounded-lg text-slate-400 hover:text-red-400 hover:bg-red-500/10 transition-colors shrink-0"
            title="Đăng xuất"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </aside>

      {/* Mobile Drawer Sidebar */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            onClick={() => setMobileMenuOpen(false)}
            className="fixed inset-0 bg-black/70 backdrop-blur-sm"
          />
          <aside className="relative w-72 max-w-[85vw] bg-[#151B2B] border-r border-white/10 flex flex-col h-full">
            <div className="h-16 px-5 flex items-center justify-between border-b border-white/[0.06]">
              <span className="font-display text-lg font-bold text-white">{companyName}</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto p-3 space-y-1">
              {visibleNav.map((item) => {
                const Icon = item.icon;
                const active = currentNav.id === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => selectPage(item.id)}
                    className={`w-full px-3.5 py-2.5 rounded-xl text-sm font-medium flex items-center justify-between gap-2 ${
                      active
                        ? 'bg-[#8B5CF6] text-white'
                        : 'text-slate-300 hover:text-white hover:bg-white/[0.04]'
                    }`}
                  >
                    <span className="flex items-center gap-3">
                      <Icon className="w-4 h-4" />
                      <span>{item.label}</span>
                    </span>
                    {item.id === 'chat' && unreadChatCount > 0 && (
                      <span className="font-mono text-xs font-bold">{unreadChatCount}</span>
                    )}
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-white/[0.06] flex items-center justify-between">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-white">
                  <UserNameDisplay name={user.displayName} role={user.role} badgeClassName="w-3.5 h-3.5" />
                </p>
                <p className="text-xs text-slate-400">{isAdmin ? 'ADMIN' : 'Nhân viên'}</p>
              </div>
              <button
                type="button"
                onClick={handleLogout}
                className="px-3 py-1.5 rounded-lg text-xs font-medium text-red-400 bg-red-500/10"
              >
                Đăng xuất
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 h-16 bg-[#0B0F19]/90 backdrop-blur-md border-b border-white/[0.08] px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-lg text-slate-300 hover:text-white hover:bg-white/5"
              aria-label="Mở menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <span className="text-sm font-semibold text-white truncate">
              {companyName} <span className="text-slate-500 mx-1.5">/</span> {currentNav.label}
            </span>
          </div>

          <div className="flex items-center gap-3 shrink-0 relative">
            <button
              type="button"
              onClick={() => setShowNotifPanel((s) => !s)}
              className="px-3 py-1.5 rounded-lg bg-[#151B2B] border border-white/[0.08] hover:border-white/20 text-xs font-medium text-slate-200 flex items-center gap-2 whitespace-nowrap"
            >
              <Bell className="w-4 h-4 text-[#8B5CF6]" />
              <span className="hidden sm:inline">Thông báo</span>
              {unreadNotifCount > 0 && (
                <span className="font-mono font-bold text-[#8B5CF6]">{unreadNotifCount}</span>
              )}
            </button>

            {showNotifPanel && (
              <div className="absolute right-0 top-12 w-80 sm:w-96 rounded-2xl bg-[#151B2B] border border-white/10 shadow-2xl overflow-hidden z-50">
                <div className="px-4 py-3 border-b border-white/[0.06] flex items-center justify-between">
                  <span className="text-sm font-semibold text-white">Thông báo nội bộ</span>
                  <div className="flex items-center gap-3">
                    {unreadNotifCount > 0 && (
                      <button
                        type="button"
                        onClick={() => void handleMarkAllNotifsRead()}
                        className="text-xs text-[#3B82F6] hover:underline"
                      >
                        Đánh dấu đã đọc
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowNotifPanel(false)}
                      className="text-slate-400 hover:text-white"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                <div className="max-h-80 overflow-y-auto divide-y divide-white/[0.06]">
                  {notifications.length === 0 ? (
                    <p className="p-6 text-center text-xs text-slate-500">
                      Chưa có thông báo nào.
                    </p>
                  ) : (
                    notifications.map((n) => (
                      <div
                        key={n.id}
                        className={`p-3.5 ${!n.isRead ? 'bg-[#8B5CF6]/5' : ''}`}
                      >
                        <p className="text-xs font-semibold text-white">{n.title}</p>
                        <p className="text-xs text-slate-300 mt-1">{n.body}</p>
                        <p className="text-[11px] text-slate-500 mt-1 flex items-center gap-1 flex-wrap">
                          <UserNameDisplay
                            name={n.createdByName}
                            role={n.createdByRole}
                            badgeClassName="w-3 h-3"
                          />
                          <span>·</span>
                          <span>{formatVnDateTime(n.createdAt)}</span>
                        </p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </header>

        {/* Active Viewport */}
        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">
          {currentNav.id === 'dashboard' && (
            <DashboardView
              user={user}
              unreadChatCount={unreadChatCount}
              notifications={notifications}
              onNavigate={selectPage}
              refreshTrigger={refreshTrigger}
            />
          )}
          {currentNav.id === 'fruit-list' && (
            <FruitListView
              user={user}
              refreshTrigger={refreshTrigger}
              onRefresh={triggerRefresh}
            />
          )}
          {currentNav.id === 'master-warehouse' && (
            <MasterWarehouseView user={user} refreshTrigger={refreshTrigger} />
          )}
          {currentNav.id === 'staff-warehouses' && (
            <StaffWarehousesView
              user={user}
              refreshTrigger={refreshTrigger}
              onRefresh={triggerRefresh}
            />
          )}
          {currentNav.id === 'normal-fruits' && (
            <ProductTypeListView
              user={user}
              productType="normal"
              refreshTrigger={refreshTrigger}
            />
          )}
          {currentNav.id === 'skin-fruits' && (
            <ProductTypeListView
              user={user}
              productType="skin"
              refreshTrigger={refreshTrigger}
            />
          )}
          {currentNav.id === 'base-fruits' && isAdmin && (
            <BaseFruitsView refreshTrigger={refreshTrigger} onRefresh={triggerRefresh} />
          )}
          {currentNav.id === 'catalog' && isAdmin && (
            <CatalogManagerView refreshTrigger={refreshTrigger} onRefresh={triggerRefresh} />
          )}
          {currentNav.id === 'transactions' && isAdmin && (
            <TransactionsView
              user={user}
              refreshTrigger={refreshTrigger}
              onRefresh={triggerRefresh}
            />
          )}
          {currentNav.id === 'bills' && isAdmin && (
            <BillsView refreshTrigger={refreshTrigger} onRefresh={triggerRefresh} />
          )}
          {currentNav.id === 'revenue' && isAdmin && (
            <RevenueAnalyticsView refreshTrigger={refreshTrigger} />
          )}
          {currentNav.id === 'chat' && (
            <ChatView
              user={user}
              incomingMessage={incomingChatMsg}
              deletedMessageId={deletedChatMsgId}
              onRoomsRead={() => void refreshNotificationsAndUnread()}
            />
          )}
          {currentNav.id === 'staff' && isAdmin && (
            <StaffManagerView refreshTrigger={refreshTrigger} onRefresh={triggerRefresh} />
          )}
          {currentNav.id === 'settings' && isAdmin && (
            <SettingsView refreshTrigger={refreshTrigger} onRefresh={triggerRefresh} />
          )}
        </main>
      </div>
    </div>
  );
}
