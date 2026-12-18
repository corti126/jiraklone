import type { Metadata, Viewport } from 'next';
import { ReactNode } from 'react';
import { Providers } from '../components/Providers';
import './globals.css';

// El título lo pone cada pantalla con useDocumentTitle: un title de metadata aquí se aplica
// después de la hidratación y pisaría el de la página.
export const metadata: Metadata = { applicationName: 'JiraKlone' };

export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

const THEME_SCRIPT = "try{var t=localStorage.getItem('theme');if(!t)t=matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';document.documentElement.dataset.theme=t}catch(e){}";

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    // suppressHydrationWarning: el script de abajo pone data-theme antes de hidratar.
    <html lang="es" suppressHydrationWarning>
      <head>
        {/* Aplica el tema guardado (o el del sistema) antes del primer pintado, sin parpadeo. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
