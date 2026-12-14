'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useWorkspaceContext } from '../../hooks/WorkspaceContext';
import { Badge } from '../ui/Badge';

interface NavItemProps {
  href: string;
  icon: React.ReactNode;
  label: string;
}

export function Sidebar() {
  const pathname = usePathname();
  const { activeWorkspace } = useWorkspaceContext();

  const navItems = [
    { href: '/dashboard', label: 'Dashboard', icon: <HomeIcon /> },
    { href: '/projects', label: 'Proyectos', icon: <ProjectsIcon /> },
    { href: '/issues', label: 'Issues', icon: <IssuesIcon /> },
    { href: '/settings', label: 'Configuración', icon: <SettingsIcon /> },
    { href: '/notifications', label: 'Notificaciones', icon: <BellIcon /> },
  ];

  return (
    <aside className="w-64 flex flex-col h-full bg-white border-r border-gray-200">
      {/* Header de la sidebar */}
      <div className="h-16 flex items-center px-6 border-b border-gray-200">
        <Link href="/dashboard" className="flex items-center gap-2">
          <div className="w-8 h-8 bg-gradient-to-br from-blue-500 to-purple-600 rounded-lg flex items-center justify-center">
            <span className="text-white font-bold text-lg">T</span>
          </div>
          <span className="text-xl font-bold bg-gradient-to-r from-blue-600 to-purple-600 bg-clip-text text-transparent">
            TaskFlow
          </span>
        </Link>
      </div>

      {/* Navigation items */}
      <nav className="flex-1 overflow-y-auto p-4 space-y-1">
        {navItems.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            className={`flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
              pathname === item.href
                ? 'bg-blue-50 text-blue-600'
                : 'text-gray-700 hover:bg-gray-100'
            }`}
          >
            {item.icon}
            <span>{item.label}</span>
            {activeWorkspace && item.href === '/projects' && (
              <Badge variant="neutral" size="sm" className="ml-auto">
                {activeWorkspace.name}
              </Badge>
            )}
          </Link>
        ))}
      </nav>

      {/* Workspace selector footer */}
      <div className="p-4 border-t border-gray-200">
        <div className="text-xs text-center text-gray-500 mb-2">
          Workspace actual:
        </div>
        {activeWorkspace ? (
          <Badge variant="info" className="w-full justify-center">
            {activeWorkspace.name}
          </Badge>
        ) : (
          <Badge variant="neutral" className="w-full justify-center">
            Sin workspace
          </Badge>
        )}
      </div>
    </aside>
  );
}

// Iconos SVG inline para evitar dependencias externas
function HomeIcon() {
  return (
    <svg className="w-5 h-5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
    </svg>
  );
}

function ProjectsIcon() {
  return (
    <svg className="w-5 h-5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
    </svg>
  );
}

function IssuesIcon() {
  return (
    <svg className="w-5 h-5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.18l-.67 13.94c.05.26.07.53.07.8V18a2 2 0 01-2 2H6a2 2 0 01-2-2v-3.18a.5.5 0 00-.5-.5h-1a1 1 0 01-1-1V7a1 1 0 011-1h1.5c.27 0 .5.06.5.5M14.8 3.46l.82-.47a1 1 0 011.09-.12l2.02.76a1 1 0 01.53.87V10a1 1 0 01-1 1h-5M17 14v5a1 1 0 01-1 1H9.6a1 1 0 01-.94-.6l-.13-.4a1 1 0 01.12-1.08l.82-.47" />
    </svg>
  );
}

function SettingsIcon() {
  return (
    <svg className="w-5 h-5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.18l-.67 13.94c.05.26.07.53.07.8V18a2 2 0 01-2 2H6a2 2 0 01-2-2v-3.18a.5.5 0 00-.5-.5h-1a1 1 0 01-1-1V7a1 1 0 011-1h1.5c.27 0 .5.06.5.5M14.8 3.46l.82-.47a1 1 0 011.09-.12l2.02.76a1 1 0 01.53.87V10a1 1 0 01-1 1h-5M17 14v5a1 1 0 01-1 1H9.6a1 1 0 01-.94-.6l-.13-.4a1 1 0 01.12-1.08l.82-.47" />
    </svg>
  );
}

function BellIcon() {
  return (
    <svg className="w-5 h-5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.81 6 8.676 6 10.817c0 1.088.326 2.154.888 2.99A6.002 6.002 0 0012 18.5v1h5" />
    </svg>
  );
}