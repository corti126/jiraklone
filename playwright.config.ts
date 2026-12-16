import { e2eConfig } from './e2e/playwright.base';

// Pruebas sin sesión y con API simulada. Las autenticadas se omiten si web/API apuntan a producción:
// usar npm run test:e2e:local (docs/E2E-SUPABASE-LOCAL.md).
export default e2eConfig('e2e/.env');
