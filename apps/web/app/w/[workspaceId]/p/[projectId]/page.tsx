'use client';

import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { FormEvent, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppShell } from '../../../../../components/AppShell';
import { IssueDrawer } from '../../../../../components/IssueDrawer';
import { ProjectSettings } from '../../../../../components/ProjectSettings';
import { Avatar, DueChip, Empty, ErrorAlert, Icon, LabelChip, LoadFailure, PriorityTag, Skeleton } from '../../../../../components/tf';
import { useAuthContext } from '../../../../../hooks/AuthContext';
import {
  apiFetch, canEditIssues, canManage, canMoveIssues, Issue, Label, Member, Priority, PRIORITIES, PRIORITY_LABEL, Status,
} from '../../../../../lib/api';

const DEFAULT_COLUMNS = [
  { name: 'To Do', color: '#98a2b3' },
  { name: 'In Progress', color: '#5b5bd6' },
  { name: 'Done', color: '#079455' },
];
const NO_STATUS = '__none__';

/**
 * Tablero Kanban de un proyecto. Columnas = project_status, tarjetas = issues.
 * Filtros de búsqueda, prioridad y asignado se resuelven en la API (GET .../issues);
 * el de label, en el cliente con los pares issue/label del workspace.
 * Mover una tarjeta = PATCH status_id (la API solo lo permite a OWNER/ADMIN).
 */
export default function BoardRoute() {
  return <Suspense fallback={null}><BoardPage /></Suspense>;
}

function BoardPage() {
  const { workspaceId, projectId } = useParams<{ workspaceId: string; projectId: string }>();
  const { token, user } = useAuthContext();
  const base = `/api/workspaces/${workspaceId}/projects/${projectId}`;

  const [wsName, setWsName] = useState('');
  const [role, setRole] = useState<string>();
  const [project, setProject] = useState<{ name: string; project_key: string; description?: string | null } | null>(null);
  const [statuses, setStatuses] = useState<Status[]>([]);
  const [issues, setIssues] = useState<Issue[] | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [labels, setLabels] = useState<Label[]>([]);
  const [issueLabels, setIssueLabels] = useState<Record<string, string[]>>({});
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  // El issue abierto se guarda aparte de la lista: no se cierra si un filtro lo oculta
  // ni depende de que esté entre los 100 primeros. La URL (?issue=) es la fuente de verdad.
  const searchParams = useSearchParams();
  const router = useRouter();
  // Copia local de ?issue=: router.replace es asíncrono y, al archivar, un openId viejo pediría el issue ya archivado (404).
  const [openId, setOpenId] = useState(searchParams.get('issue'));
  useEffect(() => setOpenId(searchParams.get('issue')), [searchParams]);
  const [openIssueObj, setOpenIssueObj] = useState<Issue | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  // Anuncio para lector de pantalla y tarjeta a enfocar tras moverla (se vuelve a montar en otra columna).
  const [announce, setAnnounce] = useState('');
  const [refocusId, setRefocusId] = useState<string | null>(null);
  const [quickAdd, setQuickAdd] = useState<{ col: string; title: string; priority: Priority } | null>(null);
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [prio, setPrio] = useState('');
  const [labelFilter, setLabelFilter] = useState('');
  const [mine, setMine] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  useEffect(() => { const t = setTimeout(() => setDebounced(search.trim()), 250); return () => clearTimeout(t); }, [search]);

  const issuesQuery = useMemo(() => {
    const q = new URLSearchParams({ limit: '100', is_active: 'true' });
    if (debounced) q.set('search', debounced);
    if (prio) q.set('priority', prio);
    if (mine && user?.id) q.set('assignee_id', user.id);
    return q.toString();
  }, [debounced, prio, mine, user?.id]);

  const loadMeta = useCallback(async () => {
    setLoadError(null);
    try {
      const ws = `/api/workspaces/${workspaceId}`;
      const [w, pr, st, mb, lb, il] = await Promise.all([
        apiFetch<{ workspace: { name: string }; user_role: string }>(ws),
        apiFetch<{ project: { name: string; project_key: string; description?: string | null } }>(base),
        apiFetch<{ statuses: Status[] }>(`${base}/statuses`),
        apiFetch<{ members: Member[] }>(`${ws}/members`),
        apiFetch<{ labels: Label[] }>(`${ws}/labels`),
        apiFetch<{ items: { issue_id: string; label_id: string }[] }>(`${ws}/issue-labels?project_id=${projectId}`),
      ]);
      setWsName(w.workspace.name);
      setRole(w.user_role);
      setProject(pr.project);
      setStatuses(st.statuses);
      setMembers(mb.members);
      setLabels(lb.labels);
      const map: Record<string, string[]> = {};
      for (const { issue_id, label_id } of il.items) (map[issue_id] ??= []).push(label_id);
      setIssueLabels(map);
    } catch (e) {
      setLoadError(e);
    }
  }, [base, workspaceId, projectId]);

  // Solo la última consulta aplica: con filtros rápidos una respuesta vieja puede llegar después.
  const issuesReq = useRef(0);
  const issuesLoaded = useRef(false);
  const loadIssues = useCallback(async () => {
    const req = ++issuesReq.current;
    try {
      const r = await apiFetch<{ issues: Issue[] }>(`${base}/issues?${issuesQuery}`);
      if (req !== issuesReq.current) return;
      issuesLoaded.current = true;
      setIssues(r.issues);
    } catch (e) {
      if (req !== issuesReq.current) return;
      // Con el tablero ya cargado, un fallo al filtrar se avisa sin reemplazar todo el tablero.
      if (issuesLoaded.current) setError((e as Error).message); else setLoadError(e);
    }
  }, [base, issuesQuery]);

  useEffect(() => { if (token) void loadMeta(); }, [token, loadMeta]);
  useEffect(() => { if (token) void loadIssues(); }, [token, loadIssues]);

  // ?issue=<id> abre el detalle (tarjetas, resumen y notificaciones, aun en la misma página)
  useEffect(() => {
    if (!openId) { setOpenIssueObj(null); return; }
    if (openIssueObj?.id === openId) return;
    const fromList = issues?.find((i) => i.id === openId);
    if (fromList) { setOpenIssueObj(fromList); return; }
    if (!token) return;
    let cancelled = false;
    apiFetch<{ issue: Issue }>(`${base}/issues/${openId}`)
      .then((r) => { if (!cancelled) setOpenIssueObj(r.issue.is_active === false ? null : r.issue); })
      .catch((e) => { if (!cancelled) { setError((e as Error).message); openIssue(null); } });
    return () => { cancelled = true; };
  }, [openId, issues, openIssueObj?.id, base, token]);
  const openIssue = (id: string | null) => {
    setOpenId(id);
    const q = new URLSearchParams(searchParams.toString());
    if (id) q.set('issue', id); else q.delete('issue');
    const qs = q.toString();
    router.replace(qs ? `?${qs}` : window.location.pathname, { scroll: false });
  };

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  // Saltea las columnas que ya existan y recarga siempre: un fallo a mitad de camino no deja la UI desfasada.
  const createDefaultColumns = () =>
    run(async () => {
      try {
        for (const [position, c] of DEFAULT_COLUMNS.entries()) {
          if (statuses.some((s) => s.name === c.name)) continue;
          await apiFetch(`${base}/statuses`, { method: 'POST', body: { name: c.name, color: c.color, position } });
        }
      } finally {
        await loadMeta();
      }
    });

  const submitQuickAdd = (e: FormEvent) => {
    e.preventDefault();
    if (!quickAdd?.title.trim()) return;
    const { col, title, priority } = quickAdd;
    return run(async () => {
      await apiFetch(`${base}/issues`, {
        method: 'POST',
        body: { title: title.trim(), priority, status_id: col === NO_STATUS ? undefined : col },
      });
      setQuickAdd({ col, title: '', priority: 'medium' });
      await loadIssues();
    });
  };

  useEffect(() => {
    if (!refocusId) return;
    document.querySelector<HTMLElement>(`[data-issue-id="${CSS.escape(refocusId)}"]`)?.focus();
    setRefocusId(null);
  }, [refocusId, issues]);

  // Mover no usa run(): no bloquea el resto del tablero (quick-add, otros movimientos) ni borra
  // el error de otro movimiento. Cada fallo revierte solo su tarjeta y nombra el issue.
  const moveIssue = async (issueId: string, statusId: string, keepFocus = false) => {
    const issue = issues?.find((i) => i.id === issueId);
    if (!issue || issue.status_id === statusId) return;
    const key = `${project?.project_key}-${issue.issue_number}`;
    const colName = statuses.find((s) => s.id === statusId)?.name ?? '';
    const previousStatus = issue.status_id;
    const setStatus = (value: string | null, from?: string | null) =>
      setIssues((prev) => prev?.map((i) => (i.id === issueId && (from === undefined || i.status_id === from) ? { ...i, status_id: value } : i)) ?? null);
    setStatus(statusId);
    if (keepFocus) setRefocusId(issueId);
    try {
      await apiFetch(`${base}/issues/${issueId}`, { method: 'PATCH', body: { status_id: statusId } });
      setAnnounce(`${key} movido a ${colName}`);
    } catch (e) {
      setStatus(previousStatus, statusId); // revertir solo si la tarjeta sigue donde la dejó este movimiento
      if (keepFocus) setRefocusId(issueId);
      setError(`No se pudo mover ${key}: ${(e as Error).message}`);
    }
  };

  const onIssueChanged = (changed: Issue | null, labelIds?: string[]) => {
    if (!changed) { setIssues((prev) => prev?.filter((i) => i.id !== openId) ?? null); setOpenIssueObj(null); return; }
    setOpenIssueObj(changed);
    setIssues((prev) => prev?.map((i) => (i.id === changed.id ? changed : i)) ?? null);
    if (labelIds) setIssueLabels((m) => ({ ...m, [changed.id]: labelIds }));
  };

  const visible = (issues ?? []).filter((i) => !labelFilter || issueLabels[i.id]?.includes(labelFilter));
  const orphan = visible.filter((i) => !i.status_id || !statuses.some((s) => s.id === i.status_id));
  const columns = [
    ...statuses.map((s) => ({ id: s.id, name: s.name, color: s.color ?? '#98a2b3' })),
    ...(orphan.length ? [{ id: NO_STATUS, name: 'Sin estado', color: '#d0d5dd' }] : []),
  ];
  const issuesIn = (colId: string) => (colId === NO_STATUS ? orphan : visible.filter((i) => i.status_id === colId));
  const memberOf = (id?: string | null) => members.find((m) => m.user_id === id)?.profile ?? null;
  const labelById = (id: string) => labels.find((l) => l.id === id);
  const filtersOn = !!(search || prio || labelFilter || mine);
  const editable = canEditIssues(role);
  const movable = canMoveIssues(role);

  // ?new=1 (botón "Nueva tarea" del sidebar): abre el alta rápida en la primera columna y limpia la URL.
  const wantsNew = searchParams.get('new') === '1';
  useEffect(() => {
    if (!wantsNew || !role || statuses.length === 0) return;
    if (editable) setQuickAdd({ col: statuses[0].id, title: '', priority: 'medium' });
    const q = new URLSearchParams(searchParams.toString());
    q.delete('new');
    const qs = q.toString();
    router.replace(qs ? `?${qs}` : window.location.pathname, { scroll: false });
  }, [wantsNew, role, statuses, editable, searchParams, router]);

  return (
    <AppShell
      workspaceId={workspaceId}
      wide
      crumbs={[{ href: '/dashboard', label: 'Workspaces' }, { href: `/w/${workspaceId}`, label: wsName || '…' }, { label: project?.name ?? '…' }]}
    >
      {loadError ? <LoadFailure error={loadError} what="El proyecto" onRetry={() => { void loadMeta(); void loadIssues(); }} /> : (<>
      <div className="tf-page-head" style={{ marginBottom: 14 }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {project && <span className="tf-nav-key" style={{ background: 'var(--accent-soft)', color: 'var(--accent)', fontSize: 12 }}>{project.project_key}</span>}
            <h1>{project?.name ?? <Skeleton h={28} w={200} />}</h1>
          </div>
          {project?.description && <p>{project.description}</p>}
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          {canManage(role) && project && (
            <button className="tf-btn tf-btn-ghost" onClick={() => setSettingsOpen(true)}>Ajustes del proyecto</button>
          )}
          {editable && statuses.length > 0 && (
            <button className="tf-btn" onClick={() => setQuickAdd({ col: statuses[0].id, title: '', priority: 'medium' })}><Icon name="plus" />Nuevo issue</button>
          )}
        </div>
      </div>

      <div className="tf-toolbar">
        <div className="tf-search">
          <Icon name="search" />
          <input className="tf-input" placeholder="Buscar por título…" aria-label="Buscar issues" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <select className="tf-select" aria-label="Filtrar por prioridad" value={prio} onChange={(e) => setPrio(e.target.value)}>
          <option value="">Todas las prioridades</option>
          {PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}
        </select>
        {labels.length > 0 && (
          <select className="tf-select" aria-label="Filtrar por label" value={labelFilter} onChange={(e) => setLabelFilter(e.target.value)}>
            <option value="">Todas las labels</option>
            {labels.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        )}
        <button className={`tf-toggle${mine ? ' on' : ''}`} aria-pressed={mine} onClick={() => setMine(!mine)}><Icon name="user" size={14} />Asignados a mí</button>
        {filtersOn && <button className="tf-link-btn" onClick={() => { setSearch(''); setPrio(''); setLabelFilter(''); setMine(false); }}>Limpiar filtros</button>}
        <span style={{ flex: 1 }} />
        {issues && <span className="tf-faint" aria-live="polite">{visible.length} issue{visible.length === 1 ? '' : 's'}</span>}
        {role === 'MEMBER' && <span className="tf-faint">· Solo propietarios y admins mueven tarjetas</span>}
      </div>

      <ErrorAlert message={error} />
      <p className="sr-only" role="status">{announce}</p>
      {issues?.length === 100 && (
        <div className="tf-alert tf-alert-info">Se muestran los primeros 100 issues. Usá la búsqueda o los filtros para encontrar el resto.</div>
      )}

      {issues !== null && statuses.length === 0 && (
        <div className="tf-card">
          <Empty icon="board" title="Este proyecto todavía no tiene columnas">
            {canManage(role) ? (
              <button className="tf-btn" style={{ marginTop: 8 }} disabled={busy} onClick={createDefaultColumns}>Crear To Do · In Progress · Done</button>
            ) : <p className="tf-faint">Un propietario o admin tiene que crearlas.</p>}
          </Empty>
        </div>
      )}

      {issues === null && !error && (
        <div className="tf-board">
          {[0, 1, 2].map((i) => (
            <div key={i} className="tf-column" style={{ padding: 12, gap: 8 }}>
              <Skeleton h={14} w="40%" /><Skeleton h={64} style={{ marginTop: 10 }} /><Skeleton h={64} style={{ marginTop: 8 }} />
            </div>
          ))}
        </div>
      )}

      {issues !== null && columns.length > 0 && (
        <div className="tf-board">
          {columns.map((col) => {
            const list = issuesIn(col.id);
            return (
              <section
                key={col.id}
                className={`tf-column${dropTarget === col.id ? ' tf-drop' : ''}`}
                aria-label={`Columna ${col.name}`}
                data-testid={`column-${col.name}`}
                onDragOver={(e) => { if (movable && col.id !== NO_STATUS) { e.preventDefault(); setDropTarget(col.id); } }}
                onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropTarget(null); }}
                onDrop={(e) => { e.preventDefault(); setDropTarget(null); void moveIssue(e.dataTransfer.getData('text/plain'), col.id); }}
              >
                <div className="tf-column-head">
                  <span className="tf-chip-dot" style={{ background: col.color }} />
                  <span>{col.name}</span>
                  <span className="count">{list.length}</span>
                  <span style={{ flex: 1 }} />
                  {editable && (
                    <button className="tf-icon-btn" style={{ width: 26, height: 26 }} aria-label={`Agregar issue en ${col.name}`}
                      onClick={() => setQuickAdd({ col: col.id, title: '', priority: 'medium' })}>
                      <Icon name="plus" size={15} />
                    </button>
                  )}
                </div>

                {quickAdd?.col === col.id && (
                  <form className="tf-quick-add" onSubmit={submitQuickAdd} style={{ flexDirection: 'column' }}>
                    <input className="tf-input" autoFocus placeholder="¿Qué hay que hacer?" aria-label="Título del nuevo issue" maxLength={500}
                      value={quickAdd.title} onChange={(e) => setQuickAdd({ ...quickAdd, title: e.target.value })}
                      onKeyDown={(e) => { if (e.key === 'Escape') setQuickAdd(null); }} />
                    <div style={{ display: 'flex', gap: 6 }}>
                      <select className="tf-select" style={{ height: 30, padding: '0 8px' }} aria-label="Prioridad" value={quickAdd.priority}
                        onChange={(e) => setQuickAdd({ ...quickAdd, priority: e.target.value as Priority })}>
                        {PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}
                      </select>
                      <button className="tf-btn tf-btn-sm" disabled={busy || !quickAdd.title.trim()}>Crear</button>
                      <button type="button" className="tf-btn tf-btn-ghost tf-btn-sm" onClick={() => setQuickAdd(null)}>Cancelar</button>
                    </div>
                  </form>
                )}

                <div className="tf-column-body">
                  {list.length === 0 && quickAdd?.col !== col.id && (
                    <p className="tf-faint" style={{ textAlign: 'center', margin: '14px 0' }}>{filtersOn ? 'Sin resultados' : 'Sin issues'}</p>
                  )}
                  {list.map((issue) => {
                    const ids = issueLabels[issue.id] ?? [];
                    return (
                      <article
                        key={issue.id}
                        data-issue-id={issue.id}
                        className={`tf-issue${dragging === issue.id ? ' dragging' : ''}`}
                        draggable={movable}
                        tabIndex={0}
                        aria-label={`${project?.project_key}-${issue.issue_number}: ${issue.title}`}
                        onDragStart={(e) => { e.dataTransfer.setData('text/plain', issue.id); setDragging(issue.id); }}
                        onDragEnd={() => setDragging(null)}
                        onClick={() => openIssue(issue.id)}
                        onKeyDown={(e) => {
                          if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openIssue(issue.id); }
                        }}
                      >
                        <div className="tf-issue-title">{issue.title}</div>
                        {ids.length > 0 && (
                          <div className="tf-labels">
                            {ids.map((id) => { const l = labelById(id); return l ? <LabelChip key={id} label={l} /> : null; })}
                          </div>
                        )}
                        <div className="tf-issue-meta">
                          <span className="tf-key">{project?.project_key}-{issue.issue_number}</span>
                          <PriorityTag value={issue.priority} showLabel={false} />
                          <DueChip due={issue.due_date} />
                          <span className="push"><Avatar person={memberOf(issue.assignee_id)} /></span>
                        </div>
                        {movable && statuses.length > 1 && (
                          // Alternativa al arrastre para teclado y pantallas táctiles (HTML5 DnD no funciona en táctil).
                          <select className="tf-select tf-issue-move" draggable={false} aria-label={`Mover ${project?.project_key}-${issue.issue_number} a`}
                            value={issue.status_id && statuses.some((s) => s.id === issue.status_id) ? issue.status_id : ''}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => { if (e.target.value) void moveIssue(issue.id, e.target.value, true); }}>
                            {!statuses.some((s) => s.id === issue.status_id) && <option value="">Sin estado</option>}
                            {statuses.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                          </select>
                        )}
                      </article>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {settingsOpen && project && (
        <ProjectSettings
          base={base}
          project={project}
          statuses={statuses}
          role={role}
          onClose={() => setSettingsOpen(false)}
          onChanged={() => { void loadMeta(); void loadIssues(); }}
          onArchived={() => router.push(`/w/${workspaceId}`)}
        />
      )}

      {openIssueObj && project && (
        <IssueDrawer
          issue={openIssueObj}
          projectKey={project.project_key}
          base={base}
          role={role}
          userId={user?.id}
          statuses={statuses}
          members={members}
          labels={labels}
          issueLabelIds={issueLabels[openIssueObj.id] ?? []}
          onClose={() => openIssue(null)}
          onChanged={onIssueChanged}
        />
      )}
      </>)}
    </AppShell>
  );
}
