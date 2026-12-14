'use client';

import React from 'react';

export interface CardProps {
  children: React.ReactNode;
  className?: string;
  title?: string;
  subtitle?: string;
  actions?: React.ReactNode;
  headerAction?: React.ReactNode;
}

export function Card({
  children,
  className = '',
  title,
  subtitle,
  actions,
  headerAction,
}: CardProps) {
  return (
    <div className={`bg-white rounded-lg shadow-sm border border-gray-200 overflow-hidden ${className}`}>
      {(title || actions || headerAction) && (
        <div className="px-6 py-4 border-b border-gray-200">
          {headerAction && (
            <div className="flex justify-end mb-2">
              {headerAction}
            </div>
          )}
          {(title || subtitle) && (
            <div className="flex items-start justify-between gap-4">
              <div>
                {title && <h3 className="text-lg font-semibold text-gray-900">{title}</h3>}
                {subtitle && <p className="text-sm text-gray-500 mt-1">{subtitle}</p>}
              </div>
              {actions && <div className="flex gap-2">{actions}</div>}
            </div>
          )}
        </div>
      )}
      <div className="px-6 py-4">
        {children}
      </div>
    </div>
  );
}
