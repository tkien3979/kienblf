import { useRef, useState } from 'react';
import { Upload, X, Image as ImageIcon } from 'lucide-react';
import { uploadImageFile } from '../../lib/api';

interface ImageDropzoneProps {
  category: 'fruits' | 'bills' | 'chat' | 'avatars';
  value: string | null;
  onChange: (url: string | null, originalFilename?: string) => void;
  label?: string;
}

export function ImageDropzone({
  category,
  value,
  onChange,
  label = 'Kéo thả ảnh vào đây hoặc chọn từ máy',
}: ImageDropzoneProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleFile(file: File | undefined) {
    if (!file) return;
    setError(null);
    setUploading(true);
    try {
      const res = await uploadImageFile(file, category);
      onChange(res.url, res.originalFilename);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Không thể tải ảnh lên.');
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="space-y-2">
      <input
        ref={inputRef}
        type="file"
        accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          void handleFile(f);
          e.target.value = '';
        }}
      />

      {value ? (
        <div className="relative rounded-xl overflow-hidden border border-white/10 bg-[#0B0F19] p-2 flex items-center gap-3">
          <img
            src={value}
            alt="Ảnh đã tải lên"
            referrerPolicy="no-referrer"
            className="w-16 h-16 rounded-lg object-cover border border-white/10 shrink-0"
          />
          <div className="flex-1 min-w-0">
            <p className="text-xs font-medium text-slate-200 truncate">Đã tải ảnh thành công</p>
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="mt-1 text-xs text-[#3B82F6] hover:text-blue-400 font-medium whitespace-nowrap"
            >
              Thay đổi ảnh khác
            </button>
          </div>
          <button
            type="button"
            onClick={() => onChange(null)}
            className="p-1.5 rounded-lg text-slate-400 hover:text-red-400 hover:bg-red-500/10 transition-colors"
            title="Gỡ ảnh"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            const f = e.dataTransfer.files?.[0];
            void handleFile(f);
          }}
          className={`w-full rounded-xl border border-dashed p-4 text-center transition-colors cursor-pointer ${
            dragging
              ? 'border-[#8B5CF6] bg-[#8B5CF6]/10'
              : 'border-white/15 bg-[#0B0F19]/60 hover:border-[#3B82F6]/60 hover:bg-[#0B0F19]'
          }`}
        >
          <div className="flex flex-col items-center justify-center gap-1.5">
            {uploading ? (
              <div className="w-6 h-6 border-2 border-[#8B5CF6] border-t-transparent rounded-full animate-spin" />
            ) : (
              <div className="w-9 h-9 rounded-lg bg-[#151B2B] border border-white/10 flex items-center justify-center text-[#8B5CF6]">
                {dragging ? <ImageIcon className="w-4 h-4" /> : <Upload className="w-4 h-4" />}
              </div>
            )}
            <p className="text-xs font-medium text-slate-300">
              {uploading ? 'Đang tải ảnh lên máy chủ...' : label}
            </p>
            <p className="text-[11px] text-slate-500">Hỗ trợ PNG, JPG, JPEG, WEBP (tối đa 10MB)</p>
          </div>
        </button>
      )}

      {error && <p className="text-xs text-red-400">{error}</p>}
    </div>
  );
}
