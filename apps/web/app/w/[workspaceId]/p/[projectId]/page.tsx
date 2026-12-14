'use client';

import { useParams } from 'next/navigation';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { AppShell } from '../../../../../components/AppShell';
import { useAuthContext } from '../../../../../hooks/AuthContext';
import { apiFetch, canManage, Issue, PRIORITIES, Status } from '../../../../../lib/api';

const DEFAULT_COLUMNS = ['To Do', 'In Progress', 'Done'];
const NO_STATUS = '__none__';

/**
 * Tablero Kanban de un proyecto: columnas = project_status (GET .../statuses),
 * tarjetas = issues (GET .../issues). Mover una tarjeta = PATCH status_id.
 */
export default function BoardPage() {
  const { workspaceId, projectId } = useParams<{ workspaceId: string; projectId: string }>();
  const { token } = useAuthContext();
  const base = `/api/workspaces/${workspaceId}/projects/${projectId}`;

  const [wsName, setWsName] = useState('');
  const [role, setRole] = useState<string>();
  const [project, setProject] = useState<{ name: string; project_key: string } | null>(null);
  const [statuses, setStatuses] = useState<Status[]>([]);
  const [issues, setIssues] = useState<Issue[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [newIssue, setNewIssue] = useState({ title: '', priority: 'medium' as Issue['priority'] });
  const [editing, setEditing] = useState<Issue | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [ws, pr, st, is] = await Promise.all([
        apiFetch<{ workspace: { name: string }; user_role: string }>(`/api/workspaces/${workspaceId}`),
        apiFetch<{ project: { name: string; project_key: string } }>(base),
        apiFetch<{ statuses: Status[] }>(`${base}/statuses`),
        apiFetch<{ issues: Issue[] }>(`${base}/issues?limit=100`),
      ]);
      setWsName(ws.workspace.name);
      setRole(ws.user_role);
      setProject(pr.project);
      setStatuses(st.statuses);
      setIssues(is.issues);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [base, workspaceId]);

  useEffect(() => { if (token) void load(); }, [token, load]);

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const createDefaultColumns = () =>
    run(async () => {
      for (const [position, name] of DEFAULT_COLUMNS.entries()) {
        await apiFetch(`${base}/statuses`, { method: 'POST', body: { name, position } });
      }
    });

  const createIssue = (e: FormEvent) => {
    e.preventDefault();
    return run(async () => {
      await apiFetch(`${base}/issues`, {
        method: 'POST',
        body: { title: newIssue.title.trim(), priority: newIssue.priority, status_id: statuses[0]?.id },
      });
      setNewIssue({ title: '', priority: 'medium' });
    });
  };

  const moveIssue = (issueId: string, statusId: string | null) => {
    const issue = issues?.find((i) => i.id === issueId);
    if (!issue || issue.status_id === statusId) return;
    setIssues((prev) => prev?.map((i) => (i.id === issueId ? { ...i, status_id: statusId } : i)) ?? null);
    void run(() => apiFetch(`${base}/issues/${issueId}`, { method: 'PATCH', body: { status_id: statusId } }));
  };

  const saveEdit = (e: FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    const { id, title, description, priority, status_id } = editing;
    return run(async () => {
      await apiFetch(`${base}/issues/${id}`, {
        method: 'PATCH',
        body: { title: title.trim(), description: description || null, priority, status_id },
      });
      setEditing(null);
    });
  };

  const deleteIssue = () => {
    if (!editing || !confirm('¿Eliminar este issue?')) return;
    const id = editing.id;
    return run(async () => {
      await apiFetch(`${base}/issues/${id}`, { method: 'DELETE' });
      setEditing(null);
    });
  };

  const orphan = issues?.filter((i) => !i.status_id || !statuses.some((s) => s.id === i.status_id)) ?? [];
  const columns: { id: string; name: string }[] = [
    ...statuses.map((s) => ({ id: s.id, name: s.name })),
    ...(orphan.length ? [{ id: NO_STATUS, name: 'Sin estado' }] : []),
  ];
  const issuesIn = (colId: string) =>
    colId === NO_STATUS ? orphan : (issues ?? []).filter((i) => i.status_id === colId);

  return (
    <AppShell crumbs={[{ href: `/w/${workspaceId}`, label: wsName || '…' }, { label: project?.name ?? '…' }]}>
      <h1>{project ? `${project.name} (${project.project_key})` : 'Proyecto'}</h1>
      {error && <p className="tf-error">{error}</p>}

      {issues !== null && statuses.length === 0 && (
        canManage(role) ? (
          <p>
            El proyecto no tiene columnas.{' '}
            <button className="tf-btn" disabled={busy} onClick={createDefaultColumns}>Crear To Do / In Progress / Done</button>
          </p>
        ) : (
          <p className="tf-muted">El proyecto no tiene columnas; un OWNER o ADMIN debe crearlas.</p>
        )
      )}

      {role !== 'GUEST' && statuses.length > 0 && (
        <form className="tf-form" onSubmit={createIssue} style={{ marginBottom: '1rem' }}>
          <input className="tf-input" style={{ flex: 1, minWidth: 220 }} placeholder="Título del nuevo issue" value={newIssue.title} onChange={(e) => setNewIssue({ ...newIssue, title: e.target.value })} required maxLength={500} />
          <select className="tf-select" value={newIssue.priority} onChange={(e) => setNewIssue({ ...newIssue, priority: e.target.value as Issue['priority'] })}>
            {PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
          <button className="tf-btn" disabled={busy || !newIssue.title.trim()}>Crear issue</button>
        </form>
      )}

      {issues === null ? (
        <p className="tf-muted">Cargando…</p>
      ) : (
        <div className="tf-board">
          {columns.map((col) => (
            <section
              key={col.id}
              className={`tf-column${dropTarget === col.id ? ' tf-drop' : ''}`}
              onDragOver={(e) => { if (col.id !== NO_STATUS) { e.preventDefault(); setDropTarget(col.id); } }}
              onDragLeave={() => setDropTarget(null)}
              onDrop={(e) => { e.preventDefault(); setDropTarget(null); moveIssue(e.dataTransfer.getData('text/plain'), col.id); }}
              data-testid={`column-${col.name}`}
            >
              <div className="tf-column-head"><span>{col.name}</span><span className="tf-muted">{issuesIn(col.id).length}</span></div>
              {issuesIn(col.id).map((issue) => (
                <article
                  key={issue.id}
                  className="tf-issue"
                  draggable={role !== 'GUEST'}
                  onDragStart={(e) => e.dataTransfer.setData('text/plain', issue.id)}
                  onClick={() => setEditing({ ...issue })}
                >
                  <div className="tf-issue-key">
                    {project?.project_key}-{issue.issue_number}
                    <span className={`tf-prio tf-prio-${issue.priority}`}>{issue.priority}</span>
                  </div>
                  <div>{issue.title}</div>
                </article>
              ))}
            </section>
          ))}
        </div>
      )}

      {editing && (
        <div className="tf-modal-bg" onClick={() => setEditing(null)}>
          <form className="tf-modal" onClick={(e) => e.stopPropagation()} onSubmit={saveEdit}>
            <strong>{project?.project_key}-{editing.issue_number}</strong>
            <input className="tf-input" value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} required maxLength={500} disabled={role === 'GUEST'} />
            <textarea className="tf-textarea" placeholder="Descripción" value={editing.description ?? ''} onChange={(e) => setEditing({ ...editing, description: e.target.value })} disabled={role === 'GUEST'} />
            <div className="tf-row" style={{ justifyContent: 'flex-start' }}>
              <select className="tf-select" value={editing.priority} onChange={(e) => setEditing({ ...editing, priority: e.target.value as Issue['priority'] })} disabled={role === 'GUEST'}>
                {PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
              <select className="tf-select" value={editing.status_id ?? ''} onChange={(e) => setEditing({ ...editing, status_id: e.target.value || null })} disabled={role === 'GUEST'}>
                {statuses.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
            <div className="tf-row">
              {role !== 'GUEST' && <button type="button" className="tf-btn tf-btn-danger" onClick={deleteIssue} disabled={busy}>Eliminar</button>}
              <button type="button" className="tf-btn tf-btn-ghost" onClick={() => setEditing(null)}>Cerrar</button>
              {role !== 'GUEST' && <button className="tf-btn" disabled={busy}>Guardar</button>}
            </div>
          </form>
        </div>
      )}
    </AppShell>
  );
}
