'use client';

import { useEffect } from 'react';
import { CrashScreen } from '../components/ui/ErrorBoundary';

export default function RouteError({ error, reset }: { error: unknown; reset: () => void }) {
  useEffect(() => { console.error(error); }, [error]);
  return <CrashScreen message={error instanceof Error ? error.message : undefined} onRetry={reset} />;
}
