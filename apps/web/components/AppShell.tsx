'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ReactNode, useEffect } from 'react';
import { useAuthContext } from '../hooks/AuthContext';

/** Marco de las páginas autenticadas: redirige a /login sin sesión y muestra la barra superior. */
export function AppShell({ children, crumbs = [] }: { children: ReactNode; crumbs?: { href?: string; label: string }[] }) {
  const { user, token, isLoading, configError, signOut } = useAuthContext();
  const router = useRouter();

  useEffect(() => {
    if (!isLoading && !token) router.replace('/login');
  }, [isLoading, token, router]);

  if (configError) return <main className="tf-page"><p className="tf-error">{configError}</p></main>;
  if (isLoading || !token) return <main className="tf-page"><p className="tf-muted">Cargando…</p></main>;

  return (
    <>
      <header className="tf-topbar">
        <nav className="tf-crumbs">
          <Link href="/dashboard" className="tf-brand">JiraKlone</Link>
          {crumbs.map((c, i) => (
            <span key={i}>
              <span className="tf-sep">/</span>
              {c.href ? <Link href={c.href}>{c.label}</Link> : <span>{c.label}</span>}
            </span>
          ))}
        </nav>
        <div className="tf-user">
          <span className="tf-muted">{user?.email ?? ''}</span>
          <button className="tf-btn tf-btn-ghost" onClick={async () => { await signOut(); router.replace('/login'); }}>
            Salir
          </button>
        </div>
      </header>
      <main className="tf-page">{children}</main>
    </>
  );
}
