import { useState } from 'react';
import { Sparkles, Flame } from 'lucide-react';
import type { ProductType } from '../../types/app';

interface ProductThumbProps {
  imageUrl: string | null | undefined;
  name: string;
  productType: ProductType;
  size?: 'sm' | 'md' | 'lg';
}

export function ProductThumb({
  imageUrl,
  name,
  productType,
  size = 'md',
}: ProductThumbProps) {
  const [failed, setFailed] = useState(false);

  const dims =
    size === 'sm'
      ? 'w-10 h-10 rounded-lg'
      : size === 'lg'
        ? 'w-full aspect-[4/3] rounded-xl'
        : 'w-14 h-14 rounded-xl';

  if (imageUrl && !failed) {
    return (
      <div className={`${dims} overflow-hidden bg-[#0B0F19] border border-white/[0.08] shrink-0`}>
        <img
          src={imageUrl}
          alt={name}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="w-full h-full object-cover"
        />
      </div>
    );
  }

  return (
    <div
      className={`${dims} shrink-0 flex flex-col items-center justify-center border ${
        productType === 'skin'
          ? 'bg-gradient-to-br from-[#8B5CF6]/20 to-[#3B82F6]/10 border-[#8B5CF6]/30 text-[#A78BFA]'
          : 'bg-gradient-to-br from-[#3B82F6]/20 to-[#151B2B] border-[#3B82F6]/30 text-[#60A5FA]'
      }`}
    >
      {productType === 'skin' ? (
        <Sparkles className={size === 'lg' ? 'w-8 h-8' : 'w-5 h-5'} />
      ) : (
        <Flame className={size === 'lg' ? 'w-8 h-8' : 'w-5 h-5'} />
      )}
      {size === 'lg' && (
        <span className="mt-2 text-xs text-slate-400 px-3 text-center truncate max-w-full">
          Chưa có ảnh
        </span>
      )}
    </div>
  );
}
