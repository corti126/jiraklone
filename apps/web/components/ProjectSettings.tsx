'use client';

import { FormEvent, useEffect, useRef, useState } from 'react';
import { apiFetch, canManage, Issue, Status } from '../lib/api';
import { ErrorAlert, Icon, Modal, useConfirm } from './tf';

interface Props {
  base: string; // /api/workspaces/:ws/projects/:id
  project: { name: string; project_key: string; description?: string | null };
  statuses: Status[];
  role?: string;
  onClose: () => void;
  /** Recargar proyecto, columnas e issues después de un cambio. */
  onChanged: () => void;
  onArchived: () => void;
}

/**
 * Ajustes del proyecto sobre endpoints que ya existían sin UI: datos del proyecto y columnas
 * (OWNER/ADMIN), issues archivados y archivar el proyecto (solo OWNER, igual que la API).
 */
export function ProjectSettings({ base, project, statuses, role, onClose, onChanged, onArchived }: Props) {
  const isOwner = role === 'OWNER';
  const manage = canManage(role);
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(project.description ?? '');
  const [newColumn, setNewColumn] = useState('');
  const [names, setNames] = useState<Record<string, string>>({});
  const [archived, setArchived] = useState<Issue[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [confirmDialog, confirm] = useConfirm();

  useEffect(() => setNames(Object.fromEntries(statuses.map((s) => [s.id, s.name]))), [statuses]);

  const loadArchived = () =>
    apiFetch<{ issues: Issue[] }>(`${base}/issues?is_active=false&limit=100`)
      .then((r) => setArchived(r.issues))
      .catch((e) => setError((e as Error).message));
  useEffect(() => { if (isOwner) void loadArchived(); }, [isOwner, base]); // eslint-disable-line react-hooks/exhaustive-deps

  async function run(fn: () => Promise<unknown>, ok: string) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    setNotice('');
    try {
      await fn();
      setNotice(ok);
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  const saveProject = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) { setError('Ingresá un nombre.'); return; }
    void run(() => apiFetch(base, { method: 'PATCH', body: { name: name.trim(), description: description.trim() || null } }), 'Proyecto guardado.');
  };

  const addColumn = (e: FormEvent) => {
    e.preventDefault();
    const n = newColumn.trim();
    if (!n) return;
    const position = statuses.reduce((m, s) => Math.max(m, s.position), -1) + 1;
    void run(async () => {
      await apiFetch(`${base}/statuses`, { method: 'POST', body: { name: n, position } });
      setNewColumn('');
    }, `Columna "${n}" creada.`);
  };

  const renameColumn = (s: Status) => {
    const n = (names[s.id] ?? '').trim();
    if (!n || n === s.name) return;
    void run(() => apiFetch(`${base}/statuses/${s.id}`, { method: 'PATCH', body: { name: n } }), `Columna renombrada a "${n}".`);
  };

  const moveColumn = (i: number, dir: -1 | 1) => {
    const order = [...statuses];
    [order[i], order[i + dir]] = [order[i + dir], order[i]];
    // Renumera 0..n-1: con posiciones repetidas un simple intercambio no cambiaría el orden.
    void run(async () => {
      for (const [pos, st] of order.entries()) {
        if (st.position !== pos) await apiFetch(`${base}/statuses/${st.id}`, { method: 'PATCH', body: { position: pos } });
      }
    }, `Columna "${statuses[i].name}" movida.`);
  };

  const deleteColumn = async (s: Status) => {
    if (!(await confirm({ title: `Borrar la columna ${s.name}`, message: 'Solo se puede borrar si no tiene issues activos. Esta acción no se puede deshacer.', confirmLabel: 'Borrar columna' }))) return;
    void run(() => apiFetch(`${base}/statuses/${s.id}`, { method: 'DELETE' }), `Columna "${s.name}" borrada.`);
  };

  const restore = (issue: Issue) =>
    void run(async () => {
      await apiFetch(`${base}/issues/${issue.id}`, { method: 'PATCH', body: { is_active: true } });
      await loadArchived();
    }, `${project.project_key}-${issue.issue_number} restaurado.`);

  const archiveProject = async () => {
    if (!(await confirm({ title: `Archivar ${project.name}`, message: 'El proyecto y su tablero dejan de aparecer en el workspace.', confirmLabel: 'Archivar proyecto' }))) return;
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await apiFetch(base, { method: 'DELETE' });
      onArchived();
    } catch (e) {
      setError((e as Error).message);
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <Modal title="Ajustes del proyecto" onClose={onClose} footer={<button type="button" className="tf-btn tf-btn-ghost" onClick={onClose}>Cerrar</button>}>
      <ErrorAlert message={error} />
      <p className="sr-only" role="status">{notice}</p>
      {notice && <div className="tf-alert tf-alert-info" aria-hidden="true">{notice}</div>}

      {manage && (
        <form onSubmit={saveProject} className="tf-stack" style={{ display: 'grid', gap: 8, marginBottom: 18 }}>
          <h3 style={{ margin: 0, fontSize: 14 }}>Datos</h3>
          <label className="tf-label" htmlFor="ps-name">Nombre</label>
          <input id="ps-name" className="tf-input" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
          <label className="tf-label" htmlFor="ps-desc">Descripción</label>
          <textarea id="ps-desc" className="tf-input" rows={2} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} />
          <p className="tf-faint" style={{ margin: 0 }}>La clave {project.project_key} no se cambia: ya identifica a los issues existentes.</p>
          <div><button className="tf-btn tf-btn-sm" disabled={busy}>Guardar</button></div>
        </form>
      )}

      {manage && (
        <section aria-labelledby="ps-cols" style={{ marginBottom: 18 }}>
          <h3 id="ps-cols" style={{ margin: '0 0 8px', fontSize: 14 }}>Columnas</h3>
          <ul style={{ listStyle: 'none', padding: 0, margin: '0 0 8px', display: 'grid', gap: 6 }}>
            {statuses.map((s, i) => (
              <li key={s.id} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <input className="tf-input" aria-label={`Nombre de la columna ${s.name}`} maxLength={50} value={names[s.id] ?? ''}
                  onChange={(e) => setNames({ ...names, [s.id]: e.target.value })}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); renameColumn(s); } }} />
                <button type="button" className="tf-btn tf-btn-ghost tf-btn-sm" disabled={busy || (names[s.id] ?? '').trim() === s.name || !(names[s.id] ?? '').trim()} onClick={() => renameColumn(s)}>Renombrar</button>
                <button type="button" className="tf-icon-btn" aria-label={`Subir ${s.name}`} disabled={busy || i === 0} onClick={() => moveColumn(i, -1)}>↑</button>
                <button type="button" className="tf-icon-btn" aria-label={`Bajar ${s.name}`} disabled={busy || i === statuses.length - 1} onClick={() => moveColumn(i, 1)}>↓</button>
                <button type="button" className="tf-icon-btn" aria-label={`Borrar ${s.name}`} disabled={busy} onClick={() => void deleteColumn(s)}><Icon name="x" size={15} /></button>
              </li>
            ))}
          </ul>
          <form onSubmit={addColumn} style={{ display: 'flex', gap: 6 }}>
            <input className="tf-input" aria-label="Nombre de la nueva columna" placeholder="Nueva columna" maxLength={50} value={newColumn} onChange={(e) => setNewColumn(e.target.value)} />
            <button className="tf-btn tf-btn-sm" disabled={busy || !newColumn.trim()}>Agregar</button>
          </form>
        </section>
      )}

      {isOwner && (
        <section aria-labelledby="ps-archived" style={{ marginBottom: 18 }}>
          <h3 id="ps-archived" style={{ margin: '0 0 8px', fontSize: 14 }}>Issues archivados</h3>
          {archived === null ? <p className="tf-faint">Cargando…</p> : archived.length === 0 ? <p className="tf-faint">No hay issues archivados.</p> : (
            <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 6 }}>
              {archived.map((i) => (
                <li key={i.id} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <span className="tf-key">{project.project_key}-{i.issue_number}</span>
                  <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{i.title}</span>
                  <button type="button" className="tf-btn tf-btn-ghost tf-btn-sm" disabled={busy} onClick={() => restore(i)}>Restaurar</button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {isOwner && (
        <section aria-labelledby="ps-danger">
          <h3 id="ps-danger" style={{ margin: '0 0 8px', fontSize: 14 }}>Archivar proyecto</h3>
          <button type="button" className="tf-btn tf-btn-danger tf-btn-sm" disabled={busy} onClick={() => void archiveProject()}>Archivar proyecto</button>
        </section>
      )}
      {confirmDialog}
    </Modal>
  );
}
