import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { ClientMessage, ServerMessage } from '@canopy/shared';
import { createCanopyServer, type CanopyServerHandle } from '../index.js';
import { isValidRoomCode, normalizeRoomCode } from '../roomCode.js';

function connectClient(url: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

function waitForMessage<T extends ServerMessage['type']>(
  ws: WebSocket,
  type: T,
  predicate?: (msg: Extract<ServerMessage, { type: T }>) => boolean,
): Promise<Extract<ServerMessage, { type: T }>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${type}`)), 6000);
    const onMsg = (data: WebSocket.RawData) => {
      const parsed = JSON.parse(data.toString()) as ServerMessage;
      if (parsed.type === type) {
        const typed = parsed as Extract<ServerMessage, { type: T }>;
        if (!predicate || predicate(typed)) {
          clearTimeout(timer);
          ws.off('message', onMsg);
          resolve(typed);
        }
      }
    };
    ws.on('message', onMsg);
  });
}

function sendMsg(ws: WebSocket, msg: ClientMessage): void {
  ws.send(JSON.stringify(msg));
}

describe('LAN & Cross-Play Room-Code Multiplayer Server', () => {
  let server: CanopyServerHandle | null = null;
  const openSockets: WebSocket[] = [];

  afterEach(async () => {
    for (const s of openSockets) s.close();
    openSockets.length = 0;
    if (server) {
      await server.close();
      server = null;
    }
  });

  it('normalizes and validates 6-character shareable room codes', () => {
    expect(normalizeRoomCode('k7m4px')).toBe('K7M-4PX');
    expect(isValidRoomCode('k7m-4px')).toBe(true);
    expect(isValidRoomCode('BAD')).toBe(false);
  });

  it('hosts a room by code, joins a second cross-play client, and syncs shared bridge building', async () => {
    server = await createCanopyServer({ port: 0, host: '127.0.0.1', saveDir: null });
    const url = `ws://127.0.0.1:${server.port}`;

    const hostWs = await connectClient(url);
    const guestWs = await connectClient(url);
    openSockets.push(hostWs, guestWs);

    // 1. Host creates a room
    const hostJoinedPromise = waitForMessage(hostWs, 'room_joined');
    sendMsg(hostWs, { type: 'create_room', playerName: 'TabletHost', seed: 'MP-TEST-SEED' });
    const hostJoined = await hostJoinedPromise;

    expect(isValidRoomCode(hostJoined.code)).toBe(true);
    expect(Object.keys(hostJoined.world.players)).toHaveLength(1);

    // 2. Guest joins using the shared room code (even typed lowercase without dash!)
    const guestJoinedPromise = waitForMessage(guestWs, 'room_joined');
    sendMsg(guestWs, {
      type: 'join_room',
      code: hostJoined.code.replace('-', '').toLowerCase(),
      playerName: 'PCGuest',
    });
    const guestJoined = await guestJoinedPromise;

    expect(guestJoined.code).toBe(hostJoined.code);
    expect(Object.keys(guestJoined.world.players)).toHaveLength(2);

    // 3. Host moves onto West Dock (via stairs or crafting/building from main deck) & builds a station
    const openPad = hostJoined.world.stations.find((s) => s.builtKind === null)!;
    const syncedStationPromise = waitForMessage(
      guestWs,
      'snapshot',
      (snap) => snap.world.stations.some((s) => s.id === openPad.id && s.builtKind === 'workbench'),
    );

    sendMsg(hostWs, {
      type: 'build_station',
      padId: openPad.id,
      stationKind: 'workbench',
    });

    const syncedSnap = await syncedStationPromise;
    expect(
      syncedSnap.world.stations.some((s) => s.id === openPad.id && s.builtKind === 'workbench'),
    ).toBe(true);
  });
});
