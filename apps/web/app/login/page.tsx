'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useEffect, useState } from 'react';
import { AuthFrame } from '../../components/tf';
import { useAuthContext } from '../../hooks/AuthContext';

export default function LoginPage() {
  const router = useRouter();
  const { signIn, token, isLoading, configError } = useAuthContext();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (!isLoading && token) router.replace('/dashboard'); }, [isLoading, token, router]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    const { error: err } = await signIn(email.trim(), password);
    setBusy(false);
    if (err) {
      setError(/invalid login credentials/i.test(err.message) ? 'Email o contraseña incorrectos.'
        : /email not confirmed/i.test(err.message) ? 'Tenés que confirmar tu email antes de iniciar sesión.'
        : err.message || 'No se pudo iniciar sesión.');
      return;
    }
    router.push('/dashboard');
  }

  return (
    <AuthFrame>
      <div>
        <h1>Iniciar sesión</h1>
        <p className="tf-muted" style={{ margin: '4px 0 0' }}>Bienvenido de nuevo.</p>
      </div>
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
        <button className="tf-btn tf-btn-block" disabled={busy || !email || !password}>{busy ? 'Ingresando…' : 'Iniciar sesión'}</button>
      </form>
      <p className="tf-muted" style={{ margin: 0, textAlign: 'center' }}>¿No tenés cuenta? <Link href="/register">Registrate</Link></p>
    </AuthFrame>
  );
}
