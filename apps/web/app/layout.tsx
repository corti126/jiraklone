'use client';

import React from 'react'
import { AuthProvider } from '../hooks/AuthContext'
import { ErrorBoundary } from '../components/ui/ErrorBoundary'
import './globals.css'


export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es">
      <head>
        <title>JiraKlone</title>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
      </head>
      <body>
        <ErrorBoundary>
          <AuthProvider>
            {children}
          </AuthProvider>
        </ErrorBoundary>
      </body>
    </html>
  )
}
