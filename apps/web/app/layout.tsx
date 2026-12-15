import type { Metadata, Viewport } from 'next';
import { ReactNode } from 'react';
import { Providers } from '../components/Providers';
import './globals.css';

// El título lo pone cada pantalla con useDocumentTitle: un title de metadata aquí se aplica
// después de la hidratación y pisaría el de la página.
export const metadata: Metadata = { applicationName: 'JiraKlone' };

export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="es">
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
