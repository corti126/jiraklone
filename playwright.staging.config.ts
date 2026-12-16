import { e2eConfig } from './e2e/playwright.base';

// E2E autenticado contra un proyecto Supabase de STAGING (nunca producción). Ver docs/E2E-SUPABASE-LOCAL.md.
export default e2eConfig('e2e/.env.staging.local', 'staging');
