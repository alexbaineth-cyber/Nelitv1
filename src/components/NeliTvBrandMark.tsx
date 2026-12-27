import React from 'react';

interface NeliTvBrandMarkProps {
  size?: 'sm' | 'md' | 'lg';
  showWordmark?: boolean;
  className?: string;
}

export const NELI_LOGO_SRC =
  '/assets/aistudio/Neon_Gradient_3D_N_Icon-removebg-preview_4284b33f.png';

/**
 * Neon Gradient 3D N Brand Crest & Wordmark for NeliTv
 */
export const NeliTvBrandMark: React.FC<NeliTvBrandMarkProps> = ({
  size = 'md',
  showWordmark = true,
  className = '',
}) => {
  const iconSize =
    size === 'lg'
      ? 'w-16 h-16 sm:w-20 sm:h-20'
      : size === 'sm'
      ? 'w-8 h-8 sm:w-9 sm:h-9'
      : 'w-10 h-10';

  const textSize =
    size === 'lg'
      ? 'text-3xl sm:text-4xl'
      : size === 'sm'
      ? 'text-lg sm:text-xl'
      : 'text-xl sm:text-2xl';

  return (
    <div className={`inline-flex items-center gap-2 select-none ${className}`}>
      <div className={`${iconSize} shrink-0 flex items-center justify-center`}>
        <img
          src={NELI_LOGO_SRC}
          alt="NeliTv"
          className="w-full h-full object-contain drop-shadow-[0_0_12px_rgba(244,30,131,0.35)]"
        />
      </div>

      {showWordmark && (
        <span
          className={`font-extrabold tracking-tight whitespace-nowrap text-white ${textSize}`}
        >
          Neli<span className="neli-neon-text">Tv</span>
        </span>
      )}
    </div>
  );
};
