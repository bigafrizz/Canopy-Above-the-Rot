import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DESKTOP_DIR = path.join(ROOT, 'packages/desktop');
const STAGE_DIR = path.join(DESKTOP_DIR, 'stage');
const RELEASE_DIR = path.join(ROOT, 'release');

// 1. Build shared, web client, and embedded LAN server CJS bundle
execSync('node scripts/prepare-desktop.mjs', { cwd: ROOT, stdio: 'inherit' });

// 2. Stage a clean self-contained app directory (prevents electron-builder from pruning root workspace)
const rootPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf-8'));
const electronPkg = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'node_modules/electron/package.json'), 'utf-8'),
);

fs.rmSync(STAGE_DIR, { recursive: true, force: true });
fs.mkdirSync(path.join(STAGE_DIR, 'node_modules'), { recursive: true });
fs.cpSync(path.join(DESKTOP_DIR, 'dist'), path.join(STAGE_DIR, 'dist'), { recursive: true });
fs.copyFileSync(path.join(DESKTOP_DIR, 'main.cjs'), path.join(STAGE_DIR, 'main.cjs'));
fs.copyFileSync(path.join(DESKTOP_DIR, 'preload.cjs'), path.join(STAGE_DIR, 'preload.cjs'));

const stagePkg = {
  name: 'canopy-above-the-rot-desktop',
  version: rootPkg.version || '0.1.0',
  description: 'Canopy: Above the Rot — Offline Windows Desktop App with Built-In LAN Co-op Server',
  author: 'BigAFrizz',
  main: 'main.cjs',
  build: {
    appId: 'com.canopy.survivors.desktop',
    productName: 'Canopy Above the Rot',
    electronVersion: electronPkg.version,
    electronDist: path.join(ROOT, 'node_modules/electron/dist'),
    npmRebuild: false,
    nodeGypRebuild: false,
    directories: {
      output: RELEASE_DIR,
    },
    files: ['main.cjs', 'preload.cjs', 'dist/**/*', 'package.json'],
    win: {
      signAndEditExecutable: false,
      target: ['portable'],
    },
    portable: {
      artifactName: 'Canopy-Above-the-Rot-Windows.exe',
    },
  },
};
fs.writeFileSync(path.join(STAGE_DIR, 'package.json'), `${JSON.stringify(stagePkg, null, 2)}\n`, 'utf-8');

// 3. Package portable Windows .exe
const ebBin = path.join(
  ROOT,
  'node_modules/.bin',
  process.platform === 'win32' ? 'electron-builder.cmd' : 'electron-builder',
);
execSync(`"${ebBin}" --win portable`, { cwd: STAGE_DIR, stdio: 'inherit' });

const exePath = path.join(RELEASE_DIR, 'Canopy-Above-the-Rot-Windows.exe');
if (!fs.existsSync(exePath)) {
  throw new Error(`Expected portable EXE not found at ${exePath}`);
}
const sizeMb = (fs.statSync(exePath).size / (1024 * 1024)).toFixed(2);
console.log(`\nBuilt Portable Windows EXE successfully: ${exePath} (${sizeMb} MB)`);
