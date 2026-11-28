/// <reference types="vite/client" />

interface CanopyDesktopBridge {
  isDesktop: boolean;
  appVersion: string;
  startLanHost: (port?: number) => Promise<{ ok: boolean; port?: number; lanUrls?: string[]; error?: string }>;
  stopLanHost: () => Promise<{ ok: boolean }>;
  getLanHostStatus: () => Promise<{ running: boolean; port?: number; lanUrls: string[] }>;
  openExternal: (url: string) => Promise<void>;
}

declare global {
  const __APP_VERSION__: string;
  const __GITHUB_REPO__: string;
  const __BUILD_TIME__: string;

  interface Window {
    Capacitor?: {
      isNativePlatform?: () => boolean;
      getPlatform?: () => string;
    };
    canopyDesktop?: CanopyDesktopBridge;
  }
}

export {};
