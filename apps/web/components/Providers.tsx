'use client';

import { ReactNode } from 'react';
import { AuthProvider } from '../hooks/AuthContext';
import { ErrorBoundary } from './ui/ErrorBoundary';

/** Proveedores de cliente; el layout raíz queda como componente de servidor para exportar metadata. */
export function Providers({ children }: { children: ReactNode }) {
  return (
    <ErrorBoundary>
      <AuthProvider>{children}</AuthProvider>
    </ErrorBoundary>
  );
}
