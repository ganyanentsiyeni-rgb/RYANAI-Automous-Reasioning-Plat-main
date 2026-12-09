import { fileURLToPath } from 'node:url';

const projectRoot = new URL('../../', import.meta.url);
process.env.RYANAI_NETLIFY_SERVER = 'true';
process.env.RYANAI_DATABASE_MANIFEST_PATH ??= fileURLToPath(new URL('database.yml', projectRoot));
process.env.RYANAI_NETLIFY_SPA_FILE ??= fileURLToPath(new URL('dist/index.html', projectRoot));

const { serverStarted } = await import('../../dist/server/server/launcher.js');
await serverStarted;
