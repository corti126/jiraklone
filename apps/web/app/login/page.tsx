'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuthContext } from '../../hooks/AuthContext';
import { Card } from '../../components/ui/Card'
import { Input } from '../../components/ui/Input'
import { Button } from '../../components/ui/Button'
import { Spinner } from '../../components/ui/Spinner'
import { Badge } from '../../components/ui/Badge'

export default function LoginPage() {
  const router = useRouter();
  const { signIn, isLoading: authLoading } = useAuthContext();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage('');

    if (!email || !password) {
      setErrorMessage('Por favor complete todos los campos.');
      return;
    }

    const { error } = await signIn(email, password);
    
    if (error) {
      setErrorMessage(error.message || 'Error al iniciar sesión. Por favor intente nuevamente.');
    } else {
      // Redirigir a dashboard después de login exitoso
      router.push('/dashboard');
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-blue-50 via-white to-purple-50 p-4">
      <div className="max-w-md w-full">
        {/* Logo y título */}
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-16 h-16 bg-gradient-to-br from-blue-500 to-purple-600 rounded-2xl mb-4 shadow-lg">
            <span className="text-white font-bold text-3xl">T</span>
          </div>
          <h1 className="text-3xl font-bold text-gray-900">Bienvenido a TaskFlow</h1>
          <p className="mt-2 text-gray-600">
            Ingresa tus credenciales para continuar
          </p>
        </div>

        {/* Formulario de login */}
        <Card className="!p-8">
          {errorMessage && (
            <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-lg flex items-start gap-3">
              <svg className="w-5 h-5 text-red-600 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <p className="text-sm text-red-700">{errorMessage}</p>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-5">
            <Input
              label="Correo electrónico"
              type="email"
              placeholder="tu@email.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              error={errorMessage && !email ? 'Por favor ingresa un correo válido.' : ''}
            />

            <Input
              label="Contraseña"
              type="password"
              placeholder="••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              error={errorMessage && !password ? 'Por favor ingresa una contraseña.' : ''}
            />

            <div className="flex items-center justify-between">
              <label className="flex items-center text-sm text-gray-600 cursor-pointer">
                <input type="checkbox" className="w-4 h-4 text-blue-600 border-gray-300 rounded focus:ring-blue-500" />
                <span className="ml-2">Recordarme</span>
              </label>
              <Link href="/forgot-password" className="text-sm text-blue-600 hover:text-blue-700 font-medium">
                ¿Olvidaste tu contraseña?
              </Link>
            </div>

            <Button type="submit" className="w-full" size="lg" isLoading={authLoading}>
              {authLoading ? (
                <Spinner size="sm" />
              ) : null}
              Iniciar sesión
            </Button>
          </form>

          {/* Divider */}
          <div className="relative my-6">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-gray-300" />
            </div>
            <div className="relative flex justify-center text-sm">
              <span className="px-2 bg-white text-gray-500">O continúa con</span>
            </div>
          </div>

          {/* Registro */}
          <div className="flex items-center justify-between">
            <Button variant="outline" className="w-full gap-2">
              <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24">
                <path d="M12.545,10.239v3.821h5.74c-0.411,2.031-2.363,3.382-4.492,3.382c-2.031,0-3.45-1.419-3.658-2.875h-5.837v-3.821H9.6c0.422-1.853 2.005-3.183 3.822-3.183c1.753,0,3.055 1.154,3.275 2.718h5.776V10.239H12.545z" />
              </svg>
              Google
            </Button>
          </div>

          <div className="mt-6 text-center">
            <p className="text-gray-600">
              ¿No tienes una cuenta?
              <Link href="/register" className="ml-2 text-blue-600 hover:text-blue-700 font-medium">
                Regístrate
              </Link>
            </p>
          </div>
        </Card>

        {/* Footer */}
        <p className="text-center mt-6 text-sm text-gray-500">
          Al continuar, aceptas nuestros{' '}
          <a href="#" className="text-blue-600 hover:text-blue-700 underline">Términos de servicio</a> y
          <a href="#" className="ml-1 text-blue-600 hover:text-blue-700 underline"> Política de privacidad</a>
        </p>
      </div>
    </div>
  );
}
