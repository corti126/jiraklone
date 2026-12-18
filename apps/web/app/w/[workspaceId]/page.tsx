'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { AppShell } from '../../../components/AppShell';
import { Avatar, DueChip, Empty, Icon, LoadFailure, Modal, PriorityTag, RoleChip, Skeleton } from '../../../components/tf';
import { useAuthContext } from '../../../hooks/AuthContext';
import {
  ApiError, apiFetch, canManage, describeActivity, dueState, formatDue, localDay, personName, PRIORITIES, PRIORITY_LABEL, timeAgo, WorkspaceSummary,
} from '../../../lib/api';

const PRIO_COLOR = { urgent: 'var(--p-urgent)', high: 'var(--p-high)', medium: 'var(--p-medium)', low: 'var(--p-low)' } as const;

/** Resumen del workspace: KPIs, mis issues, proyectos con progreso y actividad (GET .../summary). */
export default function WorkspacePage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const { token } = useAuthContext();
  const router = useRouter();
  const [wsName, setWsName] = useState('');
  const [role, setRole] = useState<string>();
  const [summary, setSummary] = useState<WorkspaceSummary | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ name: '', project_key: '', description: '' });
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{ name?: string; project_key?: string }>({});
  const [busy, setBusy] = useState(false);
  const [navKey, setNavKey] = useState(0);

  // Al cambiar de workspace sin desmontar la página, se descarta la respuesta del anterior.
  const current = useRef(workspaceId);
  current.current = workspaceId;
  const load = useCallback(async () => {
    setError(null);
    try {
      const [ws, sum] = await Promise.all([
        apiFetch<{ workspace: { name: string }; user_role: string }>(`/api/workspaces/${workspaceId}`),
        apiFetch<WorkspaceSummary>(`/api/workspaces/${workspaceId}/summary`),
      ]);
      if (current.current !== workspaceId) return;
      setWsName(ws.workspace.name);
      setRole(ws.user_role);
      setSummary(sum);
    } catch (e) {
      if (current.current === workspaceId) setError(e);
    }
  }, [workspaceId]);

  useEffect(() => { if (token) void load(); }, [token, load]);

  async function createProject(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setFormError(null);
    // Mismas reglas que la API (routes/projects.ts) para avisar por campo antes de enviar.
    const key = form.project_key.trim().toUpperCase();
    const errs: typeof fieldErrors = {};
    if (!form.name.trim()) errs.name = 'Ingresá un nombre.';
    if (!key) errs.project_key = 'Ingresá una clave para el proyecto.';
    else if (!PROJECT_KEY.test(key)) errs.project_key = 'La clave debe empezar con una letra y tener hasta 10 letras o números (p. ej. WEB, API2).';
    setFieldErrors(errs);
    if (errs.name || errs.project_key) { document.getElementById(errs.name ? 'p-name' : 'p-key')?.focus(); return; }
    setBusy(true);
    try {
      const r = await apiFetch<{ project: { id: string } }>(`/api/workspaces/${workspaceId}/projects`, {
        method: 'POST',
        body: { name: form.name.trim(), project_key: form.project_key.trim().toUpperCase(), description: form.description.trim() || undefined },
      });
      setNavKey((k) => k + 1);
      router.push(`/w/${workspaceId}/p/${r.project.id}`);
    } catch (err) {
      const raw = err instanceof ApiError ? err.raw ?? '' : '';
      const field = /^(Invalid project key|Project key is required)/.test(raw) ? 'project_key' : /^(Name is required|Invalid name)/.test(raw) ? 'name' : null;
      if (field) { setFieldErrors({ [field]: (err as Error).message }); document.getElementById(field === 'name' ? 'p-name' : 'p-key')?.focus(); }
      else setFormError((err as Error).message);
      setBusy(false);
    }
  }
  const closeCreate = () => { if (!busy) setCreating(false); };
  const fieldProps = (k: 'name' | 'project_key') => ({
    'aria-invalid': !!fieldErrors[k], 'aria-describedby': fieldErrors[k] ? `p-${k}-error` : undefined,
  });

  const t = summary?.totals;
  const today = localDay();
  // ?? []: una API anterior al campo due no debe romper la página.
  const due = summary ? summary.due ?? [] : undefined;
  const overdue = due?.filter((i) => dueState(i.due_date, today) === 'overdue');
  const dueToday = due?.filter((i) => dueState(i.due_date, today) === 'today');
  const openByPrio = summary ? PRIORITIES.map((p) => [p, summary.by_priority[p] ?? 0] as const) : [];
  const openTotal = openByPrio.reduce((a, [, n]) => a + n, 0);

  return (
    <AppShell workspaceId={workspaceId} navKey={navKey} crumbs={[{ href: '/dashboard', label: 'Workspaces' }, { label: wsName || '…' }]}>
      {error ? <LoadFailure error={error} what="El workspace" onRetry={load} /> : (<>
      <div className="tf-page-head">
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <h1>{wsName || <Skeleton h={28} w={220} />}</h1>
            {role && <RoleChip role={role} />}
          </div>
          <p>Resumen del trabajo del equipo.</p>
        </div>
        {canManage(role) && (
          <button className="tf-btn" onClick={() => { setForm({ name: '', project_key: '', description: '' }); setFormError(null); setFieldErrors({}); setCreating(true); }}>
            <Icon name="plus" />Nuevo proyecto
          </button>
        )}
      </div>


      <div className="tf-grid tf-grid-stats" style={{ marginBottom: 16 }}>
        <Stat icon="alert" label="Vencidas" value={overdue?.length} sub="Requieren atención" tone={overdue?.length ? 'danger' : undefined} />
        <Stat icon="clock" label="Para hoy" value={dueToday?.length} sub="Vencen hoy" />
        <Stat icon="board" label="Issues abiertos" value={t?.open} sub={t ? `${t.issues} en total` : undefined} />
        <Stat icon="check" label="Completados" value={t?.done} sub={t && t.issues ? `${Math.round((t.done / t.issues) * 100)}% del total` : undefined} />
        <Stat icon="folder" label="Proyectos" value={t?.projects} />
        <Stat icon="user" label="Asignados a mí" value={t?.assigned_to_me} sub={t ? `${t.members} miembro${t.members === 1 ? '' : 's'}` : undefined} />
      </div>

      <div className="tf-grid tf-grid-2">
        <div className="tf-grid">
          <section className="tf-card">
            <div className="tf-card-head"><h2>Proyectos</h2><span className="tf-faint">{summary?.projects.length ?? ''}</span></div>
            {!summary && <div className="tf-card-body"><Skeleton h={14} /><Skeleton h={14} w="70%" style={{ marginTop: 10 }} /></div>}
            {summary?.projects.length === 0 && (
              <Empty icon="board" title="Sin proyectos todavía">
                <p className="tf-faint">{canManage(role) ? 'Creá un proyecto para empezar a cargar issues.' : 'Un propietario o admin puede crear el primero.'}</p>
              </Empty>
            )}
            {summary?.projects.map((p) => {
              const pct = p.total ? Math.round((p.done / p.total) * 100) : 0;
              return (
                <Link key={p.id} href={`/w/${workspaceId}/p/${p.id}`} className="tf-list-row">
                  <span className="tf-nav-key" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>{p.project_key}</span>
                  <span className="grow"><b style={{ fontWeight: 550 }}>{p.name}</b>{p.description && <span className="tf-faint"> · {p.description}</span>}</span>
                  <span style={{ width: 120 }} className="hide-sm"><span className="tf-progress" style={{ display: 'block' }}><span style={{ width: `${pct}%` }} /></span></span>
                  <span className="tf-faint" style={{ width: 70, textAlign: 'right' }}>{p.done}/{p.total}</span>
                </Link>
              );
            })}
          </section>

          <section className="tf-card">
            <div className="tf-card-head"><h2 id="vencimientos" tabIndex={-1}>Vencimientos</h2><span className="tf-faint">{due?.length ?? ''}</span></div>
            {!summary && <div className="tf-card-body"><Skeleton h={14} /></div>}
            {due?.length === 0 && <Empty icon="clock" title="Nada por vencer"><p className="tf-faint">Los issues abiertos con fecha vencida o de los próximos días aparecen acá.</p></Empty>}
            {due?.map((i) => (
              <Link key={i.id} href={`/w/${workspaceId}/p/${i.project_id}?issue=${i.id}`} className="tf-list-row">
                <PriorityTag value={i.priority} showLabel={false} />
                <span className="tf-key">{i.key}</span>
                <span className="grow">{i.title}</span>
                <DueChip due={i.due_date} today={today} />
              </Link>
            ))}
          </section>

          <section className="tf-card">
            <div className="tf-card-head"><h2 id="mis-tareas" tabIndex={-1}>Mis issues abiertos</h2></div>
            {!summary && <div className="tf-card-body"><Skeleton h={14} /></div>}
            {summary?.my_issues.length === 0 && <Empty icon="check" title="Nada asignado a vos"><p className="tf-faint">Cuando te asignen un issue aparece acá.</p></Empty>}
            {summary?.my_issues.map((i) => (
              <Link key={i.id} href={`/w/${workspaceId}/p/${i.project_id}?issue=${i.id}`} className="tf-list-row">
                <PriorityTag value={i.priority} showLabel={false} />
                <span className="tf-key">{i.key}</span>
                <span className="grow">{i.title}</span>
                {i.status && <span className="tf-chip">{i.status}</span>}
              </Link>
            ))}
          </section>
        </div>

        <div className="tf-grid">
          <section className="tf-card">
            <div className="tf-card-head"><h2>Abiertos por prioridad</h2><span className="tf-faint">{openTotal}</span></div>
            <div className="tf-card-body">
              {!summary ? <Skeleton h={10} /> : (
                <>
                  <div className="tf-stackbar" role="img" aria-label={openByPrio.map(([p, n]) => `${PRIORITY_LABEL[p]}: ${n}`).join(', ')}>
                    {openByPrio.map(([p, n]) => n > 0 && <span key={p} style={{ width: `${(n / openTotal) * 100}%`, background: PRIO_COLOR[p] }} />)}
                  </div>
                  <div className="tf-legend">
                    {openByPrio.map(([p, n]) => (
                      <span key={p}><span className="tf-chip-dot" style={{ background: PRIO_COLOR[p] }} />{PRIORITY_LABEL[p]} <b>{n}</b></span>
                    ))}
                  </div>
                </>
              )}
            </div>
          </section>

          <section className="tf-card">
            <div className="tf-card-head"><h2>Actividad reciente</h2></div>
            {!summary && <div className="tf-card-body"><Skeleton h={14} /><Skeleton h={14} style={{ marginTop: 10 }} /></div>}
            {summary?.activity.length === 0 && <Empty icon="activity" title="Sin actividad"><p className="tf-faint">Los cambios del equipo aparecen acá.</p></Empty>}
            <ul className="tf-feed">
              {summary?.activity.map((a) => {
                const d = describeActivity(a, undefined, (id) => summary.projects.find((p) => p.id === id)?.project_key);
                const projectId = a.changed_fields?.project_id as string | undefined;
                const href = a.issue_id && projectId ? `/w/${workspaceId}/p/${projectId}?issue=${a.issue_id}` : projectId ? `/w/${workspaceId}/p/${projectId}` : undefined;
                return (
                  <li key={a.id}>
                    <Avatar person={a.actor} />
                    <div style={{ minWidth: 0 }}>
                      <div className="what"><b>{personName(a.actor)}</b> {d.verb}{' '}
                        {href ? <Link href={href}>{d.target}</Link> : <span>{d.target}</span>}
                      </div>
                      <span className="tf-faint">{timeAgo(a.createdAt)}</span>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        </div>
      </div>

      {creating && (
        <Modal
          title="Nuevo proyecto"
          onClose={closeCreate}
          footer={<>
            <button className="tf-btn tf-btn-ghost" disabled={busy} onClick={closeCreate}>Cancelar</button>
            <button className="tf-btn" form="project-form" disabled={busy}>{busy ? 'Creando…' : 'Crear proyecto'}</button>
          </>}
        >
          <form id="project-form" onSubmit={createProject} noValidate aria-busy={busy} style={{ display: 'grid', gap: 14 }}>
            {formError && <div className="tf-alert tf-alert-error" role="alert" style={{ margin: 0 }}>{formError}</div>}
            <div className="tf-field">
              <label className="tf-label" htmlFor="p-name">Nombre</label>
              <input id="p-name" className="tf-input" autoFocus maxLength={100} placeholder="Ej.: Web App" value={form.name}
                aria-required="true" {...fieldProps('name')}
                onChange={(e) => {
                  const name = e.target.value;
                  const suggested = suggestKey(name);
                  setForm((f) => ({ ...f, name, project_key: f.project_key && f.project_key !== suggestKey(f.name) ? f.project_key : suggested }));
                }} />
              {fieldErrors.name && <span id="p-name-error" className="tf-field-error">{fieldErrors.name}</span>}
            </div>
            <div className="tf-field">
              <label className="tf-label" htmlFor="p-key">Clave</label>
              <input id="p-key" className="tf-input tf-mono" maxLength={10} placeholder="WEB" value={form.project_key}
                aria-required="true" {...fieldProps('project_key')}
                onChange={(e) => setForm({ ...form, project_key: e.target.value.toUpperCase() })} />
              {fieldErrors.project_key && <span id="p-project_key-error" className="tf-field-error">{fieldErrors.project_key}</span>}
              <span className="tf-faint">Prefijo de los issues: {form.project_key || 'KEY'}-1, {form.project_key || 'KEY'}-2…</span>
            </div>
            <div className="tf-field">
              <label className="tf-label" htmlFor="p-desc">Descripción (opcional)</label>
              <input id="p-desc" className="tf-input" maxLength={200} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            </div>
          </form>
        </Modal>
      )}
      </>)}
    </AppShell>
  );
}

const PROJECT_KEY = /^[A-Z][A-Z0-9]{0,9}$/;

function suggestKey(name: string) {
  return name.replace(/[^a-zA-Z0-9 ]/g, '').split(' ').filter(Boolean).map((w) => w[0]).join('').toUpperCase().replace(/^[0-9]+/, '').slice(0, 5); // la clave no puede empezar con número
}

function Stat({ icon, label, value, sub, tone }: { icon: 'folder' | 'clock' | 'check' | 'user' | 'alert' | 'board'; label: string; value?: number; sub?: string; tone?: 'danger' }) {
  return (
    <div className={`tf-card tf-stat${tone ? ` tf-stat-${tone}` : ''}`}>
      <div className="tf-stat-label"><Icon name={icon} size={14} />{label}</div>
      <div className="tf-stat-value">{value ?? <Skeleton h={30} w={50} />}</div>
      {sub && <div className="tf-stat-sub">{sub}</div>}
    </div>
  );
}
