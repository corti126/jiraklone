'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { AppShell } from '../../components/AppShell';
import { Empty, ErrorAlert, Icon, Modal, RoleChip, Skeleton } from '../../components/tf';
import { useAuthContext } from '../../hooks/AuthContext';
import { ApiError, apiFetch, Workspace } from '../../lib/api';

/** Lista de workspaces del usuario (GET /api/workspaces) y alta (POST). */
export default function DashboardPage() {
  const { token, user } = useAuthContext();
  const router = useRouter();
  const [workspaces, setWorkspaces] = useState<Workspace[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<{ name?: string; general?: string }>({});
  const [navKey, setNavKey] = useState(0);

  const load = useCallback(async () => {
    setError(null);
    try {
      const r = await apiFetch<{ workspaces: Workspace[] }>('/api/workspaces');
      setWorkspaces(r.workspaces);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => { if (token) void load(); }, [token, load]);

  async function create(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!name.trim()) { setFormError({ name: 'Ingresá un nombre.' }); document.getElementById('ws-name')?.focus(); return; }
    setFormError({});
    setBusy(true);
    try {
      const r = await apiFetch<{ workspace: { id: string } }>('/api/workspaces', { method: 'POST', body: { name: name.trim() } });
      setNavKey((k) => k + 1);
      router.push(`/w/${r.workspace.id}`);
    } catch (err) {
      // El error va dentro del modal: el ErrorAlert de la página queda tapado por el fondo del modal.
      const raw = err instanceof ApiError ? err.raw ?? '' : '';
      if (/^(Name is required|Invalid name)/.test(raw)) { setFormError({ name: (err as Error).message }); document.getElementById('ws-name')?.focus(); }
      else setFormError({ general: (err as Error).message });
      setBusy(false);
    }
  }

  const first = user?.email?.split('@')[0];
  const openCreate = () => { setName(''); setFormError({}); setCreating(true); };
  const closeCreate = () => { if (!busy) setCreating(false); };

  return (
    <AppShell crumbs={[{ label: 'Workspaces' }]} navKey={navKey}>
      <div className="tf-page-head">
        <div>
          <h1>Hola{first ? `, ${first}` : ''} 👋</h1>
          <p>Elegí un workspace para ver sus proyectos, o creá uno nuevo.</p>
        </div>
        <button className="tf-btn" onClick={openCreate}><Icon name="plus" />Nuevo workspace</button>
      </div>

      <ErrorAlert message={error} onRetry={workspaces === null ? load : undefined} />

      {workspaces === null && !error && (
        <div className="tf-grid tf-grid-cards">
          {[0, 1, 2].map((i) => <div key={i} className="tf-card tf-card-pad"><Skeleton h={18} w="60%" /><Skeleton h={12} w="35%" style={{ marginTop: 12 }} /></div>)}
        </div>
      )}

      {workspaces?.length === 0 && (
        <div className="tf-card">
          <Empty icon="grid" title="Todavía no tenés workspaces">
            <p className="tf-faint">Un workspace agrupa proyectos y personas. Creá el primero para empezar.</p>
            <button className="tf-btn" style={{ marginTop: 10 }} onClick={openCreate}><Icon name="plus" />Crear workspace</button>
          </Empty>
        </div>
      )}

      {workspaces && workspaces.length > 0 && (
        <div className="tf-grid tf-grid-cards">
          {workspaces.map((w) => (
            <Link key={w.id} href={`/w/${w.id}`} className="tf-card tf-card-pad">
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <span className="tf-logo-mark" style={{ width: 38, height: 38, borderRadius: 10, fontSize: 16 }}>{w.name[0]?.toUpperCase()}</span>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <h2 style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{w.name}</h2>
                  <span className="tf-faint tf-mono">{w.slug}</span>
                </div>
              </div>
              <div style={{ marginTop: 14, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <RoleChip role={w.user_role} />
                <span className="tf-faint">Abrir →</span>
              </div>
            </Link>
          ))}
        </div>
      )}

      {creating && (
        <Modal
          title="Nuevo workspace"
          onClose={closeCreate}
          footer={<>
            <button className="tf-btn tf-btn-ghost" disabled={busy} onClick={closeCreate}>Cancelar</button>
            <button className="tf-btn" form="ws-form" disabled={busy}>{busy ? 'Creando…' : 'Crear'}</button>
          </>}
        >
          <form id="ws-form" onSubmit={create} noValidate aria-busy={busy} className="tf-field">
            {formError.general && <div className="tf-alert tf-alert-error" role="alert" style={{ margin: 0 }}>{formError.general}</div>}
            <label className="tf-label" htmlFor="ws-name">Nombre</label>
            <input id="ws-name" className="tf-input tf-input-lg" autoFocus maxLength={100} placeholder="Ej.: Equipo Producto"
              aria-required="true" aria-invalid={!!formError.name} aria-describedby={formError.name ? 'ws-name-error' : undefined}
              value={name} onChange={(e) => setName(e.target.value)} />
            {formError.name && <span id="ws-name-error" className="tf-field-error">{formError.name}</span>}
            <span className="tf-faint">Vas a ser el propietario y vas a poder invitar miembros después.</span>
          </form>
        </Modal>
      )}
    </AppShell>
  );
}
