'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { useAuthContext } from '../hooks/AuthContext';
import { apiFetch, Notification, Project, timeAgo, Workspace } from '../lib/api';
import { Avatar, Icon } from './tf';

export interface Crumb { href?: string; label: string }

/**
 * Marco de las páginas autenticadas: sidebar (workspaces, navegación, proyectos),
 * barra superior con migas y notificaciones. Redirige a /login sin sesión.
 * navKey: cambiarlo fuerza a recargar workspaces/proyectos (p. ej. tras crear uno).
 */
export function AppShell({
  children, crumbs = [], workspaceId, navKey = 0, actions, wide = false,
}: {
  children: ReactNode; crumbs?: Crumb[]; workspaceId?: string; navKey?: number; actions?: ReactNode; wide?: boolean;
}) {
  const { user, token, isLoading, configError, signOut } = useAuthContext();
  const router = useRouter();
  const pathname = usePathname();
  const [navOpen, setNavOpen] = useState(false);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);

  useEffect(() => {
    if (!isLoading && !token) router.replace('/login');
  }, [isLoading, token, router]);

  useEffect(() => { setNavOpen(false); }, [pathname]);

  useEffect(() => {
    if (!token) return;
    apiFetch<{ workspaces: Workspace[] }>('/api/workspaces').then((r) => setWorkspaces(r.workspaces)).catch(() => undefined);
  }, [token, navKey]);

  useEffect(() => {
    if (!token || !workspaceId) { setProjects([]); return; }
    let cancelled = false; // al cambiar de workspace, ignorar la respuesta del anterior
    apiFetch<{ projects: Project[] }>(`/api/workspaces/${workspaceId}/projects`)
      .then((r) => { if (!cancelled) setProjects(r.projects); })
      .catch(() => { if (!cancelled) setProjects([]); });
    return () => { cancelled = true; };
  }, [token, workspaceId, navKey]);

  if (configError) return <main className="tf-center"><div className="tf-alert tf-alert-error">{configError}</div></main>;
  if (isLoading || !token) return <main className="tf-center"><div className="tf-spinner" /></main>;

  const me = user ? { id: user.id, email: user.email ?? '' } : null;
  const active = (href: string, exact = false) => (exact ? pathname === href : pathname?.startsWith(href)) ? ' active' : '';

  return (
    <div className={`tf-app${navOpen ? ' nav-open' : ''}`}>
      <aside className="tf-sidebar" aria-label="Barra lateral">
        <Link href="/dashboard" className="tf-logo"><span className="tf-logo-mark">J</span>JiraKlone</Link>

        {workspaces.length > 0 && (
          <div className="tf-ws-switch">
            <select
              className="tf-ws-select"
              aria-label="Workspace"
              value={workspaceId ?? ''}
              onChange={(e) => router.push(e.target.value ? `/w/${e.target.value}` : '/dashboard')}
            >
              {!workspaceId && <option value="">Elegí un workspace</option>}
              {workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </div>
        )}

        <nav className="tf-nav-scroll" aria-label="Navegación principal">
          <Link href="/dashboard" className={`tf-nav-item${active('/dashboard', true)}`}><Icon name="grid" />Workspaces</Link>
          {workspaceId && (
            <>
              <Link href={`/w/${workspaceId}`} className={`tf-nav-item${active(`/w/${workspaceId}`, true)}`}><Icon name="home" />Resumen</Link>
              <Link href={`/w/${workspaceId}/settings`} className={`tf-nav-item${active(`/w/${workspaceId}/settings`)}`}><Icon name="users" />Miembros y labels</Link>
              <div className="tf-nav-label">Proyectos</div>
              {projects.length === 0 && <span className="tf-nav-item" style={{ color: 'var(--sidebar-muted)' }}>Sin proyectos</span>}
              {projects.map((p) => (
                <Link key={p.id} href={`/w/${workspaceId}/p/${p.id}`} className={`tf-nav-item${active(`/w/${workspaceId}/p/${p.id}`)}`}>
                  <span className="tf-nav-key">{p.project_key}</span>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.name}</span>
                </Link>
              ))}
            </>
          )}
        </nav>

        <div className="tf-sidebar-foot">
          <Avatar person={me} />
          <span className="tf-user-email" title={me?.email}>{me?.email}</span>
          <button
            className="tf-icon-btn" title="Cerrar sesión" aria-label="Cerrar sesión"
            onClick={async () => { await signOut(); router.replace('/login'); }}
          >
            <Icon name="logout" />
          </button>
        </div>
      </aside>
      <div className="tf-backdrop" onClick={() => setNavOpen(false)} />

      <div className="tf-main">
        <header className="tf-topbar">
          <button className="tf-icon-btn tf-menu-btn" aria-label="Abrir menú" onClick={() => setNavOpen(true)}><Icon name="menu" size={18} /></button>
          <nav className="tf-crumbs" aria-label="Migas de pan">
            {crumbs.map((c, i) => (
              <span key={i} style={{ display: 'inline-flex', gap: 6, minWidth: 0 }}>
                {i > 0 && <span className="sep">/</span>}
                {c.href && i < crumbs.length - 1
                  ? <Link href={c.href}>{c.label}</Link>
                  : <span className="current" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.label}</span>}
              </span>
            ))}
          </nav>
          {actions}
          <NotificationsBell />
        </header>
        <main className={`tf-page${wide ? ' tf-page-wide' : ''}`}>{children}</main>
      </div>
    </div>
  );
}

function NotificationsBell() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Notification[]>([]);
  const [unread, setUnread] = useState(0);
  const ref = useRef<HTMLDivElement>(null);

  const load = useCallback(() => {
    apiFetch<{ notifications: Notification[]; unread: number }>('/api/notifications')
      .then((r) => { setItems(r.notifications); setUnread(r.unread); })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  async function openItem(n: Notification) {
    if (!n.is_read) await apiFetch(`/api/notifications/${n.id}/read`, { method: 'PATCH' }).catch(() => undefined);
    setOpen(false);
    load();
    if (n.issue) router.push(`/w/${n.issue.workspace_id}/p/${n.issue.project_id}?issue=${n.issue_id}`);
  }

  async function readAll() {
    await apiFetch('/api/notifications/read-all', { method: 'POST' }).catch(() => undefined);
    load();
  }

  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button className="tf-icon-btn" aria-label={`Notificaciones (${unread} sin leer)`} onClick={() => { setOpen(!open); if (!open) load(); }}>
        <Icon name="bell" size={18} />
        {unread > 0 && <span className="tf-badge-dot">{unread > 9 ? '9+' : unread}</span>}
      </button>
      {open && (
        <div className="tf-popover" role="dialog" aria-label="Notificaciones">
          <div className="tf-popover-head">
            <h3>Notificaciones</h3>
            {unread > 0 && <button className="tf-link-btn" onClick={readAll}>Marcar todo como leído</button>}
          </div>
          {items.length === 0
            ? <div className="tf-empty" style={{ padding: 24 }}><p className="tf-faint">No tenés notificaciones.</p></div>
            : items.map((n) => (
              <div key={n.id} className={`tf-notif${n.is_read ? '' : ' unread'}`} onClick={() => openItem(n)}>
                {n.content}
                <small>{timeAgo(n.createdAt)}</small>
              </div>
            ))}
        </div>
      )}
    </div>
  );
}
