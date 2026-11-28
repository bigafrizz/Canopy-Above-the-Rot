import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { RoomManager } from './roomManager.js';

export interface CanopyServerOptions {
  port?: number;
  host?: string;
  saveDir?: string | null;
}

export interface CanopyServerHandle {
  port: number;
  host: string;
  lanUrls: string[];
  close: () => Promise<void>;
}

export function detectLanIpv4Addresses(): string[] {
  const ifaces = os.networkInterfaces();
  const addrs: string[] = [];
  for (const list of Object.values(ifaces)) {
    if (!list) continue;
    for (const info of list) {
      if (info.family === 'IPv4' && !info.internal) {
        addrs.push(info.address);
      }
    }
  }
  return addrs;
}

export async function createCanopyServer(
  options: CanopyServerOptions = {},
): Promise<CanopyServerHandle> {
  const host = options.host ?? '0.0.0.0';
  const requestedPort = options.port ?? Number(process.env.PORT || 8787);

  let activePort = requestedPort;
  const getLanUrls = () => {
    const ips = detectLanIpv4Addresses();
    return ips.map((ip) => `ws://${ip}:${activePort}`);
  };

  const roomManager = new RoomManager({
    saveDir: options.saveDir,
    lanUrlsProvider: getLanUrls,
  });

  const httpServer = http.createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.url === '/api/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          service: 'canopy-coop-server',
          rooms: roomManager.getRoomSummary(),
        }),
      );
      return;
    }

    if (req.url === '/api/lan-info') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          port: activePort,
          lanUrls: getLanUrls(),
          rooms: roomManager.getRoomSummary().length,
        }),
      );
      return;
    }

    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Canopy: Above the Rot — Co-op Room Server running. Connect via WebSocket.\n');
  });

  const wss = new WebSocketServer({ server: httpServer });
  wss.on('connection', (ws) => {
    ws.on('message', (data) => {
      roomManager.handleMessage(ws, data.toString());
    });
    ws.on('close', () => {
      roomManager.handleDisconnect(ws);
    });
    ws.on('error', () => {
      roomManager.handleDisconnect(ws);
    });
  });

  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(requestedPort, host, () => {
      httpServer.off('error', reject);
      const addr = httpServer.address();
      if (addr && typeof addr === 'object') {
        activePort = addr.port;
      }
      resolve();
    });
  });

  roomManager.start();

  return {
    port: activePort,
    host,
    lanUrls: getLanUrls(),
    close: async () => {
      roomManager.stop();
      for (const ws of wss.clients) {
        ws.terminate();
      }
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    },
  };
}

// Direct CLI entry point (guarded so CJS desktop bundles import cleanly without auto-starting)
const metaUrl = typeof import.meta !== 'undefined' ? import.meta.url : undefined;
const isMain = Boolean(
  metaUrl &&
    process.argv[1] &&
    path.resolve(fileURLToPath(metaUrl)) === path.resolve(process.argv[1]),
);

if (isMain && metaUrl) {
  const saveDir = path.resolve(path.dirname(fileURLToPath(metaUrl)), '../data/rooms');
  createCanopyServer({ saveDir })
    .then((server) => {
      console.log(`\n🌲 Canopy: Above the Rot — LAN & Cross-Play Server`);
      console.log(`   Local: ws://localhost:${server.port}`);
      for (const url of server.lanUrls) {
        console.log(`   LAN Wi-Fi (for Android Tablets): ${url}`);
      }
      console.log(`   Health: http://localhost:${server.port}/api/health\n`);
    })
    .catch((err) => {
      console.error('Failed to start Canopy server:', err);
      process.exit(1);
    });
}
