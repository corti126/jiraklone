/**
 * Configuración pública del frontend.
 * NEXT_PUBLIC_API_URL: URL base del backend Express (sin barra final).
 */
export const API_BASE_URL = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000').replace(/\/+$/, '');
