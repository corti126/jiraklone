'use client';

import Link from 'next/link';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { AppShell } from '../../components/AppShell';
import { useAuthContext } from '../../hooks/AuthContext';
import { apiFetch, Workspace } from '../../lib/api';

/** Lista de workspaces del usuario (GET /api/workspaces) y alta de uno nuevo (POST). */
export default function DashboardPage() {
  const { token } = useAuthContext();
  const [workspaces, setWorkspaces] = useState<Workspace[] | null>(null);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await apiFetch<{ workspaces: Workspace[] }>('/api/workspaces');
      setWorkspaces(data.workspaces);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => { if (token) void load(); }, [token, load]);

  async function create(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await apiFetch('/api/workspaces', { method: 'POST', body: { name: name.trim() } });
      setName('');
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppShell>
      <h1>Workspaces</h1>
      {error && <p className="tf-error">{error}</p>}
      <form className="tf-form" onSubmit={create}>
        <input className="tf-input" placeholder="Nombre del workspace" value={name} onChange={(e) => setName(e.target.value)} required maxLength={100} />
        <button className="tf-btn" disabled={busy || !name.trim()}>Crear workspace</button>
      </form>
      <h2>Tus workspaces</h2>
      {workspaces === null ? (
        <p className="tf-muted">Cargando…</p>
      ) : workspaces.length === 0 ? (
        <p className="tf-muted">Todavía no tenés workspaces. Creá el primero.</p>
      ) : (
        <div className="tf-list">
          {workspaces.map((w) => (
            <Link key={w.id} href={`/w/${w.id}`} className="tf-card">
              <div className="tf-card-title">{w.name}</div>
              <div className="tf-muted">{w.slug} · {w.user_role}</div>
            </Link>
          ))}
        </div>
      )}
    </AppShell>
  );
}
