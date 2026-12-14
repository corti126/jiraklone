'use client';

import { useAuthContext } from '../hooks/AuthContext'

export default function Home() {
  const { user, isLoading } = useAuthContext();

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 mx-auto mb-4"></div>
          <p className="text-gray-600">Cargando...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-blue-50 via-white to-purple-50">
        <div className="text-center p-8">
          <h1 className="text-4xl font-bold text-gray-900 mb-4">Bienvenido a TaskFlow</h1>
          <p className="text-xl text-gray-600 mb-8">
            Tu aplicación de gestión de tareas y proyectos.
          </p>
          <a 
            href="/login" 
            className="inline-flex items-center px-6 py-3 bg-blue-600 text-white font-medium rounded-lg hover:bg-blue-700 transition-colors shadow-lg"
          >
            Iniciar sesión
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-blue-50 via-white to-purple-50">
      <div className="text-center p-8">
        <h1 className="text-4xl font-bold text-gray-900 mb-4">¡Hola, {user.email.split('@')[0]}!</h1>
        <p className="text-xl text-gray-600 mb-8">
          Estáslogueado. Redirigiendo a tu dashboard...
        </p>
      </div>
    </div>
  );
}
