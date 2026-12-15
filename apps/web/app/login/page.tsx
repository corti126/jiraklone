'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useEffect, useState } from 'react';
import { AuthFrame } from '../../components/tf';
import { translateAuthError } from '../../lib/api';
import { useAuthContext } from '../../hooks/AuthContext';

export default function LoginPage() {
  const router = useRouter();
  const { signIn, token, isLoading, configError } = useAuthContext();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [expired, setExpired] = useState(false);

  useEffect(() => { setExpired(new URLSearchParams(window.location.search).has('expired')); }, []);

  useEffect(() => { if (!isLoading && token) router.replace('/dashboard'); }, [isLoading, token, router]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    const { error: err } = await signIn(email.trim(), password);
    setBusy(false);
    if (err) {
      setError(translateAuthError(err.message));
      return;
    }
    router.push('/dashboard');
  }

  return (
    <AuthFrame title="Iniciar sesión">
      <div>
        <h1>Iniciar sesión</h1>
        <p className="tf-muted" style={{ margin: '4px 0 0' }}>Bienvenido de nuevo.</p>
      </div>
      {expired && !error && <div className="tf-alert tf-alert-info" role="status" style={{ margin: 0 }}>Tu sesión expiró. Volvé a iniciar sesión para continuar.</div>}
      {(error || configError) && <div className="tf-alert tf-alert-error" role="alert" style={{ margin: 0 }}>{error || configError}</div>}
      <form onSubmit={submit} style={{ display: 'grid', gap: 14 }}>
        <div className="tf-field">
          <label className="tf-label" htmlFor="email">Email</label>
          <input id="email" className="tf-input tf-input-lg" type="email" autoComplete="email" required
            placeholder="vos@empresa.com" value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div className="tf-field">
          <label className="tf-label" htmlFor="password">Contraseña</label>
          <input id="password" className="tf-input tf-input-lg" type="password" autoComplete="current-password" required
            value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        <button className="tf-btn tf-btn-block" disabled={busy} aria-busy={busy}>{busy ? 'Ingresando…' : 'Iniciar sesión'}</button>
      </form>
      <p className="tf-muted" style={{ margin: 0, textAlign: 'center' }}>¿No tenés cuenta? <Link href="/register">Registrate</Link></p>
    </AuthFrame>
  );
}
