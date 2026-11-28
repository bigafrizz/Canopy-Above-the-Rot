export type RuntimeKind = 'android_apk' | 'windows_exe' | 'pwa';

export interface GitHubReleaseAsset {
  name: string;
  browser_download_url: string;
}

export interface GitHubReleasePayload {
  tag_name?: string;
  html_url?: string;
  name?: string;
  body?: string;
  assets?: GitHubReleaseAsset[];
}

export interface UpdateInfo {
  available: boolean;
  source: 'service_worker' | 'github_release' | 'version_json' | 'none';
  currentVersion: string;
  latestVersion: string;
  downloadUrl?: string;
  releaseUrl?: string;
  notes?: string;
}

export function normalizeVersion(raw: string): string {
  return raw.trim().replace(/^v/i, '');
}

/**
 * Returns > 0 if `a > b`, < 0 if `a < b`, and 0 if equal (SemVer major.minor.patch).
 */
export function compareSemver(a: string, b: string): number {
  const parse = (v: string) => {
    const clean = normalizeVersion(v).split('-')[0];
    const parts = clean.split('.').map((n) => Number.parseInt(n, 10));
    return [
      Number.isFinite(parts[0]) ? parts[0] : 0,
      Number.isFinite(parts[1]) ? parts[1] : 0,
      Number.isFinite(parts[2]) ? parts[2] : 0,
    ];
  };
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}

export function detectRuntime(): RuntimeKind {
  if (typeof window !== 'undefined') {
    if (window.canopyDesktop?.isDesktop) return 'windows_exe';
    if (window.Capacitor?.isNativePlatform?.()) return 'android_apk';
  }
  return 'pwa';
}

export function pickDownloadUrlForRuntime(
  release: GitHubReleasePayload,
  runtime: RuntimeKind,
): string | undefined {
  const assets = release.assets ?? [];
  if (runtime === 'android_apk') {
    const apk = assets.find((a) => a.name.toLowerCase().endsWith('.apk'));
    if (apk) return apk.browser_download_url;
  } else if (runtime === 'windows_exe') {
    const exe = assets.find((a) => a.name.toLowerCase().endsWith('.exe'));
    if (exe) return exe.browser_download_url;
  }
  return release.html_url;
}

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export class UpdateManager {
  public readonly currentVersion: string;
  public readonly githubRepo: string;
  public readonly runtime: RuntimeKind;

  private waitingWorker: ServiceWorker | null = null;
  private swRegistration: ServiceWorkerRegistration | null = null;
  private deferredInstallPrompt: BeforeInstallPromptEvent | null = null;
  public offlineReady = false;

  constructor(
    currentVersion = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.1.0',
    githubRepo = typeof __GITHUB_REPO__ !== 'undefined'
      ? __GITHUB_REPO__
      : 'bigafrizz/Canopy-Above-the-Rot',
  ) {
    this.currentVersion = normalizeVersion(currentVersion);
    this.githubRepo = githubRepo;
    this.runtime = detectRuntime();
  }

  public initPwaSupport(callbacks: {
    onOfflineReady: () => void;
    onSwUpdateReady: (info: UpdateInfo) => void;
    onInstallAvailable: (available: boolean) => void;
  }): void {
    if (typeof window === 'undefined') return;

    // Capture Android Chrome / Edge "Add to Home Screen / Install App" prompt
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      this.deferredInstallPrompt = e as BeforeInstallPromptEvent;
      callbacks.onInstallAvailable(true);
    });

    window.addEventListener('appinstalled', () => {
      this.deferredInstallPrompt = null;
      callbacks.onInstallAvailable(false);
    });

    // Never register a browser SW inside Capacitor native APK or Electron file:// shell
    if (this.runtime !== 'pwa' || window.location.protocol === 'file:' || !('serviceWorker' in navigator)) {
      if (this.runtime !== 'pwa') {
        this.offlineReady = true;
        callbacks.onOfflineReady();
      }
      return;
    }

    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloading) return;
      reloading = true;
      window.location.reload();
    });

    navigator.serviceWorker
      .register('./sw.js', { scope: './' })
      .then((reg) => {
        this.swRegistration = reg;

        const notifyUpdate = (worker: ServiceWorker) => {
          this.waitingWorker = worker;
          callbacks.onSwUpdateReady({
            available: true,
            source: 'service_worker',
            currentVersion: this.currentVersion,
            latestVersion: 'new build',
          });
        };

        if (reg.waiting) {
          notifyUpdate(reg.waiting);
        }

        if (reg.active && !reg.waiting) {
          this.offlineReady = true;
          callbacks.onOfflineReady();
        }

        reg.addEventListener('updatefound', () => {
          const installing = reg.installing;
          if (!installing) return;
          installing.addEventListener('statechange', () => {
            if (installing.state === 'installed') {
              if (navigator.serviceWorker.controller) {
                notifyUpdate(installing);
              } else {
                this.offlineReady = true;
                callbacks.onOfflineReady();
              }
            }
          });
        });
      })
      .catch(() => {
        // Dev server (vite dev) does not serve dist/sw.js — fail cleanly without noise
      });
  }

  public async promptInstallPwa(): Promise<boolean> {
    if (!this.deferredInstallPrompt) return false;
    await this.deferredInstallPrompt.prompt();
    const choice = await this.deferredInstallPrompt.userChoice;
    this.deferredInstallPrompt = null;
    return choice.outcome === 'accepted';
  }

  public applyPwaUpdate(): boolean {
    if (this.waitingWorker) {
      this.waitingWorker.postMessage({ type: 'SKIP_WAITING' });
      return true;
    }
    if (this.runtime === 'pwa' && typeof window !== 'undefined') {
      window.location.reload();
      return true;
    }
    return false;
  }

  public async checkForUpdates(fetchImpl: typeof fetch = fetch): Promise<UpdateInfo> {
    const none: UpdateInfo = {
      available: false,
      source: 'none',
      currentVersion: this.currentVersion,
      latestVersion: this.currentVersion,
    };

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return none;
    }

    // 1. Trigger SW background check if registered
    try {
      await this.swRegistration?.update();
    } catch {
      // Ignore offline SW update error
    }

    if (this.waitingWorker) {
      return {
        available: true,
        source: 'service_worker',
        currentVersion: this.currentVersion,
        latestVersion: 'new build',
      };
    }

    // 2. For PWA, check same-origin version.json (published via GitHub Pages)
    if (this.runtime === 'pwa' && typeof window !== 'undefined' && window.location.protocol !== 'file:') {
      try {
        const res = await fetchImpl(`./version.json?t=${Date.now()}`, { cache: 'no-store' });
        if (res.ok) {
          const data = (await res.json()) as { version?: string };
          if (data.version && compareSemver(data.version, this.currentVersion) > 0) {
            return {
              available: true,
              source: 'version_json',
              currentVersion: this.currentVersion,
              latestVersion: normalizeVersion(data.version),
            };
          }
        }
      } catch {
        // Offline or local dev server without version.json
      }
    }

    // 3. Check GitHub Releases API for official versioned builds (.apk / .exe / PWA release notes)
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      const res = await fetchImpl(
        `https://api.github.com/repos/${this.githubRepo}/releases/latest`,
        {
          headers: { Accept: 'application/vnd.github+json' },
          signal: controller.signal,
        },
      );
      clearTimeout(timeout);

      if (res.ok) {
        const release = (await res.json()) as GitHubReleasePayload;
        const latest = normalizeVersion(release.tag_name ?? '');
        if (latest && compareSemver(latest, this.currentVersion) > 0) {
          return {
            available: true,
            source: 'github_release',
            currentVersion: this.currentVersion,
            latestVersion: latest,
            downloadUrl: pickDownloadUrlForRuntime(release, this.runtime),
            releaseUrl: release.html_url,
            notes: release.name || release.body?.slice(0, 140),
          };
        }
      }
    } catch {
      // Offline or no published GitHub Release yet — stay completely silent
    }

    return none;
  }
}
