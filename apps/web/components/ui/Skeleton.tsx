'use client';

import React from 'react';

export interface SkeletonProps {
  className?: string;
  variant?: 'circle' | 'rectangle' | 'text';
  width?: 'sm' | 'md' | 'lg' | 'full';
}

export function Skeleton({
  className = '',
  variant = 'rectangle',
  width = 'md',
}: SkeletonProps) {
  const widths: Record<string, string> = {
    sm: 'w-24',
    md: 'w-48',
    lg: 'w-96',
    full: 'w-full',
  };

  return (
    <div
      className={`animate-pulse bg-gray-200 rounded ${
        variant === 'circle' ? 'rounded-full' : ''
      } ${widths[width]} ${className}`}
    />
  );
}
