'use client';

/** Componentes visuales base de JiraKlone (clases tf-* de app/globals.css). */
import { CSSProperties, ReactNode, RefObject, useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { dueState, formatDue, isMissingOrForbidden, Label, PersonRef, personName, Priority, PRIORITY_LABEL } from '../lib/api';

export type IconName =
  | 'home' | 'grid' | 'board' | 'users' | 'bell' | 'logout' | 'plus' | 'search' | 'x' | 'menu'
  | 'check' | 'clock' | 'folder' | 'activity' | 'tag' | 'trash' | 'user' | 'alert' | 'settings' | 'moon' | 'sun';

const PATHS: Record<IconName, string> = {
  home: 'M3 10.5 12 3l9 7.5V21a1 1 0 0 1-1 1h-5v-7h-6v7H4a1 1 0 0 1-1-1z',
  grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  board: 'M4 4h4v16H4zM10 4h4v10h-4zM16 4h4v13h-4z',
  users: 'M16 19v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM22 19v-1a4 4 0 0 0-3-3.87M16 4.13a3 3 0 0 1 0 5.75',
  bell: 'M18 16v-5a6 6 0 1 0-12 0v5l-2 2h16zM10 21a2 2 0 0 0 4 0',
  logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
  plus: 'M12 5v14M5 12h14',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3',
  x: 'M18 6 6 18M6 6l12 12',
  menu: 'M4 6h16M4 12h16M4 18h16',
  check: 'M20 6 9 17l-5-5',
  clock: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6v6l4 2',
  folder: 'M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  activity: 'M22 12h-4l-3 9L9 3l-3 9H2',
  tag: 'M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8zM7.5 7.5h.01',
  trash: 'M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6',
  user: 'M20 21v-1a5 5 0 0 0-5-5H9a5 5 0 0 0-5 5v1M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
  alert: 'M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z',
  moon: 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z',
  sun: 'M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4',
  settings: 'M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6',
};

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}

// Tonos oscuros: el texto blanco de las iniciales tiene que alcanzar 4.5:1.
const AVATAR_COLORS = ['#4e4ec2', '#107569', '#9f1ab1', '#b93815', '#175cd3', '#5925dc', '#0e7090', '#c11574'];
function hashColor(seed: string) {
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}
export function initials(p?: PersonRef | null) {
  const name = personName(p);
  const parts = name.replace(/[._-]+/g, ' ').split(' ').filter(Boolean);
  return ((parts[0]?.[0] ?? '?') + (parts[1]?.[0] ?? '')).toUpperCase();
}

export function Avatar({ person, size }: { person?: PersonRef | null; size?: 'lg' }) {
  const cls = `tf-avatar${size === 'lg' ? ' tf-avatar-lg' : ''}`;
  if (!person) return <span className={`${cls} tf-avatar-empty`} role="img" aria-label="Sin asignar" title="Sin asignar" />;
  return (
    <span className={cls} style={{ background: hashColor(person.id) }} role="img" aria-label={personName(person)} title={personName(person)}>
      {initials(person)}
    </span>
  );
}

export function PriorityTag({ value, showLabel = true }: { value: Priority; showLabel?: boolean }) {
  return (
    <span className={`tf-prio tf-prio-${value}`} title={`Prioridad ${PRIORITY_LABEL[value].toLowerCase()}`}
      {...(showLabel ? {} : { role: 'img', 'aria-label': `Prioridad ${PRIORITY_LABEL[value].toLowerCase()}` })}>
      {value === 'urgent' ? <Icon name="alert" size={13} /> : <span className="tf-prio-bars"><i /><i /><i /></span>}
      {showLabel && PRIORITY_LABEL[value]}
    </span>
  );
}

/** Fecha de vencimiento: roja si está vencida, ámbar si vence hoy. */
export function DueChip({ due, today }: { due?: string | null; today?: string }) {
  const state = dueState(due, today);
  if (!due || !state) return null;
  const text = state === 'overdue' ? `Vencida · ${formatDue(due)}` : state === 'today' ? 'Vence hoy' : formatDue(due);
  return <span className={`tf-chip tf-due tf-due-${state}`} title={`Vence el ${formatDue(due)}`}><Icon name="clock" size={12} />{text}</span>;
}

export function LabelChip({ label }: { label: Label }) {
  const color = label.color ?? '#6366f1';
  return (
    <span className="tf-chip tf-chip-label" style={{ background: `${color}14`, borderColor: `${color}66` }}>
      <span className="tf-chip-dot" style={{ background: color }} />
      {label.name}
    </span>
  );
}

export const ROLE_LABEL: Record<string, string> = { OWNER: 'Propietario', ADMIN: 'Admin', MEMBER: 'Miembro', GUEST: 'Invitado' };

export function RoleChip({ role }: { role: string }) {
  return <span className={`tf-chip tf-role tf-role-${role}`} title={role}>{ROLE_LABEL[role] ?? role}</span>;
}

export function Empty({ icon = 'folder', title, children }: { icon?: IconName; title: string; children?: ReactNode }) {
  return (
    <div className="tf-empty">
      <div className="tf-empty-icon"><Icon name={icon} size={20} /></div>
      <h3>{title}</h3>
      {children && <div style={{ marginTop: 6 }}>{children}</div>}
    </div>
  );
}

export function Skeleton({ h = 16, w = '100%', style }: { h?: number; w?: number | string; style?: CSSProperties }) {
  return <div className="tf-skel" style={{ height: h, width: w, ...style }} />;
}

/** Pantalla completa de error o de recurso inexistente/sin acceso, con acciones. */
export function ErrorScreen({ title, children, actions }: { title: string; children?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="tf-card tf-error-screen">
      <Empty icon="alert" title={title}>
        {children && <p className="tf-muted">{children}</p>}
        {actions && <div className="tf-error-actions">{actions}</div>}
      </Empty>
    </div>
  );
}

/** Recurso que no existe o al que el usuario no tiene acceso (403/404 de la API). */
export function Unavailable({ what }: { what: string }) {
  return (
    <ErrorScreen title={`${what} no existe o no tenés acceso`}
      actions={<a className="tf-btn" href="/dashboard">Ir a mis workspaces</a>}>
      Puede que lo hayan archivado, que te hayan quitado del workspace o que el enlace sea incorrecto.
    </ErrorScreen>
  );
}

/** Falla al cargar una pantalla: "no existe o sin acceso" (403/404) o error con Reintentar. */
export function LoadFailure({ error, what, onRetry }: { error: unknown; what: string; onRetry: () => void }) {
  if (isMissingOrForbidden(error)) return <Unavailable what={what} />;
  return (
    <ErrorScreen title="No se pudo cargar"
      actions={<><button type="button" className="tf-btn" onClick={onRetry}>Reintentar</button>
        <a className="tf-btn tf-btn-ghost" href="/dashboard">Ir a mis workspaces</a></>}>
      {error instanceof Error ? error.message : 'Error inesperado.'}
    </ErrorScreen>
  );
}

export function ErrorAlert({ message, onRetry }: { message: string | null; onRetry?: () => void }) {
  if (!message) return null;
  return (
    <div className="tf-alert tf-alert-error" role="alert">
      {message}{' '}
      {onRetry && <button className="tf-link-btn" onClick={onRetry}>Reintentar</button>}
    </div>
  );
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Diálogo accesible: al abrir lleva el foco adentro (si nada lo tomó con autoFocus),
 * lo mantiene dentro con Tab / Shift+Tab y al cerrar lo devuelve a donde estaba.
 */
export function useFocusTrap(ref: RefObject<HTMLElement | null>) {
  // El disparador se lee en el primer render: en el efecto ya sería tarde si un hijo con autoFocus tomó el foco.
  const opener = useRef<HTMLElement | null | undefined>(undefined);
  if (opener.current === undefined && typeof document !== 'undefined') opener.current = document.activeElement as HTMLElement | null;
  // Control que tomó el foco con autoFocus: en StrictMode el efecto corre dos veces y hay que restaurarlo.
  const initial = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const previous = opener.current ?? null;
    // Referencia lógica al disparador: sobrevive a que la tarjeta se vuelva a montar o cambie de título.
    const returnIssueId = previous?.dataset.issueId;
    if (root.contains(document.activeElement)) initial.current ??= document.activeElement as HTMLElement;
    else (initial.current?.isConnected ? initial.current : root).focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const items = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.getClientRects().length > 0);
      if (items.length === 0) { e.preventDefault(); return; }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (!root.contains(active) && active?.closest('[aria-modal="true"]')) return; // otro diálogo encima maneja su foco
      if (!root.contains(active)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && (active === first || active === root)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (previous?.isConnected) { previous.focus(); return; }
      if (!returnIssueId) return;
      // La tarjeta se volvió a montar (cambió de columna): buscar su reemplazo por id. Si ya no está
      // (borrada, archivada u oculta por un filtro), el foco va al contenido principal en vez de perderse.
      const card = document.querySelector<HTMLElement>(`[data-issue-id="${CSS.escape(returnIssueId)}"]`);
      (card ?? document.getElementById('contenido'))?.focus();
    };
  }, [ref]);
}

export function Modal({ title, onClose, children, footer, alert }: {
  title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; alert?: boolean;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(ref);
  return (
    <div className="tf-modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={ref} tabIndex={-1} className="tf-modal" role={alert ? 'alertdialog' : 'dialog'} aria-modal="true" aria-label={title}
        aria-describedby={alert ? 'tf-modal-desc' : undefined}>
        <div className="tf-modal-head"><h2>{title}</h2></div>
        <div className="tf-modal-body" id={alert ? 'tf-modal-desc' : undefined}>{children}</div>
        {footer && <div className="tf-modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

type ConfirmOptions = { title: string; message: string; confirmLabel: string };

/**
 * Reemplazo accesible de window.confirm: `if (!(await confirm({...}))) return;`.
 * Devuelve el diálogo (renderizarlo una vez) y la función. Va en un portal para quedar por encima
 * del panel de detalle; el foco arranca en Cancelar, la opción no destructiva.
 */
export function useConfirm() {
  const [req, setReq] = useState<(ConfirmOptions & { resolve: (ok: boolean) => void }) | null>(null);
  const confirm = useCallback((o: ConfirmOptions) => new Promise<boolean>((resolve) => setReq((prev) => {
    prev?.resolve(false); // un pedido nuevo cancela el anterior en vez de dejarlo colgado
    return { ...o, resolve };
  })), []);
  const close = (ok: boolean) => { req?.resolve(ok); setReq(null); };
  const dialog = req && createPortal(
    <Modal title={req.title} alert onClose={() => close(false)} footer={<>
      <button type="button" className="tf-btn tf-btn-ghost" autoFocus onClick={() => close(false)}>Cancelar</button>
      <button type="button" className="tf-btn tf-btn-danger" onClick={() => close(true)}>{req.confirmLabel}</button>
    </>}>
      <p className="tf-muted" style={{ margin: 0 }}>{req.message}</p>
    </Modal>,
    document.body,
  );
  return [dialog, confirm] as const;
}

/** Título de la pestaña: las páginas son de cliente y un title de metadata pisaría este tras hidratar. */
/** Marca de JiraKlone: columnas de tablero cuya última se curva en una J. Misma figura que app/icon.svg (favicon). */
export function LogoMark({ size = 28 }: { size?: number }) {
  const id = useId(); // un degradé por instancia: varios logos en la página no comparten id
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" style={{ flex: '0 0 auto' }}>
      <defs><linearGradient id={id} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#6e6ef0" /><stop offset="1" stopColor="#a855f7" /></linearGradient></defs>
      <rect width="32" height="32" rx="8" fill={`url(#${id})`} />
      <rect x="7" y="7.5" width="4" height="7" rx="1.5" fill="#fff" fillOpacity=".75" />
      <rect x="13" y="7.5" width="4" height="11" rx="1.5" fill="#fff" fillOpacity=".9" />
      <path d="M21 9.5v8.5a5 5 0 0 1-5 5h-6.5" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" />
    </svg>
  );
}

export function useDocumentTitle(title: string) {
  useEffect(() => { document.title = title ? `${title} · JiraKlone` : 'JiraKlone'; }, [title]);
}

/** Marco de las pantallas de login y registro (panel de marca + formulario). */
export function AuthFrame({ children, title }: { children: ReactNode; title: string }) {
  useDocumentTitle(title);
  return (
    <div className="tf-auth">
      <div className="tf-auth-art" aria-hidden="true">
        <div className="tf-logo" style={{ padding: 0 }}><LogoMark />JiraKlone</div>
        <div>
          <h2>Planificá, seguí y entregá el trabajo de tu equipo.</h2>
          <p>Workspaces, proyectos y tableros Kanban con roles, comentarios, labels y actividad en tiempo real.</p>
          <ul>
            <li>Tableros Kanban con drag &amp; drop</li>
            <li>Roles de propietario, admin, miembro e invitado</li>
            <li>Comentarios, labels, historial y notificaciones</li>
          </ul>
        </div>
        {/* --sidebar-muted cae a ~3.7:1 sobre el degradé violeta */}
        <span style={{ color: 'var(--sidebar-text)', fontSize: 12 }}>Next.js · Express · Prisma · Supabase</span>
      </div>
      <main className="tf-auth-form"><div className="tf-auth-box"><div className="tf-logo tf-auth-mobile-logo" style={{ padding: 0, color: 'var(--text)' }}><LogoMark />JiraKlone</div>{children}</div></main>
    </div>
  );
}
