'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { useAuthContext } from '../hooks/AuthContext';
import { apiFetch, Notification, timeAgo, Workspace, WorkspaceSummary } from '../lib/api';
import { Avatar, Icon, LogoMark, useDocumentTitle } from './tf';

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
  const [projectsError, setProjectsError] = useState(false);
  const [summary, setSummary] = useState<WorkspaceSummary | null>(null);
  const [dark, setDark] = useState(false);
  const menuBtn = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isLoading && !token) router.replace('/login');
  }, [isLoading, token, router]);

  useEffect(() => { setNavOpen(false); }, [pathname]);
  useEffect(() => { setDark(document.documentElement.dataset.theme === 'dark'); }, []);
  const toggleTheme = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.dataset.theme = next ? 'dark' : 'light';
    try { localStorage.setItem('theme', next ? 'dark' : 'light'); } catch { /* modo privado: solo dura la sesión */ }
  };

  // Título de pestaña desde las migas: lo más específico primero ("Proyecto · Workspace · JiraKlone").
  useDocumentTitle([...crumbs].reverse().map((c) => c.label).filter((l) => l && l !== '…').join(' · '));

  // Menú móvil: Escape lo cierra y devuelve el foco al botón que lo abrió.
  useEffect(() => {
    if (!navOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setNavOpen(false); menuBtn.current?.focus(); } };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [navOpen]);

  useEffect(() => {
    if (!token) return;
    apiFetch<{ workspaces: Workspace[] }>('/api/workspaces').then((r) => setWorkspaces(r.workspaces)).catch(() => undefined);
  }, [token, navKey]);

  // Proyectos y contadores salen del resumen del workspace: una sola petición por página.
  useEffect(() => {
    if (!token || !workspaceId) { setSummary(null); return; }
    let cancelled = false; // al cambiar de workspace, ignorar la respuesta del anterior
    apiFetch<WorkspaceSummary>(`/api/workspaces/${workspaceId}/summary`)
      .then((r) => { if (!cancelled) { setSummary(r); setProjectsError(false); } })
      .catch(() => { if (!cancelled) { setSummary(null); setProjectsError(true); } });
    return () => { cancelled = true; };
  }, [token, workspaceId, navKey]);

  if (configError) return <main className="tf-center"><div className="tf-alert tf-alert-error">{configError}</div></main>;
  if (isLoading || !token) return <main className="tf-center"><div className="tf-spinner" role="status" aria-label="Cargando" /></main>;

  const projects = summary?.projects ?? [];
  const me = user ? { id: user.id, email: user.email ?? '' } : null;
  const currentProject = projects.find((p) => pathname?.startsWith(`/w/${workspaceId}/p/${p.id}`))?.id;
  const count = (n?: number, what = '') => (n ? <span className="tf-nav-count">{n}{what && <span className="sr-only"> {what}</span>}</span> : null);
  const isActive = (href: string, exact = false) => !!(exact ? pathname === href : pathname?.startsWith(href));
  const navProps = (href: string, exact = false) => (isActive(href, exact)
    ? { className: 'tf-nav-item active', 'aria-current': 'page' as const }
    : { className: 'tf-nav-item' });

  return (
    <div className={`tf-app${navOpen ? ' nav-open' : ''}`}>
      <a href="#contenido" className="tf-skip">Saltar al contenido</a>
      <aside className="tf-sidebar" id="tf-sidebar" aria-label="Barra lateral">
        <Link href="/dashboard" className="tf-logo"><LogoMark />JiraKlone</Link>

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

        {workspaceId && projects.length > 0 && (
          // Sobre un proyecto crea ahí; si no, en el primero del workspace.
          <Link href={`/w/${workspaceId}/p/${currentProject ?? projects[0].id}?new=1`} className="tf-btn tf-new-task"><Icon name="plus" />Nueva tarea</Link>
        )}

        <nav className="tf-nav-scroll" aria-label="Navegación principal">
          {workspaceId ? (
            <>
              <div className="tf-nav-label">Mi trabajo</div>
              <Link href={`/w/${workspaceId}`} {...navProps(`/w/${workspaceId}`, true)}><Icon name="home" />Inicio</Link>
              <Link href={`/w/${workspaceId}#mis-tareas`} className="tf-nav-item"><Icon name="check" />Mis tareas{count(summary?.totals.assigned_to_me)}</Link>

              <div className="tf-nav-label">Proyectos</div>
              {projects.length === 0 && <span className="tf-nav-item" style={{ color: 'var(--sidebar-muted)' }}>{projectsError ? 'No se pudieron cargar' : 'Sin proyectos'}</span>}
              {projects.map((p) => {
                return (
                  <Link key={p.id} href={`/w/${workspaceId}/p/${p.id}`} {...navProps(`/w/${workspaceId}/p/${p.id}`)} title={p.name}>
                    <span className="tf-nav-key">{p.project_key}</span>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.name}</span>
                    {count(p.total - p.done, 'abiertos')}
                  </Link>
                );
              })}

              <div className="tf-nav-label">Equipo</div>
              <Link href={`/w/${workspaceId}/settings#members-title`} {...navProps(`/w/${workspaceId}/settings`)}><Icon name="users" />Miembros{count(summary?.totals.members)}</Link>

              <div className="tf-nav-label">Configuración</div>
              <Link href={`/w/${workspaceId}/settings#labels-title`} className="tf-nav-item"><Icon name="tag" />Labels</Link>
              <Link href="/dashboard" {...navProps('/dashboard', true)}><Icon name="grid" />Workspaces</Link>
            </>
          ) : (
            <Link href="/dashboard" {...navProps('/dashboard', true)}><Icon name="grid" />Workspaces</Link>
          )}
          <button type="button" className="tf-nav-item tf-nav-btn" aria-pressed={dark} onClick={toggleTheme}>
            <Icon name={dark ? 'sun' : 'moon'} />Modo oscuro
          </button>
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
          <button ref={menuBtn} className="tf-icon-btn tf-menu-btn" aria-label="Menú" aria-expanded={navOpen} aria-controls="tf-sidebar" onClick={() => setNavOpen(!navOpen)}><Icon name="menu" size={18} /></button>
          <nav className="tf-crumbs" aria-label="Migas de pan">
            {crumbs.map((c, i) => (
              <span key={i} style={{ display: 'inline-flex', gap: 6, minWidth: 0 }}>
                {i > 0 && <span className="sep" aria-hidden="true">/</span>}
                {c.href && i < crumbs.length - 1
                  ? <Link href={c.href}>{c.label}</Link>
                  : <span className="current" aria-current={i === crumbs.length - 1 ? 'page' : undefined} style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.label}</span>}
              </span>
            ))}
          </nav>
          {actions}
          <NotificationsBell />
        </header>
        <main id="contenido" tabIndex={-1} className={`tf-page${wide ? ' tf-page-wide' : ''}`}>{children}</main>
      </div>
    </div>
  );
}

function NotificationsBell() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Notification[]>([]);
  const [unread, setUnread] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  const load = useCallback(() => {
    apiFetch<{ notifications: Notification[]; unread: number }>('/api/notifications')
      .then((r) => { setItems(r.notifications); setUnread(r.unread); setError(null); })
      .catch((e: Error) => setError(e.message));
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); trigger.current?.focus(); } };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  async function openItem(n: Notification) {
    // Marcar como leída es secundario: si falla, igual se navega al issue.
    if (!n.is_read) await apiFetch(`/api/notifications/${n.id}/read`, { method: 'PATCH' }).catch(() => undefined);
    setOpen(false);
    load();
    if (n.issue) router.push(`/w/${n.issue.workspace_id}/p/${n.issue.project_id}?issue=${n.issue_id}`);
  }

  async function readAll() {
    await apiFetch('/api/notifications/read-all', { method: 'POST' }).catch((e: Error) => setError(e.message));
    load();
  }

  return (
    <div ref={ref} style={{ position: 'relative' }}
      // Solo si el foco va a otro elemento: en Safari el click no enfoca botones (relatedTarget null) y cerraría antes del click.
      onBlur={(e) => { const to = e.relatedTarget as Node | null; if (open && to && !ref.current?.contains(to)) setOpen(false); }}>
      <button ref={trigger} className="tf-icon-btn" aria-expanded={open} aria-controls="tf-notif-panel" aria-label={`Notificaciones (${unread} sin leer)`} onClick={() => { setOpen(!open); if (!open) load(); }}>
        <Icon name="bell" size={18} />
        {unread > 0 && <span className="tf-badge-dot">{unread > 9 ? '9+' : unread}</span>}
      </button>
      {open && (
        <div className="tf-popover" id="tf-notif-panel" role="region" aria-label="Notificaciones">
          <div className="tf-popover-head">
            <h3>Notificaciones</h3>
            {unread > 0 && <button className="tf-link-btn" onClick={readAll}>Marcar todo como leído</button>}
          </div>
          {error && <div className="tf-alert tf-alert-error" role="alert" style={{ margin: 12 }}>{error}</div>}
          {!error && items.length === 0
            ? <div className="tf-empty" style={{ padding: 24 }}><p className="tf-faint">No tenés notificaciones.</p></div>
            : items.map((n) => (
              <button type="button" key={n.id} className={`tf-notif${n.is_read ? '' : ' unread'}`} onClick={() => openItem(n)}>
                {!n.is_read && <span className="sr-only">No leída: </span>}
                {n.content}
                <small>{timeAgo(n.createdAt)}</small>
              </button>
            ))}
        </div>
      )}
    </div>
  );
}
