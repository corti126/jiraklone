'use client';

import React from 'react';

export interface SpinnerProps {
  size?: 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

export function Spinner({
  size = 'md',
  className = '',
}: SpinnerProps) {
  const sizes: Record<string, number> = {
    sm: 16,
    md: 24,
    lg: 32,
    xl: 40,
  };

  return (
    <div className={`inline-flex items-center justify-center ${className}`}>
      <svg
        className="animate-spin text-current"
        width={sizes[size]}
        height={sizes[size]}
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <circle
          className="opacity-25"
          cx="12"
          cy="12"
          r="10"
          stroke="currentColor"
          strokeWidth="4"
        />
        <path
          className="opacity-75"
          fill="currentColor"
          d="M4 12a8 8 0 018-8V8L8 6l5 5zM2 12h20"
        />
      </svg>
    </div>
  );
}