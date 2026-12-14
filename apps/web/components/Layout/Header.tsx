'use client';

import React from 'react';
import { Avatar } from '../ui/Avatar';
import { Button } from '../ui/Button';
import { useAuthContext } from '../../hooks/AuthContext';
import { useRouter } from 'next/navigation';
import Link from 'next/link';

export function Header() {
  const { user, signOut } = useAuthContext();
  const router = useRouter();

  const handleSignOut = async () => {
    await signOut();
    router.push('/login');
  };

  return (
    <header className="h-16 flex items-center px-4 border-b border-gray-200 bg-white/80 backdrop-blur-sm">
      {/* Logo y nombre de la app */}
      <Link href="/dashboard" className="flex items-center gap-2 mr-6">
        <div className="w-8 h-8 bg-gradient-to-br from-blue-500 to-purple-600 rounded-lg flex items-center justify-center">
          <span className="text-white font-bold text-lg">T</span>
        </div>
        <span className="text-xl font-bold bg-gradient-to-r from-blue-600 to-purple-600 bg-clip-text text-transparent">
          TaskFlow
        </span>
      </Link>

      {/* User profile */}
      {user && (
        <div className="flex items-center gap-4 ml-auto">
          <div className="hidden md:flex flex-col items-end mr-2">
            <span className="text-sm font-medium text-gray-900">{user.email}</span>
            <span className="text-xs text-gray-500">Miembro</span>
          </div>
          <Avatar name={user.email.split('@')[0]} size="md" />
          <Button variant="outline" size="sm" onClick={handleSignOut} className="ml-2">
            Cerrar sesión
          </Button>
        </div>
      )}
    </header>
  );
}
