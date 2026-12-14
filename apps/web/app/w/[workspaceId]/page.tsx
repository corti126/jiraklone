'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { AppShell } from '../../../components/AppShell';
import { useAuthContext } from '../../../hooks/AuthContext';
import { apiFetch, canManage, Project } from '../../../lib/api';

/** Proyectos de un workspace (GET .../projects) y alta (POST, OWNER/ADMIN). */
export default function WorkspacePage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const { token } = useAuthContext();
  const [wsName, setWsName] = useState('');
  const [role, setRole] = useState<string>();
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [form, setForm] = useState({ name: '', project_key: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [ws, pr] = await Promise.all([
        apiFetch<{ workspace: { name: string }; user_role: string }>(`/api/workspaces/${workspaceId}`),
        apiFetch<{ projects: Project[] }>(`/api/workspaces/${workspaceId}/projects`),
      ]);
      setWsName(ws.workspace.name);
      setRole(ws.user_role);
      setProjects(pr.projects);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [workspaceId]);

  useEffect(() => { if (token) void load(); }, [token, load]);

  async function create(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/workspaces/${workspaceId}/projects`, {
        method: 'POST',
        body: { name: form.name.trim(), project_key: form.project_key.trim() },
      });
      setForm({ name: '', project_key: '' });
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppShell crumbs={[{ label: wsName || '…' }]}>
      <h1>{wsName || 'Workspace'}</h1>
      {role && <p className="tf-muted">Tu rol: {role}</p>}
      {error && <p className="tf-error">{error}</p>}
      {canManage(role) && (
        <form className="tf-form" onSubmit={create}>
          <input className="tf-input" placeholder="Nombre del proyecto" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required maxLength={100} />
          <input className="tf-input" placeholder="Clave (ej. WEB)" value={form.project_key} onChange={(e) => setForm({ ...form, project_key: e.target.value.toUpperCase() })} required maxLength={10} style={{ width: 130 }} />
          <button className="tf-btn" disabled={busy || !form.name.trim() || !form.project_key.trim()}>Crear proyecto</button>
        </form>
      )}
      <h2>Proyectos</h2>
      {projects === null ? (
        <p className="tf-muted">Cargando…</p>
      ) : projects.length === 0 ? (
        <p className="tf-muted">No hay proyectos todavía.</p>
      ) : (
        <div className="tf-list">
          {projects.map((p) => (
            <Link key={p.id} href={`/w/${workspaceId}/p/${p.id}`} className="tf-card">
              <div className="tf-card-title">{p.name}</div>
              <div className="tf-muted">{p.project_key}{p.description ? ` · ${p.description}` : ''}</div>
            </Link>
          ))}
        </div>
      )}
    </AppShell>
  );
}
