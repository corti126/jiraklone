'use client';

import React from 'react';
import { Header } from './Header';
import { Sidebar } from './Sidebar';

export interface MainLayoutProps {
  children: React.ReactNode;
  sidebar?: React.ReactNode;
  header?: React.ReactNode;
}

export function MainLayout({
  children,
  sidebar,
  header,
}: MainLayoutProps) {
  return (
    <div className="flex h-screen bg-gray-50">
      {/* Sidebar */}
      {sidebar && (
        <aside className="hidden md:block w-64 border-r border-gray-200 bg-white flex-col fixed inset-y-0 left-0 z-10">
          <div className="h-16 flex items-center px-6 border-b border-gray-200">
            {sidebar}
          </div>
          <nav className="flex-1 overflow-y-auto p-4">
            {children}
          </nav>
        </aside>
      )}

      {/* Main content area */}
      {!sidebar && (
        <div className="w-full md:ml-64 fixed inset-y-0 left-0 right-0 z-10 overflow-hidden">
          {header && (
            <header className="h-16 flex items-center px-4 border-b border-gray-200 bg-white/80 backdrop-blur-sm sticky top-0 z-10">
              <div>{header}</div>
            </header>
          )}
        </div>
      )}

      {/* Content */}
      <main className={`flex-1 overflow-auto ${sidebar ? 'ml-64' : ''}`}>
        {children}
      </main>
    </div>
  );
}
