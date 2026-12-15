import Link from 'next/link';

export const metadata = { title: 'Página no encontrada · JiraKlone' };

export default function NotFound() {
  return (
    <main className="tf-center" style={{ padding: 20 }}>
      <div className="tf-card tf-error-screen" style={{ maxWidth: 460, width: '100%' }}>
        <div className="tf-empty">
          <h1 style={{ fontSize: '1.25rem' }}>Esta página no existe</h1>
          <p className="tf-muted">Revisá la dirección o volvé a tus workspaces.</p>
          <div className="tf-error-actions">
            <Link className="tf-btn" href="/dashboard">Ir a mis workspaces</Link>
          </div>
        </div>
      </div>
    </main>
  );
}
