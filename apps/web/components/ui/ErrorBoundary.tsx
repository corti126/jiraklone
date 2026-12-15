'use client';

import React, { Component, ErrorInfo, ReactNode } from 'react';

export interface ErrorBoundaryProps {
  children: React.ReactNode;
  fallback?: React.ReactNode;
}

export interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    error: null,
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Error caught by ErrorBoundary:', error, errorInfo);
    this.setState({ error });
  }

  render() {
    const { children, fallback } = this.props;
    const { hasError, error } = this.state;

    if (hasError) {
      return fallback || <DefaultErrorFallback error={error} />;
    }

    return children;
  }
}

interface DefaultErrorFallbackProps {
  error: Error | null;
}

function DefaultErrorFallback({ error }: DefaultErrorFallbackProps) {
  return <CrashScreen message={error?.message} onRetry={() => window.location.reload()} />;
}

/** Pantalla de error inesperado (clases tf-*). También la usa app/error.tsx. */
export function CrashScreen({ message, onRetry }: { message?: string; onRetry: () => void }) {
  return (
    <main className="tf-center" style={{ padding: 20 }}>
      <div className="tf-card tf-error-screen" style={{ maxWidth: 460, width: '100%' }}>
        <div className="tf-empty">
          <h1 style={{ fontSize: '1.25rem' }}>Algo salió mal</h1>
          <p className="tf-muted">Se produjo un error inesperado. Probá de nuevo; si sigue pasando, recargá la página.</p>
          <div className="tf-error-actions">
            <button type="button" className="tf-btn" onClick={onRetry}>Reintentar</button>
            <a className="tf-btn tf-btn-ghost" href="/dashboard">Ir a mis workspaces</a>
          </div>
          {message && (
            <details style={{ marginTop: 16, textAlign: 'left' }}>
              <summary className="tf-faint" style={{ cursor: 'pointer' }}>Detalles técnicos</summary>
              <pre className="tf-mono" style={{ whiteSpace: 'pre-wrap', margin: '8px 0 0' }}>{message}</pre>
            </details>
          )}
        </div>
      </div>
    </main>
  );
}
