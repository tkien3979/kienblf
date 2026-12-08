import { useEffect, useState } from 'react';
import { Lock, ShieldCheck, User, ArrowRight } from 'lucide-react';
import { apiRequest, setAuthToken } from '../lib/api';
import type { AuthUser } from '../types/app';

interface LoginViewProps {
  onAuthenticated: (user: AuthUser) => void;
}

interface AuthStatusResponse {
  needsAdminSetup: boolean;
  envOverrideActive: boolean;
  adminUsernameHint: string;
  companyName: string;
  companyNotice: string;
}

export function LoginView({ onAuthenticated }: LoginViewProps) {
  const [status, setStatus] = useState<AuthStatusResponse | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);

  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('Admin KIEN');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    apiRequest<AuthStatusResponse>('/api/auth/status')
      .then((res) => {
        if (!active) return;
        setStatus(res);
        if (res.needsAdminSetup) {
          setUsername('admin');
        }
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Không thể kết nối máy chủ.');
      })
      .finally(() => {
        if (active) setLoadingStatus(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleClaimAdmin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (password !== confirmPassword) {
      setError('Mật khẩu xác nhận không khớp.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiRequest<{ token: string; user: AuthUser }>(
        '/api/auth/claim-admin',
        {
          method: 'POST',
          body: JSON.stringify({
            username: username.trim() || 'admin',
            displayName: displayName.trim(),
            password,
          }),
        }
      );
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Khởi tạo ADMIN thất bại.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await apiRequest<{ token: string; user: AuthUser }>(
        '/api/auth/login',
        {
          method: 'POST',
          body: JSON.stringify({
            username: username.trim(),
            password,
          }),
        }
      );
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Đăng nhập thất bại.');
    } finally {
      setSubmitting(false);
    }
  }

  const isSetup = Boolean(status?.needsAdminSetup);

  return (
    <div className="min-h-screen bg-[#0B0F19] flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-[#151B2B] border border-[#8B5CF6]/40 mb-4 shadow-lg shadow-[#8B5CF6]/10">
            <ShieldCheck className="w-7 h-7 text-[#8B5CF6]" />
          </div>
          <h1 className="text-3xl font-bold tracking-tight text-white">
            {status?.companyName || 'KIENPLUS7979'}
          </h1>
          <p className="mt-2 text-sm text-slate-400">
            Hệ thống quản lý kho Blox Fruits &amp; Doanh thu nội bộ
          </p>
        </div>

        <div className="rounded-2xl bg-[#151B2B] border border-white/[0.08] p-6 sm:p-8 shadow-2xl">
          {loadingStatus ? (
            <div className="py-10 flex flex-col items-center gap-3 text-slate-400 text-sm">
              <div className="w-6 h-6 border-2 border-[#8B5CF6] border-t-transparent rounded-full animate-spin" />
              <span>Đang kiểm tra trạng thái hệ thống...</span>
            </div>
          ) : isSetup ? (
            <form onSubmit={handleClaimAdmin} className="space-y-4">
              <div className="pb-2 border-b border-white/[0.06]">
                <h2 className="text-lg font-semibold text-white">
                  Thiết lập tài khoản ADMIN duy nhất
                </h2>
                <p className="mt-1 text-xs text-slate-400 leading-relaxed">
                  Lần đầu khởi chạy hệ thống. Tạo tài khoản ADMIN quản trị toàn bộ kho, tài chính và nhân viên.
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Tên đăng nhập ADMIN
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="admin"
                    className="w-full pl-10 pr-3.5 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#8B5CF6]"
                  />
                </div>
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
                  placeholder="Admin KIEN"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#8B5CF6]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Mật khẩu ADMIN (tối thiểu 6 ký tự)
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Nhập mật khẩu bảo mật"
                    className="w-full pl-10 pr-3.5 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#8B5CF6]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Xác nhận mật khẩu
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Nhập lại mật khẩu"
                    className="w-full pl-10 pr-3.5 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#8B5CF6]"
                  />
                </div>
              </div>

              {error && (
                <div className="rounded-xl bg-red-500/10 border border-red-500/30 px-3.5 py-2.5 text-xs text-red-400">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
              >
                <span>{submitting ? 'Đang khởi tạo...' : 'Khởi tạo ADMIN & Vào hệ thống'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          ) : (
            <form onSubmit={handleLogin} className="space-y-4">
              <div className="pb-2 border-b border-white/[0.06]">
                <h2 className="text-lg font-semibold text-white">Đăng nhập nội bộ</h2>
                <p className="mt-1 text-xs text-slate-400">
                  Sử dụng tài khoản được cấp bởi ADMIN công ty.
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Tên đăng nhập
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    autoComplete="username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Nhập tên đăng nhập"
                    className="w-full pl-10 pr-3.5 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#3B82F6]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Mật khẩu
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Nhập mật khẩu"
                    className="w-full pl-10 pr-3.5 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#3B82F6]"
                  />
                </div>
              </div>

              {error && (
                <div className="rounded-xl bg-red-500/10 border border-red-500/30 px-3.5 py-2.5 text-xs text-red-400">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
              >
                <span>{submitting ? 'Đang xác thực...' : 'Đăng nhập'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
