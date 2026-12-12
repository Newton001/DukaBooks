// Runs the production standalone server the way the Docker image does: copies static assets next to
// the traced server, then starts it. Used by Playwright so e2e tests exercise the deployable artefact.
import { cpSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const app = join(dirname(fileURLToPath(import.meta.url)), '..');
const root = join(app, '.next/standalone/apps/web');
if (!existsSync(join(root, 'server.js')))
  throw new Error('Run `pnpm build` first (standalone output missing).');
cpSync(join(app, '.next/static'), join(root, '.next/static'), { recursive: true });
if (existsSync(join(app, 'public')))
  cpSync(join(app, 'public'), join(root, 'public'), { recursive: true });
const port = process.argv[2] ?? process.env.PORT ?? '3000';
const child = spawn(process.execPath, [join(root, 'server.js')], {
  stdio: 'inherit',
  // Bind to 'localhost' (or 0.0.0.0 as in Docker), not 127.0.0.1: with a 127.0.0.1 bind, Next 16.5 treats
  // same-origin rewrites from the proxy (next-intl's /en rewrite) as external and loops.
  env: { ...process.env, PORT: port, HOSTNAME: process.env.E2E_HOSTNAME ?? 'localhost' },
});
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => child.kill(s));
child.on('exit', (c) => process.exit(c ?? 0));
