import { e2eConfig } from './e2e/playwright.base';

// E2E autenticado contra Supabase LOCAL (Docker). Ver docs/E2E-SUPABASE-LOCAL.md.
export default e2eConfig('e2e/.env.stack.local', 'stack');
