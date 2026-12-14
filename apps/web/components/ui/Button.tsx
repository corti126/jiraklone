'use client';

import React from 'react';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  isLoading?: boolean;
  children: React.ReactNode;
}

export function Button({
  variant = 'primary',
  size = 'md',
  isLoading = false,
  disabled,
  className = '',
  children,
  style,
  ...props
}: ButtonProps) {
  const baseStyles: React.CSSProperties = {
    fontFamily: 'inherit',
    borderRadius: '0.375rem',
    fontWeight: 500,
    border: 'none',
    cursor: disabled || isLoading ? 'not-allowed' : 'pointer',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '0.5rem',
    transition: 'all 0.15s ease-in-out',
    textAlign: 'center',
    padding: {
      sm: '0.5rem 0.75rem',
      md: '0.625rem 1rem',
      lg: '0.875rem 1.5rem',
    }[size],
    fontSize: {
      sm: '0.875rem',
      md: '1rem',
      lg: '1.125rem',
    }[size],
    minHeight: {
      sm: 'auto',
      md: '2.75rem',
      lg: '3.25rem',
    }[size],
  };

  const variants: Record<NonNullable<ButtonProps['variant']>, React.CSSProperties> = {
    primary: {
      backgroundColor: '#2563EB',
      color: '#FFFFFF',
    },
    secondary: {
      backgroundColor: '#6B7280',
      color: '#FFFFFF',
    },
    outline: {
      backgroundColor: 'transparent',
      borderColor: '#2563EB',
      color: '#2563EB',
      borderStyle: 'solid',
      borderWidth: '1px',
    },
    ghost: {
      backgroundColor: 'transparent',
      color: '#111827',
    },
    danger: {
      backgroundColor: '#DC2626',
      color: '#FFFFFF',
    },
  };

  return (
    <button
      className={`inline-flex items-center justify-center font-medium rounded-md transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed ${className}`}
      style={{ ...baseStyles, ...variants[variant], ...style }}
      disabled={disabled || isLoading}
      {...props}
    >
      {isLoading && (
        <svg className="animate-spin -ml-1 mr-2 h-4 w-4" fill="none" viewBox="0 0 24 24">
          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V8L8 6L3 6l5-4v10h10Z"></path>
        </svg>
      )}
      {children}
    </button>
  );
}
