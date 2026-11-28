import { defineConfig, type Plugin } from 'vite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const rootPkgPath = path.resolve(__dirname, '../../package.json');
const rootPkg = JSON.parse(fs.readFileSync(rootPkgPath, 'utf-8')) as { version?: string };
const APP_VERSION = rootPkg.version ?? '0.1.0';
const GITHUB_REPO = 'bigafrizz/Canopy-Above-the-Rot';

function walkRelativeFiles(dir: string, baseDir = dir): string[] {
  const results: string[] = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkRelativeFiles(full, baseDir));
    } else if (!entry.name.endsWith('.map')) {
      const rel = `./${path.relative(baseDir, full).replace(/\\/g, '/')}`;
      results.push(rel);
    }
  }
  return results;
}

function canopyPwaPlugin(): Plugin {
  let outDirAbs = path.resolve(__dirname, 'dist');
  return {
    name: 'canopy-pwa-sw-plugin',
    apply: 'build',
    configResolved(config) {
      outDirAbs = path.resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const files = walkRelativeFiles(outDirAbs).filter(
        (f) => f !== './sw.js' && f !== './version.json',
      );
      const precacheUrls = Array.from(new Set(['./', './index.html', ...files]));
      const buildHash = crypto
        .createHash('sha256')
        .update(APP_VERSION + precacheUrls.join('|'))
        .digest('hex')
        .slice(0, 10);
      const cacheName = `canopy-v${APP_VERSION}-${buildHash}`;
      const buildTime = new Date().toISOString();

      const versionPayload = {
        version: APP_VERSION,
        buildId: buildHash,
        buildTime,
        repo: GITHUB_REPO,
      };
      fs.writeFileSync(
        path.join(outDirAbs, 'version.json'),
        `${JSON.stringify(versionPayload, null, 2)}\n`,
        'utf-8',
      );

      const swSource = `// Auto-generated offline-first PWA Service Worker for Canopy: Above the Rot
const CACHE_NAME = ${JSON.stringify(cacheName)};
const PRECACHE_URLS = ${JSON.stringify(precacheUrls, null, 2)};

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS))
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k.startsWith('canopy-') && k !== CACHE_NAME)
          .map((k) => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // Never intercept cross-origin APIs (GitHub releases, LAN WS) or live version.json checks
  if (url.origin !== self.location.origin || url.pathname.endsWith('/version.json') || url.pathname === '/version.json') {
    return;
  }

  // Navigation requests: Network-first so online tablets get fresh updates, fallback to cached index.html offline
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put('./index.html', copy));
          return res;
        })
        .catch(() => caches.match('./index.html').then((r) => r || caches.match('./')))
    );
    return;
  }

  // Static game assets (JS, CSS, icons, manifest): Cache-first for instant 0ms offline launch
  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res && res.status === 200 && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy));
        }
        return res;
      });
    })
  );
});
`;
      fs.writeFileSync(path.join(outDirAbs, 'sw.js'), swSource, 'utf-8');
    },
  };
}

export default defineConfig({
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(APP_VERSION),
    __GITHUB_REPO__: JSON.stringify(GITHUB_REPO),
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },
  plugins: [canopyPwaPlugin()],
  resolve: {
    alias: {
      '@canopy/shared': path.resolve(__dirname, '../shared/src/index.ts'),
    },
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
    target: 'es2022',
  },
});
