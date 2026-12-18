'use client';

import { FormEvent, KeyboardEvent, useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity, apiFetch, canEditIssues, canManage, canMoveIssues, Comment, describeActivity, Issue, Label, Member,
  personName, PRIORITIES, PRIORITY_LABEL, Status, timeAgo,
} from '../lib/api';
import { Avatar, Icon, LabelChip, Skeleton, useConfirm, useFocusTrap } from './tf';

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

// Límites de la API (routes/issues.ts e issueExtras.ts).
const MAX_DESCRIPTION = 20000;
const MAX_COMMENT = 5000;
const TABS = ['comments', 'activity'] as const;
type Tab = typeof TABS[number];

const DATE_FMT = new Intl.DateTimeFormat('es-AR', { dateStyle: 'medium', timeStyle: 'short' });

function DateRow({ label, value }: { label: string; value?: string | null }) {
  if (!value) return null;
  return (
    <div className="tf-drawer-date">
      <dt>{label}</dt>
      <dd><time dateTime={value} title={timeAgo(value)}>{DATE_FMT.format(new Date(value))}</time></dd>
    </div>
  );
}

/** Panel lateral de un issue: edición de campos, labels, comentarios y actividad. */
export function IssueDrawer({ issue, projectKey, base, role, userId, statuses, members, labels, issueLabelIds, onClose, onChanged }: Props) {
  const url = `${base}/issues/${issue.id}`;
  const issueKey = `${projectKey}-${issue.issue_number}`;
  const [title, setTitle] = useState(issue.title);
  const [description, setDescription] = useState(issue.description ?? '');
  const [tab, setTab] = useState<Tab>('comments');
  const [comments, setComments] = useState<Comment[] | null>(null);
  const [activity, setActivity] = useState<Activity[] | null>(null);
  const [sideError, setSideError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  // Una operación a la vez: evita PATCH en carrera, comentarios duplicados y doble archivado.
  const [busy, setBusy] = useState<string | null>(null);
  const busyRef = useRef(false); // el estado llega en el próximo render; el ref corta un doble disparo en el mismo tick
  const [saved, setSaved] = useState<string | null>(null);
  const [confirmDialog, confirm] = useConfirm();
  const savedTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const cancelTitle = useRef(false); // Escape en el título: el blur que sigue no debe guardar

  const editable = canEditIssues(role);
  const movable = canMoveIssues(role);
  const memberOf = (id?: string | null) => members.find((m) => m.user_id === id)?.profile ?? null;
  const statusName = (id: string) => statuses.find((s) => s.id === id)?.name;

  // Un efecto por campo: guardar el título no debe pisar una descripción que se está escribiendo.
  useEffect(() => { setTitle(issue.title); }, [issue.id, issue.title]);
  useEffect(() => { setDescription(issue.description ?? ''); }, [issue.id, issue.description]);
  useEffect(() => () => clearTimeout(savedTimer.current), []);

  // Cada carga lleva el id del issue: si el panel ya muestra otro, la respuesta se descarta.
  const currentUrl = useRef(url);
  currentUrl.current = url;
  const loadSide = useCallback(async () => {
    const forUrl = url;
    setSideError(null);
    try {
      const [c, a] = await Promise.all([
        apiFetch<{ comments: Comment[] }>(`${forUrl}/comments`),
        apiFetch<{ activity: Activity[] }>(`${forUrl}/activity`),
      ]);
      if (currentUrl.current !== forUrl) return;
      setComments(c.comments);
      setActivity(a.activity);
    } catch (e) {
      if (currentUrl.current === forUrl) setSideError((e as Error).message);
    }
  }, [url]);

  useEffect(() => { setComments(null); setActivity(null); void loadSide(); }, [loadSide]);

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement) return;
      if (e.target instanceof Element && e.target.closest('.tf-modal')) return; // Escape cierra solo la confirmación
      void requestCloseRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  /** Corre una operación bloqueando el resto: true si salió bien, false si falló (el error queda visible), null si había otra en curso. */
  async function run(what: string, fn: () => Promise<void>, ok?: string): Promise<boolean | null> {
    if (busyRef.current) return null;
    busyRef.current = true;
    setBusy(what);
    setError(null);
    setSaved(null);
    try {
      await fn();
      if (ok) {
        setSaved(ok);
        clearTimeout(savedTimer.current);
        savedTimer.current = setTimeout(() => setSaved(null), 3000);
      }
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }

  const patch = (body: Partial<Issue>, ok = 'Cambios guardados') =>
    run('patch', async () => {
      const r = await apiFetch<{ issue: Issue }>(url, { method: 'PATCH', body });
      onChanged({ ...issue, ...r.issue });
      void loadSide();
    }, ok);

  async function saveTitle() {
    const next = title.trim();
    if (!next || next === issue.title) { setTitle(issue.title); return; }
    // Solo si la API lo rechazó se vuelve al valor guardado; si había otra operación, se conserva lo escrito.
    if ((await patch({ title: next }, 'Título guardado')) === false) setTitle(issue.title);
  }

  function toggleLabel(id: string) {
    const next = issueLabelIds.includes(id) ? issueLabelIds.filter((x) => x !== id) : [...issueLabelIds, id];
    return run('labels', async () => {
      await apiFetch(`${url}/labels`, { method: 'PUT', body: { label_ids: next } });
      onChanged(issue, next);
      void loadSide();
    }, 'Labels guardadas');
  }

  function addComment(e?: FormEvent) {
    e?.preventDefault();
    const content = draft.trim();
    if (!content) return;
    return run('comment', async () => {
      await apiFetch(`${url}/comments`, { method: 'POST', body: { content } });
      setDraft('');
      await loadSide();
    }, 'Comentario publicado');
  }

  async function deleteComment(c: Comment) {
    if (busyRef.current) return; // no pedir confirmación de algo que no se va a ejecutar
    if (!(await confirm({ title: 'Borrar comentario', message: '¿Borrar este comentario? No se puede deshacer.', confirmLabel: 'Borrar' }))) return;
    if (busyRef.current) { setError('Hay otra operación en curso. Probá de nuevo en un momento.'); return; } // p. ej. el blur del título guardó
    return run('delete-comment', async () => {
      await apiFetch(`${url}/comments/${c.id}`, { method: 'DELETE' });
      await loadSide();
    }, 'Comentario borrado');
  }

  async function archive() {
    if (busyRef.current) return;
    if (!(await confirm({ title: `Archivar ${issueKey}`, message: 'Deja de aparecer en el tablero.', confirmLabel: 'Archivar' }))) return;
    if (busyRef.current) { setError('Hay otra operación en curso. Probá de nuevo en un momento.'); return; } // p. ej. el blur del título guardó
    await run('archive', async () => {
      await apiFetch(url, { method: 'DELETE' });
      onChanged(null);
      onClose();
    });
  }

  // Pestañas: patrón ARIA tablist con flechas, Inicio y Fin.
  const tabRefs = useRef<Record<Tab, HTMLButtonElement | null>>({ comments: null, activity: null });
  function onTabKey(e: KeyboardEvent<HTMLButtonElement>) {
    const i = TABS.indexOf(tab);
    const next = e.key === 'ArrowRight' ? TABS[(i + 1) % TABS.length]
      : e.key === 'ArrowLeft' ? TABS[(i - 1 + TABS.length) % TABS.length]
      : e.key === 'Home' ? TABS[0] : e.key === 'End' ? TABS[TABS.length - 1] : null;
    if (!next) return;
    e.preventDefault();
    setTab(next);
    tabRefs.current[next]?.focus();
  }

  const selectedLabels = labels.filter((l) => issueLabelIds.includes(l.id));
  const descDirty = description !== (issue.description ?? '');
  // Cerrar con cambios sin guardar (descripción o comentario) pide confirmación en vez de perderlos.
  async function requestClose() {
    if ((descDirty || draft.trim()) && !(await confirm({
      title: 'Descartar cambios',
      message: 'Hay una descripción o un comentario sin guardar. Si cerrás el panel se pierden.',
      confirmLabel: 'Descartar y cerrar',
    }))) return;
    onClose();
  }
  const requestCloseRef = useRef(requestClose);
  requestCloseRef.current = requestClose;
  const locked = busy !== null;
  const idp = `issue-${issue.id}`;

  const panelRef = useRef<HTMLElement>(null);
  useFocusTrap(panelRef);
  return (
    <>
      {confirmDialog}
      <div className="tf-drawer-bg" onClick={() => void requestClose()} aria-hidden="true" />
      <aside ref={panelRef} tabIndex={-1} className="tf-drawer" role="dialog" aria-modal="true" aria-label={`Issue ${issueKey}`} aria-busy={locked}>
        <div className="tf-drawer-head">
          <span className="tf-key" style={{ fontSize: 13 }}>{issueKey}</span>
          <span className="tf-save-state" role="status">
            {locked ? <><span className="tf-spinner tf-spinner-sm" aria-hidden="true" />{busy === 'archive' ? 'Archivando…' : 'Guardando…'}</>
              : saved ? <><Icon name="check" size={14} />{saved}</> : null}
          </span>
          <span style={{ flex: 1 }} />
          {role === 'OWNER' && <button type="button" className="tf-btn tf-btn-danger tf-btn-sm" disabled={locked} onClick={archive}><Icon name="trash" size={14} />Archivar</button>}
          <button type="button" className="tf-icon-btn" aria-label="Cerrar" onClick={() => void requestClose()}><Icon name="x" size={18} /></button>
        </div>

        <div className="tf-drawer-content">
          <div className="tf-drawer-main">
            {error && (
              <div className="tf-alert tf-alert-error tf-alert-dismiss" role="alert" style={{ margin: 0 }}>
                <span>{error}</span>
                <button type="button" className="tf-icon-btn" aria-label="Descartar error" onClick={() => setError(null)}><Icon name="x" size={14} /></button>
              </div>
            )}
            <input
              className="tf-title-input" aria-label="Título" value={title} readOnly={!editable} maxLength={500}
              onChange={(e) => setTitle(e.target.value)}
              onBlur={() => {
                if (cancelTitle.current) { cancelTitle.current = false; return; }
                if (editable) void saveTitle();
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                if (e.key === 'Escape') { cancelTitle.current = true; setTitle(issue.title); (e.target as HTMLInputElement).blur(); }
              }}
            />
            <div className="tf-field">
              <label className="tf-label" htmlFor="issue-desc">Descripción</label>
              <textarea
                id="issue-desc" className="tf-textarea" placeholder={editable ? 'Agregá contexto, criterios de aceptación…' : 'Sin descripción'}
                value={description} readOnly={!editable} maxLength={MAX_DESCRIPTION} aria-describedby={editable ? `${idp}-desc-count` : undefined}
                onChange={(e) => setDescription(e.target.value)}
              />
              {editable && (
                <div className="tf-drawer-row">
                  {descDirty && (
                    <>
                      <button type="button" className="tf-btn tf-btn-sm" disabled={locked} onClick={() => patch({ description: description || null }, 'Descripción guardada')}>
                        {busy === 'patch' ? 'Guardando…' : 'Guardar descripción'}
                      </button>
                      <button type="button" className="tf-btn tf-btn-ghost tf-btn-sm" disabled={locked} onClick={() => setDescription(issue.description ?? '')}>Descartar</button>
                    </>
                  )}
                  <span id={`${idp}-desc-count`} className="tf-faint tf-counter">{description.length.toLocaleString('es-AR')} / {MAX_DESCRIPTION.toLocaleString('es-AR')}</span>
                </div>
              )}
            </div>

            <div>
              <div className="tf-tabs" role="tablist" aria-label="Comentarios y actividad">
                {TABS.map((t) => (
                  <button key={t} type="button" role="tab" id={`${idp}-tab-${t}`} aria-controls={`${idp}-panel-${t}`}
                    aria-selected={tab === t} tabIndex={tab === t ? 0 : -1} className={`tf-tab${tab === t ? ' on' : ''}`}
                    ref={(el) => { tabRefs.current[t] = el; }} onClick={() => setTab(t)} onKeyDown={onTabKey}>
                    {t === 'comments' ? `Comentarios${comments ? ` (${comments.length})` : ''}` : 'Actividad'}
                  </button>
                ))}
              </div>

              {sideError && (
                <div className="tf-alert tf-alert-error" role="alert" style={{ margin: '14px 0 0' }}>
                  No se pudieron cargar los comentarios y la actividad. {sideError}{' '}
                  <button type="button" className="tf-link-btn" onClick={() => void loadSide()}>Reintentar</button>
                </div>
              )}

              <div role="tabpanel" id={`${idp}-panel-comments`} aria-labelledby={`${idp}-tab-comments`} hidden={tab !== 'comments'}
                className="tf-drawer-panel">
                {!comments && !sideError && <Skeleton h={40} />}
                {comments?.length === 0 && <p className="tf-faint" style={{ margin: 0 }}>Todavía no hay comentarios.</p>}
                {comments?.map((c) => (
                  <div key={c.id} className="tf-comment">
                    <Avatar person={c.author} />
                    <div className="tf-comment-body">
                      <div className="tf-comment-meta">
                        <b>{personName(c.author)}</b>
                        <time className="tf-faint" dateTime={c.createdAt} title={DATE_FMT.format(new Date(c.createdAt))}>{timeAgo(c.createdAt)}</time>
                        {c.is_edited && <span className="tf-faint">(editado)</span>}
                        <span style={{ flex: 1 }} />
                        {(c.author.id === userId || canManage(role)) && (
                          <button type="button" className="tf-link-btn tf-link-danger" disabled={locked}
                            aria-label={`Borrar comentario de ${personName(c.author)}`} onClick={() => deleteComment(c)}>Borrar</button>
                        )}
                      </div>
                      <p>{c.content}</p>
                    </div>
                  </div>
                ))}
                {editable && (
                  <form onSubmit={addComment} className="tf-comment-form">
                    <textarea className="tf-textarea" style={{ minHeight: 70 }} placeholder="Escribí un comentario…" aria-label="Nuevo comentario"
                      aria-describedby={`${idp}-comment-help`} maxLength={MAX_COMMENT} value={draft} readOnly={busy === 'comment'}
                      onChange={(e) => setDraft(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void addComment(); }} />
                    <div className="tf-drawer-row">
                      <span id={`${idp}-comment-help`} className="tf-faint">Ctrl + Enter para enviar · máximo {MAX_COMMENT.toLocaleString('es-AR')} caracteres</span>
                      <span style={{ flex: 1 }} />
                      <button type="submit" className="tf-btn tf-btn-sm" disabled={!draft.trim() || locked}>
                        {busy === 'comment' ? 'Publicando…' : 'Comentar'}
                      </button>
                    </div>
                  </form>
                )}
              </div>

              <div role="tabpanel" id={`${idp}-panel-activity`} aria-labelledby={`${idp}-tab-activity`} hidden={tab !== 'activity'}>
                <ul className="tf-feed" style={{ marginTop: 6 }}>
                  {!activity && !sideError && <li><Skeleton h={14} /></li>}
                  {activity?.length === 0 && <li className="tf-faint">Sin actividad registrada.</li>}
                  {activity?.map((a) => {
                    const d = describeActivity(a, statusName);
                    return (
                      <li key={a.id} style={{ paddingLeft: 0, paddingRight: 0 }}>
                        <Avatar person={a.actor} />
                        <div>
                          <div className="what"><b>{personName(a.actor)}</b> {d.verb} este issue</div>
                          <time className="tf-faint" dateTime={a.createdAt} title={DATE_FMT.format(new Date(a.createdAt))}>{timeAgo(a.createdAt)}</time>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </div>
          </div>

          <div className="tf-drawer-side">
            <h2 className="sr-only">Propiedades</h2>
            <div className="tf-field">
              <label className="tf-label" htmlFor="issue-status">Estado</label>
              <select id="issue-status" className="tf-select" value={issue.status_id ?? ''} disabled={!movable || locked}
                aria-describedby={movable ? undefined : `${idp}-perm`}
                onChange={(e) => patch({ status_id: e.target.value || null }, 'Estado actualizado')}>
                {!issue.status_id && <option value="">Sin estado</option>}
                {statuses.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
            <div className="tf-field">
              <label className="tf-label" htmlFor="issue-prio">Prioridad</label>
              <select id="issue-prio" className="tf-select" value={issue.priority} disabled={!editable || locked}
                onChange={(e) => patch({ priority: e.target.value as Issue['priority'] }, 'Prioridad actualizada')}>
                {PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}
              </select>
            </div>
            <div className="tf-field">
              <label className="tf-label" htmlFor="issue-due">Vencimiento</label>
              <input id="issue-due" type="date" className="tf-input" value={issue.due_date?.slice(0, 10) ?? ''} disabled={!editable || locked}
                onChange={(e) => patch({ due_date: e.target.value || null }, e.target.value ? 'Vencimiento guardado' : 'Vencimiento quitado')} />
            </div>
            <div className="tf-field">
              <label className="tf-label" htmlFor="issue-assignee">Responsable</label>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Avatar person={memberOf(issue.assignee_id)} />
                <select id="issue-assignee" className="tf-select" value={issue.assignee_id ?? ''} disabled={!movable || locked}
                  aria-describedby={movable ? undefined : `${idp}-perm`}
                  onChange={(e) => patch({ assignee_id: e.target.value || null }, 'Responsable actualizado')}>
                  <option value="">Sin asignar</option>
                  {members.filter((m) => m.role !== 'GUEST').map((m) => <option key={m.user_id} value={m.user_id}>{personName(m.profile)}</option>)}
                </select>
              </div>
            </div>
            {!movable && <p id={`${idp}-perm`} className="tf-faint" style={{ margin: 0 }}>Solo propietarios y admins cambian el estado y el responsable.</p>}
            <div className="tf-field">
              <span className="tf-label" id={`${idp}-labels`}>Labels</span>
              {labels.length === 0 && <span className="tf-faint">No hay labels en este workspace.</span>}
              {editable ? (
                <div className="tf-label-pick" role="group" aria-labelledby={`${idp}-labels`}>
                  {labels.map((l) => {
                    const on = issueLabelIds.includes(l.id);
                    const color = l.color ?? '#6366f1';
                    return (
                      <button key={l.id} type="button" className={`tf-chip${on ? ' on' : ''}`} aria-pressed={on} disabled={locked}
                        style={on ? { background: `${color}1f`, borderColor: color } : undefined} onClick={() => toggleLabel(l.id)}>
                        {on ? <Icon name="check" size={12} /> : <span className="tf-chip-dot" style={{ background: color }} />}{l.name}
                      </button>
                    );
                  })}
                </div>
              ) : selectedLabels.length > 0 && <div className="tf-labels">{selectedLabels.map((l) => <LabelChip key={l.id} label={l} />)}</div>}
            </div>
            <dl className="tf-drawer-dates">
              <DateRow label="Creado" value={issue.createdAt} />
              <DateRow label="Actualizado" value={issue.updatedAt} />
              <DateRow label="Resuelto" value={issue.resolved_at} />
            </dl>
          </div>
        </div>
      </aside>
    </>
  );
}
