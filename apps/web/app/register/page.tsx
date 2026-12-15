'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useState } from 'react';
import { AuthFrame, Icon } from '../../components/tf';
import { translateAuthError } from '../../lib/api';
import { useAuthContext } from '../../hooks/AuthContext';

export default function RegisterPage() {
  const router = useRouter();
  const { signUp, configError } = useAuthContext();
  const [form, setForm] = useState({ fullName: '', email: '', password: '', confirmPassword: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [sentTo, setSentTo] = useState('');
  const [busy, setBusy] = useState(false);

  function validate() {
    const e: Record<string, string> = {};
    if (!form.fullName.trim()) e.fullName = 'Ingresá tu nombre.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) e.email = 'Ingresá un email válido.';
    if (form.password.length < 8) e.password = 'Mínimo 8 caracteres.';
    if (form.password !== form.confirmPassword) e.confirmPassword = 'Las contraseñas no coinciden.';
    setErrors(e);
    const first = Object.keys(e)[0];
    if (first) document.getElementById(first)?.focus();
    return !first;
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!validate()) return;
    setBusy(true);
    const { error, needsEmailConfirmation } = await signUp(form.email.trim(), form.password, { full_name: form.fullName.trim() });
    setBusy(false);
    if (error) { setErrors({ form: translateAuthError(error.message) }); return; }
    if (needsEmailConfirmation) { setSentTo(form.email.trim()); return; }
    router.push('/dashboard');
  }

  if (sentTo) {
    return (
      <AuthFrame title="Crear cuenta">
        <div className="tf-empty-icon" style={{ margin: 0 }}><Icon name="check" size={20} /></div>
        <h1>Revisá tu email</h1>
        <p className="tf-muted" style={{ margin: 0 }}>
          Te enviamos un enlace de confirmación a <b>{sentTo}</b>. Después de confirmarlo podés iniciar sesión.
        </p>
        <Link href="/login" className="tf-btn tf-btn-block">Ir a iniciar sesión</Link>
      </AuthFrame>
    );
  }

  const field = (key: 'fullName' | 'email' | 'password' | 'confirmPassword', label: string, type: string, autoComplete: string) => (
    <div className="tf-field">
      <label className="tf-label" htmlFor={key}>{label}</label>
      <input id={key} className="tf-input tf-input-lg" type={type} autoComplete={autoComplete}
        aria-invalid={!!errors[key]} aria-required="true" aria-describedby={errors[key] ? `${key}-error` : undefined} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
      {errors[key] && <span id={`${key}-error`} className="tf-field-error">{errors[key]}</span>}
    </div>
  );

  return (
    <AuthFrame title="Crear cuenta">
      <div>
        <h1>Crear cuenta</h1>
        <p className="tf-muted" style={{ margin: '4px 0 0' }}>Empezá a organizar el trabajo de tu equipo.</p>
      </div>
      {(errors.form || configError) && <div className="tf-alert tf-alert-error" role="alert" style={{ margin: 0 }}>{errors.form || configError}</div>}
      <form onSubmit={submit} noValidate style={{ display: 'grid', gap: 14 }}>
        {field('fullName', 'Nombre', 'text', 'name')}
        {field('email', 'Email', 'email', 'email')}
        {field('password', 'Contraseña', 'password', 'new-password')}
        {field('confirmPassword', 'Repetir contraseña', 'password', 'new-password')}
        <button className="tf-btn tf-btn-block" disabled={busy} aria-busy={busy}>{busy ? 'Creando cuenta…' : 'Crear cuenta'}</button>
      </form>
      <p className="tf-muted" style={{ margin: 0, textAlign: 'center' }}>¿Ya tenés cuenta? <Link href="/login">Iniciá sesión</Link></p>
    </AuthFrame>
  );
}
