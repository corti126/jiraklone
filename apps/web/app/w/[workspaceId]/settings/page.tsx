'use client';

import { useParams } from 'next/navigation';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { AppShell } from '../../../../components/AppShell';
import { Avatar, Empty, ErrorAlert, Icon, LabelChip, LoadFailure, ROLE_LABEL, RoleChip, Skeleton, useConfirm } from '../../../../components/tf';
import { useAuthContext } from '../../../../hooks/AuthContext';
import { apiFetch, canManage, Label, Member, personName, timeAgo } from '../../../../lib/api';

const LABEL_COLORS = ['#ef4444', '#f59e0b', '#10b981', '#3b82f6', '#6366f1', '#a855f7', '#ec4899', '#64748b'];

/** Roles que cada rol puede asignar (mismo contrato que routes/members.ts). */
const ASSIGNABLE: Record<string, string[]> = { OWNER: ['ADMIN', 'MEMBER', 'GUEST'], ADMIN: ['MEMBER', 'GUEST'] };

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
  const [newLabel, setNewLabel] = useState({ name: '', color: LABEL_COLORS[4] });
  const [loadError, setLoadError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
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

  async function run(fn: () => Promise<unknown>, ok?: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
      if (ok) setNotice(ok);
      await load();
    } catch (e) {
      setError((e as Error).message);
      await load(); // resincronizar (p. ej. el select de rol vuelve al valor real)
    } finally {
      setBusy(false);
    }
  }

  const addMember = (e: FormEvent) => {
    e.preventDefault();
    return run(async () => {
      await apiFetch(`${base}/members`, { method: 'POST', body: { email: invite.email.trim(), role: invite.role } });
      setInvite({ email: '', role: 'MEMBER' });
    }, 'Miembro agregado.');
  };

  const addLabel = (e: FormEvent) => {
    e.preventDefault();
    return run(async () => {
      await apiFetch(`${base}/labels`, { method: 'POST', body: { name: newLabel.name.trim(), color: newLabel.color } });
      setNewLabel({ ...newLabel, name: '' });
    });
  };

  const manage = canManage(role);
  const assignable = ASSIGNABLE[role] ?? [];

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
        <section className="tf-card">
          <div className="tf-card-head"><h2>Miembros</h2><span className="tf-faint">{members?.length ?? ''}</span></div>
          {manage && (
            <form className="tf-card-body tf-inline-form" onSubmit={addMember} style={{ borderBottom: '1px solid var(--border)' }}>
              <input className="tf-input" type="email" required placeholder="email@empresa.com" aria-label="Email del nuevo miembro"
                value={invite.email} onChange={(e) => setInvite({ ...invite, email: e.target.value })} />
              <select className="tf-select" aria-label="Rol" value={invite.role} onChange={(e) => setInvite({ ...invite, role: e.target.value })} style={{ flex: '0 0 auto' }}>
                {assignable.map((r) => <option key={r} value={r}>{ROLE_LABEL[r] ?? r}</option>)}
              </select>
              <button className="tf-btn" disabled={busy || !invite.email.trim()}><Icon name="plus" />Agregar</button>
              <span className="tf-faint" style={{ flexBasis: '100%' }}>La persona tiene que haber iniciado sesión en JiraKlone al menos una vez.</span>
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
                  return (
                    <tr key={m.id}>
                      <td>
                        <div className="tf-person">
                          <Avatar person={m.profile} size="lg" />
                          <div><b>{personName(m.profile)}{isMe && <span className="tf-faint"> (vos)</span>}</b><span className="tf-faint">{m.profile.email}</span></div>
                        </div>
                      </td>
                      <td>
                        {canEdit ? (
                          <select className="tf-select" style={{ width: 'auto' }} value={m.role} aria-label={`Rol de ${personName(m.profile)}`} disabled={busy}
                            onChange={(e) => run(() => apiFetch(`${base}/members/${m.user_id}`, { method: 'PATCH', body: { role: e.target.value } }), 'Rol actualizado.')}>
                            {[...new Set([m.role, ...assignable])].map((r) => <option key={r} value={r}>{ROLE_LABEL[r] ?? r}</option>)}
                          </select>
                        ) : <RoleChip role={m.role} />}
                      </td>
                      <td className="hide-sm tf-faint">{timeAgo(m.joined_at)}</td>
                      <td style={{ textAlign: 'right' }}>
                        {canEdit && (
                          <button className="tf-icon-btn" title="Quitar del workspace" aria-label={`Quitar a ${personName(m.profile)}`} disabled={busy}
                            onClick={async () => {
                              if (await confirm({ title: 'Quitar miembro', message: `¿Quitar a ${personName(m.profile)} del workspace?`, confirmLabel: 'Quitar' })) {
                                void run(() => apiFetch(`${base}/members/${m.user_id}`, { method: 'DELETE' }), 'Miembro quitado.');
                              }
                            }}>
                            <Icon name="trash" />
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

        <section className="tf-card">
          <div className="tf-card-head"><h2>Labels</h2><span className="tf-faint">{labels?.length ?? ''}</span></div>
          {manage && (
            <form className="tf-card-body" onSubmit={addLabel} style={{ display: 'grid', gap: 10, borderBottom: '1px solid var(--border)' }}>
              <div className="tf-inline-form">
                <input className="tf-input" placeholder="Nombre de la label" maxLength={50} aria-label="Nombre de la label"
                  value={newLabel.name} onChange={(e) => setNewLabel({ ...newLabel, name: e.target.value })} />
                <button className="tf-btn" disabled={busy || !newLabel.name.trim()}>Crear</button>
              </div>
              <div style={{ display: 'flex', gap: 6 }} role="radiogroup" aria-label="Color">
                {LABEL_COLORS.map((c) => (
                  <button type="button" key={c} role="radio" aria-checked={newLabel.color === c} aria-label={c}
                    onClick={() => setNewLabel({ ...newLabel, color: c })}
                    style={{ width: 22, height: 22, borderRadius: '50%', background: c, cursor: 'pointer', border: newLabel.color === c ? '2px solid var(--text)' : '2px solid transparent', outline: '2px solid #fff', outlineOffset: -4 }} />
                ))}
              </div>
            </form>
          )}
          {labels?.length === 0 && <Empty icon="tag" title="Sin labels"><p className="tf-faint">Las labels sirven para clasificar issues (bug, frontend, etc.).</p></Empty>}
          {labels?.map((l) => (
            <div key={l.id} className="tf-list-row">
              <span className="grow"><LabelChip label={l} /></span>
              {manage && (
                <button className="tf-icon-btn" aria-label={`Borrar label ${l.name}`} disabled={busy}
                  onClick={async () => {
                    if (await confirm({ title: 'Borrar label', message: `¿Borrar la label "${l.name}"? Se quita de todos los issues.`, confirmLabel: 'Borrar' })) {
                      void run(() => apiFetch(`${base}/labels/${l.id}`, { method: 'DELETE' }));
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
