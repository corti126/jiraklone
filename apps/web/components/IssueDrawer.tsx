'use client';

import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity, apiFetch, canEditIssues, canManage, canMoveIssues, Comment, describeActivity, Issue, Label, Member,
  personName, PRIORITIES, PRIORITY_LABEL, Status, timeAgo,
} from '../lib/api';
import { Avatar, Icon, LabelChip, Skeleton, useFocusTrap } from './tf';

interface Props {
  issue: Issue;
  projectKey: string;
  base: string; // /api/workspaces/:ws/projects/:project
  role?: string;
  userId?: string;
  statuses: Status[];
  members: Member[];
  labels: Label[];
  issueLabelIds: string[];
  onClose: () => void;
  onChanged: (issue: Issue | null, labelIds?: string[]) => void; // null = archivado
}

/** Panel lateral de un issue: edición de campos, labels, comentarios y actividad. */
export function IssueDrawer({ issue, projectKey, base, role, userId, statuses, members, labels, issueLabelIds, onClose, onChanged }: Props) {
  const url = `${base}/issues/${issue.id}`;
  const [title, setTitle] = useState(issue.title);
  const [description, setDescription] = useState(issue.description ?? '');
  const [tab, setTab] = useState<'comments' | 'activity'>('comments');
  const [comments, setComments] = useState<Comment[] | null>(null);
  const [activity, setActivity] = useState<Activity[] | null>(null);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [labelsBusy, setLabelsBusy] = useState(false);

  const editable = canEditIssues(role);
  const movable = canMoveIssues(role);
  const memberOf = (id?: string | null) => members.find((m) => m.user_id === id)?.profile ?? null;
  const statusName = (id: string) => statuses.find((s) => s.id === id)?.name;

  useEffect(() => { setTitle(issue.title); setDescription(issue.description ?? ''); }, [issue.id, issue.title, issue.description]);

  // Cada carga lleva el id del issue: si el panel ya muestra otro, la respuesta se descarta.
  const currentUrl = useRef(url);
  currentUrl.current = url;
  const loadSide = useCallback(async () => {
    const forUrl = url;
    try {
      const [c, a] = await Promise.all([
        apiFetch<{ comments: Comment[] }>(`${forUrl}/comments`),
        apiFetch<{ activity: Activity[] }>(`${forUrl}/activity`),
      ]);
      if (currentUrl.current !== forUrl) return;
      setComments(c.comments);
      setActivity(a.activity);
    } catch (e) {
      if (currentUrl.current === forUrl) setError((e as Error).message);
    }
  }, [url]);

  useEffect(() => { setComments(null); setActivity(null); void loadSide(); }, [loadSide]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !(e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement)) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function patch(body: Partial<Issue>) {
    setSaving(true);
    setError(null);
    try {
      const r = await apiFetch<{ issue: Issue }>(url, { method: 'PATCH', body });
      onChanged({ ...issue, ...r.issue });
      void loadSide();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function toggleLabel(id: string) {
    if (labelsBusy) return; // un PUT a la vez: el siguiente parte del conjunto ya guardado
    const next = issueLabelIds.includes(id) ? issueLabelIds.filter((x) => x !== id) : [...issueLabelIds, id];
    setError(null);
    setLabelsBusy(true);
    try {
      await apiFetch(`${url}/labels`, { method: 'PUT', body: { label_ids: next } });
      onChanged(issue, next);
      void loadSide();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLabelsBusy(false);
    }
  }

  async function addComment(e: FormEvent) {
    e.preventDefault();
    if (!draft.trim()) return;
    setError(null);
    try {
      await apiFetch(`${url}/comments`, { method: 'POST', body: { content: draft.trim() } });
      setDraft('');
      void loadSide();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function deleteComment(id: string) {
    if (!confirm('¿Borrar este comentario?')) return;
    try {
      await apiFetch(`${url}/comments/${id}`, { method: 'DELETE' });
      void loadSide();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function archive() {
    if (!confirm(`¿Archivar ${projectKey}-${issue.issue_number}? Deja de aparecer en el tablero.`)) return;
    try {
      await apiFetch(url, { method: 'DELETE' });
      onChanged(null);
      onClose();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const selectedLabels = labels.filter((l) => issueLabelIds.includes(l.id));

  const panelRef = useRef<HTMLElement>(null);
  useFocusTrap(panelRef);
  return (
    <>
      <div className="tf-drawer-bg" onClick={onClose} />
      <aside ref={panelRef} tabIndex={-1} className="tf-drawer" role="dialog" aria-modal="true" aria-label={`Issue ${projectKey}-${issue.issue_number}`}>
        <div className="tf-drawer-head">
          <span className="tf-key" style={{ fontSize: 13 }}>{projectKey}-{issue.issue_number}</span>
          {saving && <span className="tf-faint">Guardando…</span>}
          <span style={{ flex: 1 }} />
          {role === 'OWNER' && <button className="tf-btn tf-btn-danger tf-btn-sm" onClick={archive}><Icon name="trash" size={14} />Archivar</button>}
          <button className="tf-icon-btn" aria-label="Cerrar" onClick={onClose}><Icon name="x" size={18} /></button>
        </div>

        <div className="tf-drawer-content">
          <div className="tf-drawer-main">
            {error && <div className="tf-alert tf-alert-error" style={{ margin: 0 }}>{error}</div>}
            <input
              className="tf-title-input" aria-label="Título" value={title} disabled={!editable} maxLength={500}
              onChange={(e) => setTitle(e.target.value)}
              onBlur={() => { if (title.trim() && title.trim() !== issue.title) void patch({ title: title.trim() }); else setTitle(issue.title); }}
              onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
            />
            <div className="tf-field">
              <label className="tf-label" htmlFor="issue-desc">Descripción</label>
              <textarea
                id="issue-desc" className="tf-textarea" placeholder={editable ? 'Agregá contexto, criterios de aceptación…' : 'Sin descripción'}
                value={description} disabled={!editable} onChange={(e) => setDescription(e.target.value)}
              />
              {editable && description !== (issue.description ?? '') && (
                <div style={{ display: 'flex', gap: 8 }}>
                  <button className="tf-btn tf-btn-sm" onClick={() => patch({ description: description || null })}>Guardar descripción</button>
                  <button className="tf-btn tf-btn-ghost tf-btn-sm" onClick={() => setDescription(issue.description ?? '')}>Descartar</button>
                </div>
              )}
            </div>

            <div>
              <div className="tf-tabs" role="tablist">
                <button role="tab" aria-selected={tab === 'comments'} className={`tf-tab${tab === 'comments' ? ' on' : ''}`} onClick={() => setTab('comments')}>
                  Comentarios {comments ? `(${comments.length})` : ''}
                </button>
                <button role="tab" aria-selected={tab === 'activity'} className={`tf-tab${tab === 'activity' ? ' on' : ''}`} onClick={() => setTab('activity')}>Actividad</button>
              </div>

              {tab === 'comments' && (
                <div style={{ display: 'grid', gap: 12, paddingTop: 14 }}>
                  {!comments && <Skeleton h={40} />}
                  {comments?.length === 0 && <p className="tf-faint" style={{ margin: 0 }}>Todavía no hay comentarios.</p>}
                  {comments?.map((c) => (
                    <div key={c.id} className="tf-comment">
                      <Avatar person={c.author} />
                      <div className="tf-comment-body">
                        <div style={{ display: 'flex', gap: 8, alignItems: 'baseline' }}>
                          <b style={{ fontWeight: 600 }}>{personName(c.author)}</b>
                          <span className="tf-faint">{timeAgo(c.createdAt)}</span>
                          <span style={{ flex: 1 }} />
                          {(c.author.id === userId || canManage(role)) && (
                            <button className="tf-link-btn" style={{ color: 'var(--text-3)', fontSize: 12 }} onClick={() => deleteComment(c.id)}>Borrar</button>
                          )}
                        </div>
                        <p>{c.content}</p>
                      </div>
                    </div>
                  ))}
                  {editable && (
                    <form onSubmit={addComment} style={{ display: 'grid', gap: 8 }}>
                      <textarea className="tf-textarea" style={{ minHeight: 70 }} placeholder="Escribí un comentario…" aria-label="Nuevo comentario"
                        value={draft} onChange={(e) => setDraft(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void addComment(e as unknown as FormEvent); }} />
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span className="tf-faint">Ctrl + Enter para enviar</span>
                        <button className="tf-btn tf-btn-sm" disabled={!draft.trim()}>Comentar</button>
                      </div>
                    </form>
                  )}
                </div>
              )}

              {tab === 'activity' && (
                <ul className="tf-feed" style={{ marginTop: 6 }}>
                  {!activity && <li><Skeleton h={14} /></li>}
                  {activity?.length === 0 && <li className="tf-faint">Sin actividad registrada.</li>}
                  {activity?.map((a) => {
                    const d = describeActivity(a, statusName);
                    return (
                      <li key={a.id} style={{ paddingLeft: 0, paddingRight: 0 }}>
                        <Avatar person={a.actor} />
                        <div><div className="what"><b>{personName(a.actor)}</b> {d.verb} este issue</div><span className="tf-faint">{timeAgo(a.createdAt)}</span></div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>

          <div className="tf-drawer-side">
            <div className="tf-field">
              <label className="tf-label" htmlFor="issue-status">Estado</label>
              <select id="issue-status" className="tf-select" value={issue.status_id ?? ''} disabled={!movable}
                title={movable ? undefined : 'Solo propietarios y admins cambian el estado'}
                onChange={(e) => patch({ status_id: e.target.value || null })}>
                {!issue.status_id && <option value="">Sin estado</option>}
                {statuses.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
            <div className="tf-field">
              <label className="tf-label" htmlFor="issue-prio">Prioridad</label>
              <select id="issue-prio" className="tf-select" value={issue.priority} disabled={!editable}
                onChange={(e) => patch({ priority: e.target.value as Issue['priority'] })}>
                {PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}
              </select>
            </div>
            <div className="tf-field">
              <label className="tf-label" htmlFor="issue-assignee">Asignado</label>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Avatar person={memberOf(issue.assignee_id)} />
                <select id="issue-assignee" className="tf-select" value={issue.assignee_id ?? ''} disabled={!movable}
                  title={movable ? undefined : 'Solo propietarios y admins asignan issues'}
                  onChange={(e) => patch({ assignee_id: e.target.value || null })}>
                  <option value="">Sin asignar</option>
                  {members.filter((m) => m.role !== 'GUEST').map((m) => <option key={m.user_id} value={m.user_id}>{personName(m.profile)}</option>)}
                </select>
              </div>
            </div>
            <div className="tf-field">
              <span className="tf-label">Labels</span>
              {labels.length === 0 && <span className="tf-faint">No hay labels en este workspace.</span>}
              {editable ? (
                <div className="tf-label-pick">
                  {labels.map((l) => {
                    const on = issueLabelIds.includes(l.id);
                    const color = l.color ?? '#6366f1';
                    return (
                      <button key={l.id} type="button" className={`tf-chip${on ? ' on' : ''}`} aria-pressed={on} disabled={labelsBusy}
                        style={on ? { background: `${color}1f`, color } : undefined} onClick={() => toggleLabel(l.id)}>
                        <span className="tf-chip-dot" style={{ background: color }} />{l.name}
                      </button>
                    );
                  })}
                </div>
              ) : <div className="tf-labels">{selectedLabels.map((l) => <LabelChip key={l.id} label={l} />)}</div>}
            </div>
            {issue.createdAt && (
              <div className="tf-faint" style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>
                Creado {timeAgo(issue.createdAt)}<br />
                {issue.updatedAt && <>Actualizado {timeAgo(issue.updatedAt)}</>}
              </div>
            )}
          </div>
        </div>
      </aside>
    </>
  );
}
