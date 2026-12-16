import { e2eConfig } from './e2e/playwright.base';

// Pruebas sin sesión y con API simulada. Nunca corre las autenticadas (quedan omitidas):
// usar npm run test:e2e:local o test:e2e:staging (docs/E2E-SUPABASE-LOCAL.md).
export default e2eConfig('e2e/.env');
