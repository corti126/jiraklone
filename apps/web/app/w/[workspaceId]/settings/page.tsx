'use client';

import { useParams } from 'next/navigation';
import { FormEvent, KeyboardEvent, useCallback, useEffect, useRef, useState } from 'react';
import { AppShell } from '../../../../components/AppShell';
import { Avatar, Empty, ErrorAlert, Icon, LabelChip, LoadFailure, ROLE_LABEL, RoleChip, Skeleton, useConfirm } from '../../../../components/tf';
import { useAuthContext } from '../../../../hooks/AuthContext';
import { apiFetch, canManage, Label, Member, personName, timeAgo } from '../../../../lib/api';
import {
  FieldErrors, LABEL_NAME_MAX, LabelField, labelServerError, MemberField, memberServerError, validateLabelName, validateMemberEmail,
} from '../../../../lib/forms';

const LABEL_COLORS = [
  { value: '#ef4444', name: 'Rojo' }, { value: '#f59e0b', name: 'Ámbar' }, { value: '#10b981', name: 'Verde' },
  { value: '#3b82f6', name: 'Azul' }, { value: '#6366f1', name: 'Índigo' }, { value: '#a855f7', name: 'Violeta' },
  { value: '#ec4899', name: 'Rosa' }, { value: '#64748b', name: 'Gris' },
];

/** Roles que cada rol puede asignar (mismo contrato que routes/members.ts). */
const ASSIGNABLE: Record<string, string[]> = { OWNER: ['ADMIN', 'MEMBER', 'GUEST'], ADMIN: ['MEMBER', 'GUEST'] };

type Action = 'member' | 'label' | 'role' | 'remove' | 'delete-label' | 'leave';

/** Miembros (GET/POST/PATCH/DELETE .../members) y labels (GET/POST/DELETE .../labels) del workspace. */
export default function SettingsPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const { token, user } = useAuthContext();
  const base = `/api/workspaces/${workspaceId}`;
  const [wsName, setWsName] = useState('');
  const [role, setRole] = useState<string>('');
  const [members, setMembers] = useState<Member[] | null>(null);
  const [labels, setLabels] = useState<Label[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [invite, setInvite] = useState({ email: '', role: 'MEMBER' });
  const [memberErrors, setMemberErrors] = useState<FieldErrors<MemberField>>({});
  const [newLabel, setNewLabel] = useState({ name: '', color: LABEL_COLORS[4].value });
  const [labelErrors, setLabelErrors] = useState<FieldErrors<LabelField>>({});
  const [loadError, setLoadError] = useState<unknown>(null);
  const [busy, setBusy] = useState<Action | null>(null);
  const pending = useRef(false); // el estado se actualiza en el próximo render: un doble clic llegaría antes
  const focusAfter = useRef<string | null>(null);
  const [confirmDialog, confirm] = useConfirm();

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const [ws, m, l] = await Promise.all([
        apiFetch<{ workspace: { name: string }; user_role: string }>(base),
        apiFetch<{ members: Member[] }>(`${base}/members`),
        apiFetch<{ labels: Label[] }>(`${base}/labels`),
      ]);
      setWsName(ws.workspace.name);
      setRole(ws.user_role);
      setMembers(m.members);
      setLabels(l.labels);
    } catch (e) {
      setLoadError(e);
    }
  }, [base]);

  useEffect(() => { if (token) void load(); }, [token, load]);

  /**
   * Una acción a la vez. `fieldError` lleva los errores del servidor a su campo (si devuelve true
   * no hace falta resincronizar); `focus` es el id que recibe el foco al terminar, porque el control
   * que lo tenía queda deshabilitado o desaparece (fila borrada).
   */
  async function run(action: Action, fn: () => Promise<unknown>, opts: { ok?: string; fieldError?: (e: unknown) => boolean; focus?: string } = {}) {
    if (pending.current) return;
    pending.current = true;
    setBusy(action);
    setError(null);
    setNotice(null);
    try {
      await fn();
      if (opts.ok) setNotice(opts.ok);
      await load();
    } catch (e) {
      if (!opts.fieldError?.(e)) {
        setError((e as Error).message);
        await load(); // resincronizar (p. ej. el select de rol vuelve al valor real)
      }
    } finally {
      pending.current = false;
      focusAfter.current = opts.focus ?? null;
      setBusy(null);
    }
  }

  // Después del render que rehabilita los controles: antes, enfocar uno deshabilitado no hace nada.
  useEffect(() => {
    if (busy || !focusAfter.current) return;
    document.getElementById(focusAfter.current)?.focus();
    focusAfter.current = null;
  }, [busy]);

  const addMember = (e: FormEvent) => {
    e.preventDefault();
    if (pending.current) return;
    const emailError = validateMemberEmail(invite.email);
    setMemberErrors(emailError ? { email: emailError } : {});
    if (emailError) { document.getElementById('m-email')?.focus(); return; }
    return run('member', async () => {
      await apiFetch(`${base}/members`, { method: 'POST', body: { email: invite.email.trim(), role: invite.role } });
      setInvite((v) => ({ ...v, email: '' }));
    }, {
      ok: 'Miembro agregado.',
      focus: 'm-email',
      fieldError: (err) => {
        const f = memberServerError(err);
        if (f) setMemberErrors(f);
        return !!f;
      },
    });
  };

  const addLabel = (e: FormEvent) => {
    e.preventDefault();
    if (pending.current) return;
    const nameError = validateLabelName(newLabel.name, labels ?? []);
    setLabelErrors(nameError ? { name: nameError } : {});
    if (nameError) { document.getElementById('l-name')?.focus(); return; }
    return run('label', async () => {
      await apiFetch(`${base}/labels`, { method: 'POST', body: { name: newLabel.name.trim(), color: newLabel.color } });
      setNewLabel((v) => ({ ...v, name: '' }));
    }, {
      ok: 'Label creada.',
      focus: 'l-name',
      fieldError: (err) => {
        const f = labelServerError(err);
        if (f) setLabelErrors(f);
        return !!f;
      },
    });
  };

  // Grupo de radio accesible: una sola parada de Tab y flechas para cambiar de color.
  const onColorKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = LABEL_COLORS[(i + step + LABEL_COLORS.length) % LABEL_COLORS.length];
    setNewLabel((v) => ({ ...v, color: next.value }));
    document.getElementById(`l-color-${next.value.slice(1)}`)?.focus();
  };

  const manage = canManage(role);
  const assignable = ASSIGNABLE[role] ?? [];
  const describe = (...ids: (string | false | undefined)[]) => ids.filter(Boolean).join(' ') || undefined;

  return (
    <AppShell workspaceId={workspaceId} crumbs={[{ href: '/dashboard', label: 'Workspaces' }, { href: `/w/${workspaceId}`, label: wsName || '…' }, { label: 'Miembros y labels' }]}>
      {confirmDialog}
      {loadError ? <LoadFailure error={loadError} what="El workspace" onRetry={load} /> : (<>
      <div className="tf-page-head">
        <div>
          <h1>Miembros y labels</h1>
          <p>Quién tiene acceso a {wsName || 'este workspace'} y con qué rol.</p>
        </div>
      </div>

      <ErrorAlert message={error} />
      <div role="status">{notice && <div className="tf-alert tf-alert-ok">{notice}</div>}</div>

      <div className="tf-grid tf-grid-2">
        <section className="tf-card" aria-labelledby="members-title">
          <div className="tf-card-head"><h2 id="members-title" tabIndex={-1}>Miembros</h2><span className="tf-faint">{members?.length ?? ''}</span></div>
          {manage && (
            <form className="tf-card-body" onSubmit={addMember} noValidate aria-busy={busy === 'member'} aria-label="Agregar miembro"
              style={{ display: 'grid', gap: 8, borderBottom: '1px solid var(--border)' }}>
              <div className="tf-inline-form" style={{ alignItems: 'flex-start' }}>
                <div className="tf-field" style={{ flex: '1 1 200px' }}>
                  <label className="tf-label" htmlFor="m-email">Email</label>
                  <input id="m-email" className="tf-input" type="email" inputMode="email" autoComplete="off" placeholder="nombre@empresa.com"
                    aria-required="true" aria-invalid={!!memberErrors.email} aria-describedby={describe(memberErrors.email && 'm-email-error', 'm-email-help')}
                    value={invite.email} onChange={(e) => { setInvite({ ...invite, email: e.target.value }); setMemberErrors((v) => ({ ...v, email: undefined })); }} />
                  {memberErrors.email && <span id="m-email-error" className="tf-field-error">{memberErrors.email}</span>}
                </div>
                <div className="tf-field" style={{ flex: '0 0 auto' }}>
                  <label className="tf-label" htmlFor="m-role">Rol</label>
                  <select id="m-role" className="tf-select" value={invite.role} aria-invalid={!!memberErrors.role} aria-describedby={memberErrors.role ? 'm-role-error' : undefined}
                    onChange={(e) => { setInvite({ ...invite, role: e.target.value }); setMemberErrors((v) => ({ ...v, role: undefined })); }}>
                    {assignable.map((r) => <option key={r} value={r}>{ROLE_LABEL[r] ?? r}</option>)}
                  </select>
                  {memberErrors.role && <span id="m-role-error" className="tf-field-error">{memberErrors.role}</span>}
                </div>
                {/* Alineado con los controles: altura del label + separación del campo. */}
                <button className="tf-btn" style={{ marginTop: 25 }} disabled={!!busy}>
                  {busy === 'member' ? <><span className="tf-spinner tf-spinner-sm" aria-hidden="true" />Agregando…</> : <><Icon name="plus" />Agregar</>}
                </button>
              </div>
              <span id="m-email-help" className="tf-faint">La persona tiene que haber iniciado sesión en JiraKlone al menos una vez.</span>
            </form>
          )}
          {!members && <div className="tf-card-body"><Skeleton h={14} /><Skeleton h={14} style={{ marginTop: 10 }} /></div>}
          {members && (
            <table className="tf-table">
              <thead><tr><th>Persona</th><th>Rol</th><th className="hide-sm">Desde</th><th aria-label="Acciones" /></tr></thead>
              <tbody>
                {members.map((m) => {
                  const isMe = m.user_id === user?.id;
                  const canEdit = manage && !isMe && m.role !== 'OWNER' && (role === 'OWNER' || m.role !== 'ADMIN');
                  const name = personName(m.profile);
                  return (
                    <tr key={m.id}>
                      <td>
                        <div className="tf-person">
                          <Avatar person={m.profile} size="lg" />
                          <div><b>{name}{isMe && <span className="tf-faint"> (vos)</span>}</b><span className="tf-faint">{m.profile.email}</span></div>
                        </div>
                      </td>
                      <td>
                        {canEdit ? (
                          <select id={`role-${m.user_id}`} className="tf-select" style={{ width: 'auto' }} value={m.role} aria-label={`Rol de ${name}`} disabled={!!busy}
                            onChange={(e) => run('role', () => apiFetch(`${base}/members/${m.user_id}`, { method: 'PATCH', body: { role: e.target.value } }),
                              { ok: `Rol de ${name} actualizado.`, focus: `role-${m.user_id}` })}>
                            {[...new Set([m.role, ...assignable])].map((r) => <option key={r} value={r}>{ROLE_LABEL[r] ?? r}</option>)}
                          </select>
                        ) : <RoleChip role={m.role} />}
                      </td>
                      <td className="hide-sm tf-faint">{timeAgo(m.joined_at)}</td>
                      <td style={{ textAlign: 'right' }}>
                        {canEdit && (
                          <button className="tf-icon-btn" title="Quitar del workspace" aria-label={`Quitar a ${name}`} disabled={!!busy}
                            onClick={async () => {
                              if (await confirm({ title: 'Quitar miembro', message: `¿Quitar a ${name} del workspace? Pierde el acceso a todos sus proyectos.`, confirmLabel: 'Quitar' })) {
                                void run('remove', () => apiFetch(`${base}/members/${m.user_id}`, { method: 'DELETE' }), { ok: `${name} ya no es miembro.`, focus: 'members-title' });
                              }
                            }}>
                            <Icon name="trash" />
                          </button>
                        )}
                        {isMe && m.role !== 'OWNER' && (
                          <button className="tf-btn tf-btn-ghost tf-btn-sm" disabled={!!busy}
                            onClick={async () => {
                              if (await confirm({ title: 'Salir del workspace', message: 'Perdés el acceso a todos sus proyectos. Para volver, un propietario o admin tiene que agregarte de nuevo.', confirmLabel: 'Salir' })) {
                                void run('leave', async () => {
                                  await apiFetch(`${base}/members/${m.user_id}`, { method: 'DELETE' });
                                  window.location.assign('/dashboard');
                                }, { ok: 'Saliste del workspace.', focus: 'members-title' });
                              }
                            }}>
                            Salir del workspace
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>

        <section className="tf-card" aria-labelledby="labels-title">
          <div className="tf-card-head"><h2 id="labels-title" tabIndex={-1}>Labels</h2><span className="tf-faint">{labels?.length ?? ''}</span></div>
          {manage && (
            <form className="tf-card-body" onSubmit={addLabel} noValidate aria-busy={busy === 'label'} aria-label="Crear label"
              style={{ display: 'grid', gap: 12, borderBottom: '1px solid var(--border)' }}>
              <div className="tf-field">
                <label className="tf-label" htmlFor="l-name">Nombre de la label</label>
                <div className="tf-inline-form">
                  <input id="l-name" className="tf-input" placeholder="Ej.: bug, frontend" maxLength={LABEL_NAME_MAX} autoComplete="off"
                    aria-required="true" aria-invalid={!!labelErrors.name} aria-describedby={labelErrors.name ? 'l-name-error' : undefined}
                    value={newLabel.name} onChange={(e) => { setNewLabel({ ...newLabel, name: e.target.value }); setLabelErrors((v) => ({ ...v, name: undefined })); }} />
                  <button className="tf-btn" disabled={!!busy}>
                    {busy === 'label' ? <><span className="tf-spinner tf-spinner-sm" aria-hidden="true" />Creando…</> : 'Crear'}
                  </button>
                </div>
                {labelErrors.name && <span id="l-name-error" className="tf-field-error">{labelErrors.name}</span>}
              </div>
              <div className="tf-field">
                <span className="tf-label" id="l-color-label">Color</span>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }} role="radiogroup" aria-labelledby="l-color-label"
                  aria-describedby={labelErrors.color ? 'l-color-error' : undefined}>
                  {LABEL_COLORS.map((c, i) => {
                    const on = newLabel.color === c.value;
                    return (
                      <button type="button" key={c.value} id={`l-color-${c.value.slice(1)}`} role="radio" aria-checked={on} aria-label={c.name} title={c.name}
                        tabIndex={on ? 0 : -1} onKeyDown={(e) => onColorKey(e, i)}
                        onClick={() => { setNewLabel({ ...newLabel, color: c.value }); setLabelErrors((v) => ({ ...v, color: undefined })); }}
                        // Anillo blanco con sombra interna (no outline): así el foco visible global no queda tapado.
                        style={{ width: 28, height: 28, borderRadius: '50%', background: c.value, cursor: 'pointer', padding: 0,
                          border: `2px solid ${on ? 'var(--text)' : 'var(--border-control)'}`, boxShadow: 'inset 0 0 0 2px #fff' }} />
                    );
                  })}
                </div>
                {labelErrors.color && <span id="l-color-error" className="tf-field-error">{labelErrors.color}</span>}
              </div>
            </form>
          )}
          {labels?.length === 0 && <Empty icon="tag" title="Sin labels"><p className="tf-faint">Las labels sirven para clasificar issues (bug, frontend, etc.).</p></Empty>}
          {labels?.map((l) => (
            <div key={l.id} className="tf-list-row">
              <span className="grow"><LabelChip label={l} /></span>
              {manage && (
                <button className="tf-icon-btn" title="Borrar label" aria-label={`Borrar label ${l.name}`} disabled={!!busy}
                  onClick={async () => {
                    if (await confirm({ title: 'Borrar label', message: `¿Borrar la label "${l.name}"? Se quita de todos los issues y no se puede deshacer.`, confirmLabel: 'Borrar' })) {
                      void run('delete-label', () => apiFetch(`${base}/labels/${l.id}`, { method: 'DELETE' }), { ok: `Label "${l.name}" borrada.`, focus: 'labels-title' });
                    }
                  }}>
                  <Icon name="trash" />
                </button>
              )}
            </div>
          ))}
        </section>
      </div>
      </>)}
    </AppShell>
  );
}
