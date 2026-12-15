'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { useDocumentTitle } from '../components/tf';
import { useAuthContext } from '../hooks/AuthContext';

export default function Home() {
  const { token, isLoading } = useAuthContext();
  const router = useRouter();
  useDocumentTitle('');

  useEffect(() => { if (!isLoading && token) router.replace('/dashboard'); }, [isLoading, token, router]);

  return (
    <main className="tf-landing">
      <div>
        <span className="tf-logo-mark" style={{ width: 48, height: 48, borderRadius: 14, fontSize: 22, margin: '0 auto' }}>J</span>
        <h1>Gestión de proyectos ágil, sin fricción.</h1>
        <p>Workspaces, tableros Kanban, roles, comentarios y actividad del equipo en un solo lugar.</p>
        <div style={{ display: 'flex', gap: 10, justifyContent: 'center' }}>
          <Link href="/register" className="tf-btn" style={{ height: 42, padding: '0 20px' }}>Crear cuenta</Link>
          <Link href="/login" className="tf-btn tf-btn-ghost" style={{ height: 42, padding: '0 20px' }}>Iniciar sesión</Link>
        </div>
      </div>
    </main>
  );
}
