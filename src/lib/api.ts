// Auth token is kept strictly in JS memory (never in localStorage or sessionStorage)
let inMemoryToken: string | null = null;

export function setAuthToken(token: string | null) {
  inMemoryToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export async function apiRequest<T>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }
  if (!(options.body instanceof FormData) && !headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(url, {
    ...options,
    headers,
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `Lỗi máy chủ (${response.status})`);
  }
  return data as T;
}

export async function uploadImageFile(
  file: File,
  category: 'fruits' | 'bills' | 'chat' | 'avatars'
): Promise<{ url: string; originalFilename: string }> {
  const formData = new FormData();
  formData.append('file', file);
  return apiRequest<{ url: string; originalFilename: string }>(
    `/api/upload?category=${encodeURIComponent(category)}`,
    {
      method: 'POST',
      body: formData,
    }
  );
}

export function formatVnd(value: number | undefined | null): string {
  const num = Number(value ?? 0);
  return `${new Intl.NumberFormat('vi-VN').format(Math.round(num))} ₫`;
}

export function formatNumber(value: number | undefined | null): string {
  return new Intl.NumberFormat('vi-VN').format(Number(value ?? 0));
}

export function formatVnDateTime(iso: string | undefined | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

export function getTodayVnInput(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}
