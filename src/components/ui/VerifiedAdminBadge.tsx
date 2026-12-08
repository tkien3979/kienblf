import type { UserRole } from '../../types/app';

export function VerifiedAdminBadge({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-label="Tài khoản ADMIN đã xác thực"
      className={`${className} inline-block shrink-0 text-[#3B82F6]`}
      fill="none"
    >
      <circle cx="12" cy="12" r="10" fill="#1D9BF0" />
      <path
        d="M8.5 12.2L10.8 14.5L15.8 9.5"
        stroke="#FFFFFF"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

interface UserNameDisplayProps {
  name: string;
  role?: UserRole | string | null;
  className?: string;
  badgeClassName?: string;
}

export function UserNameDisplay({
  name,
  role,
  className = '',
  badgeClassName = 'w-4 h-4',
}: UserNameDisplayProps) {
  return (
    <span className={`inline-flex items-center gap-1 min-w-0 ${className}`}>
      <span className="truncate">{name}</span>
      {role === 'admin' && <VerifiedAdminBadge className={badgeClassName} />}
    </span>
  );
}
