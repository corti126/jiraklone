'use client';

import React from 'react'
import { AuthProvider } from '../hooks/AuthContext'
import { WorkspaceProvider } from '../hooks/WorkspaceContext'
import { ErrorBoundary } from '../components/ui/ErrorBoundary'
import './globals.css'

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <ErrorBoundary>
          <AuthProvider>
            <WorkspaceProvider>
              {children}
            </WorkspaceProvider>
          </AuthProvider>
        </ErrorBoundary>
      </body>
    </html>
  )
}
