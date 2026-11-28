import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { build as esbuild } from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DESKTOP_DIR = path.join(ROOT, 'packages/desktop');
const DESKTOP_DIST = path.join(DESKTOP_DIR, 'dist');
const CLIENT_DIST = path.join(ROOT, 'packages/client/dist');

console.log('1/3 Building shared & web client...');
execSync('npm run build -w @canopy/shared && npm run build -w @canopy/client', {
  cwd: ROOT,
  stdio: 'inherit',
});

console.log('2/3 Bundling embedded LAN Co-op Server for Desktop EXE...');
fs.rmSync(DESKTOP_DIST, { recursive: true, force: true });
fs.mkdirSync(path.join(DESKTOP_DIST, 'web'), { recursive: true });
fs.cpSync(CLIENT_DIST, path.join(DESKTOP_DIST, 'web'), { recursive: true });

await esbuild({
  entryPoints: [path.join(ROOT, 'packages/server/src/index.ts')],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  outfile: path.join(DESKTOP_DIST, 'server-bundle.cjs'),
  alias: {
    '@canopy/shared': path.join(ROOT, 'packages/shared/src/index.ts'),
  },
  external: ['bufferutil', 'utf-8-validate'],
});

console.log('3/3 Desktop bundle ready in packages/desktop/dist');
