'use client';

import React from 'react';

export interface AvatarProps {
  src?: string;
  alt?: string;
  name: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

export function Avatar({
  src,
  alt,
  name,
  size = 'md',
  className = '',
}: AvatarProps) {
  const initial = name.split(' ').map(n => n[0]).slice(0, 2).join('').toUpperCase() || '?';
  
  const sizes: Record<string, string> = {
    sm: 'h-8 w-8 text-xs',
    md: 'h-10 w-10 text-sm',
    lg: 'h-12 w-12 text-base',
    xl: 'h-16 w-16 text-lg',
  };

  return (
    <div 
      className={`inline-flex items-center justify-center rounded-full bg-gradient-to-br from-blue-500 to-purple-600 text-white font-semibold ${sizes[size]} ${className}`}
      aria-label={alt || name}
    >
      {src ? (
        <img 
          src={src} 
          alt={alt || name} 
          className="h-full w-full rounded-full object-cover border-2 border-white/50"
          onError={(e) => {
            // Si la imagen falla, mostrar inicial
            (e.target as HTMLImageElement).style.display = 'none';
          }}
        />
      ) : (
        initial
      )}
    </div>
  );
}
