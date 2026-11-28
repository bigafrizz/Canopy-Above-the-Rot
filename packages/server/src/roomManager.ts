import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { WebSocket } from 'ws';
import {
  GameSimulation,
  SIM_DT,
  SIM_TICK_RATE,
  type ClientMessage,
  type ServerMessage,
  type WorldState,
} from '@canopy/shared';
import { generateRoomCode, isValidRoomCode, normalizeRoomCode } from './roomCode.js';

interface ConnectedClient {
  ws: WebSocket;
  playerId: string;
  roomCode: string;
}

interface RoomInstance {
  code: string;
  sim: GameSimulation;
  clients: Map<string, ConnectedClient>;
  lastActivityMs: number;
  lastSaveMs: number;
}

export class RoomManager {
  private rooms: Map<string, RoomInstance> = new Map();
  private socketToClient: Map<WebSocket, ConnectedClient> = new Map();
  private tickHandle: ReturnType<typeof setInterval> | null = null;
  private readonly saveDir: string | null;
  private readonly lanUrlsProvider: () => string[];

  constructor(options: { saveDir?: string | null; lanUrlsProvider?: () => string[] } = {}) {
    this.saveDir = options.saveDir ?? null;
    this.lanUrlsProvider = options.lanUrlsProvider ?? (() => []);
    if (this.saveDir) {
      fs.mkdirSync(this.saveDir, { recursive: true });
    }
  }

  public start(): void {
    if (this.tickHandle) return;
    this.tickHandle = setInterval(() => this.tickAllRooms(), Math.round(1000 / SIM_TICK_RATE));
  }

  public stop(): void {
    if (this.tickHandle) {
      clearInterval(this.tickHandle);
      this.tickHandle = null;
    }
    for (const room of this.rooms.values()) {
      this.persistRoom(room);
    }
    this.rooms.clear();
    this.socketToClient.clear();
  }

  public getRoomSummary(): Array<{ code: string; players: number; dayCount: number }> {
    return Array.from(this.rooms.values()).map((r) => ({
      code: r.code,
      players: r.clients.size,
      dayCount: r.sim.state.dayCount,
    }));
  }

  public handleDisconnect(ws: WebSocket): void {
    const client = this.socketToClient.get(ws);
    if (!client) return;
    this.socketToClient.delete(ws);

    const room = this.rooms.get(client.roomCode);
    if (!room) return;
    room.clients.delete(client.playerId);
    room.sim.removePlayer(client.playerId);
    room.lastActivityMs = Date.now();
    this.persistRoom(room);
  }

  public handleMessage(ws: WebSocket, raw: string): void {
    let msg: ClientMessage;
    try {
      msg = JSON.parse(raw) as ClientMessage;
    } catch {
      this.send(ws, { type: 'error', message: 'Invalid JSON message.' });
      return;
    }

    if (msg.type === 'ping_rtt') {
      this.send(ws, { type: 'pong_rtt', ts: msg.ts });
      return;
    }

    if (msg.type === 'create_room') {
      this.handleDisconnect(ws);
      const existingCodes = new Set(this.rooms.keys());
      const code = generateRoomCode(existingCodes);
      const seed = msg.seed?.trim() || `CANOPY-${code}`;
      const sim = new GameSimulation(seed);
      const room: RoomInstance = {
        code,
        sim,
        clients: new Map(),
        lastActivityMs: Date.now(),
        lastSaveMs: Date.now(),
      };
      this.rooms.set(code, room);
      this.attachPlayerToRoom(ws, room, msg.playerName);
      this.persistRoom(room);
      return;
    }

    if (msg.type === 'join_room') {
      this.handleDisconnect(ws);
      const code = normalizeRoomCode(msg.code);
      if (!isValidRoomCode(code)) {
        this.send(ws, {
          type: 'error',
          message: 'Room code must be 6 letters/numbers (example: K7M-4PX).',
        });
        return;
      }

      let room = this.rooms.get(code);
      if (!room) {
        const restored = this.loadRoomFromDisk(code);
        if (restored) {
          room = restored;
          this.rooms.set(code, room);
        }
      }

      if (!room) {
        this.send(ws, {
          type: 'error',
          message: `Room "${code}" not found. Check the code or host a new room.`,
        });
        return;
      }

      if (room.clients.size >= 8) {
        this.send(ws, { type: 'error', message: 'Room is full (max 8 survivors).' });
        return;
      }

      this.attachPlayerToRoom(ws, room, msg.playerName);
      return;
    }

    // All remaining actions require being in a room
    const client = this.socketToClient.get(ws);
    if (!client) {
      this.send(ws, { type: 'error', message: 'Join or create a room first.' });
      return;
    }
    const room = this.rooms.get(client.roomCode);
    if (!room) return;
    room.lastActivityMs = Date.now();

    const { sim } = room;
    const pid = client.playerId;

    switch (msg.type) {
      case 'input':
        sim.setInput(pid, msg.input);
        break;
      case 'interact':
        sim.triggerInteract(pid);
        break;
      case 'jump_glide': {
        const res = sim.triggerJumpGlide(pid);
        if (!res.ok && res.message) {
          this.send(ws, { type: 'error', message: res.message });
        }
        break;
      }
      case 'build_link': {
        const res = sim.buildLink(
          pid,
          msg.kind,
          msg.fromPlatformId,
          msg.toPlatformId,
          msg.useSteelCable,
        );
        if (!res.ok) this.send(ws, { type: 'error', message: res.message });
        break;
      }
      case 'place_block': {
        const res = sim.placeBlock(pid, msg.kind, msg.x, msg.y, msg.z);
        if (!res.ok) this.send(ws, { type: 'error', message: res.message });
        break;
      }
      case 'break_block': {
        const res = sim.breakBlock(pid, msg.blockId);
        if (!res.ok) this.send(ws, { type: 'error', message: res.message });
        break;
      }
      case 'build_launch_perch': {
        const res = sim.buildLaunchPerch(pid, msg.platformId);
        if (!res.ok) this.send(ws, { type: 'error', message: res.message });
        break;
      }
      case 'build_station': {
        const res = sim.buildStation(pid, msg.padId, msg.stationKind);
        if (!res.ok) this.send(ws, { type: 'error', message: res.message });
        break;
      }
      case 'craft': {
        const res = sim.craftItem(pid, msg.recipeId);
        if (!res.ok) this.send(ws, { type: 'error', message: res.message });
        break;
      }
      case 'consume': {
        const res = sim.consumeItem(pid, msg.resourceId);
        if (!res.ok) this.send(ws, { type: 'error', message: res.message });
        break;
      }
      case 'stash_transfer': {
        const res = sim.transferStash(pid, msg.resourceId, msg.direction, msg.amount);
        if (!res.ok) this.send(ws, { type: 'error', message: res.message });
        break;
      }
      case 'melee_shove':
        sim.meleeShove(pid);
        break;
      case 'throw_decoy': {
        const res = sim.throwDecoy(pid);
        if (!res.ok) this.send(ws, { type: 'error', message: res.message });
        break;
      }
      case 'send_ping':
        sim.sendPing(pid, msg.kind);
        break;
    }
  }

  private attachPlayerToRoom(ws: WebSocket, room: RoomInstance, playerName: string): void {
    const playerId = `p_${crypto.randomBytes(5).toString('hex')}`;
    room.sim.addPlayer(playerId, playerName);

    const client: ConnectedClient = { ws, playerId, roomCode: room.code };
    room.clients.set(playerId, client);
    this.socketToClient.set(ws, client);
    room.lastActivityMs = Date.now();

    this.send(ws, {
      type: 'room_joined',
      code: room.code,
      playerId,
      world: room.sim.state,
      lanUrls: this.lanUrlsProvider(),
    });
    this.broadcastSnapshot(room);
  }

  private tickAllRooms(): void {
    const now = Date.now();
    for (const [code, room] of this.rooms.entries()) {
      if (room.clients.size > 0) {
        room.sim.step(SIM_DT);
        this.broadcastSnapshot(room);

        if (now - room.lastSaveMs > 20_000) {
          this.persistRoom(room);
          room.lastSaveMs = now;
        }
      } else if (now - room.lastActivityMs > 30 * 60_000) {
        // Evict idle empty room from RAM after 30 minutes (still saved on disk if saveDir set)
        this.persistRoom(room);
        this.rooms.delete(code);
      }
    }
  }

  private broadcastSnapshot(room: RoomInstance): void {
    const payload = JSON.stringify({
      type: 'snapshot',
      world: room.sim.state,
    } satisfies ServerMessage);

    for (const client of room.clients.values()) {
      if (client.ws.readyState === client.ws.OPEN) {
        client.ws.send(payload);
      }
    }
  }

  private send(ws: WebSocket, msg: ServerMessage): void {
    if (ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }

  private getRoomSavePath(code: string): string | null {
    if (!this.saveDir) return null;
    const safe = normalizeRoomCode(code).replace(/[^A-Z0-9-]/g, '');
    return path.join(this.saveDir, `${safe}.json`);
  }

  private persistRoom(room: RoomInstance): void {
    const filePath = this.getRoomSavePath(room.code);
    if (!filePath) return;
    try {
      const copy: WorldState = structuredClone(room.sim.state);
      copy.players = {}; // Players join fresh on reconnect while world structures/stash persist
      fs.writeFileSync(filePath, JSON.stringify(copy), 'utf-8');
    } catch {
      // Non-fatal persistence error
    }
  }

  private loadRoomFromDisk(code: string): RoomInstance | null {
    const filePath = this.getRoomSavePath(code);
    if (!filePath || !fs.existsSync(filePath)) return null;
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as WorldState;
      const sim = new GameSimulation(parsed);
      return {
        code,
        sim,
        clients: new Map(),
        lastActivityMs: Date.now(),
        lastSaveMs: Date.now(),
      };
    } catch {
      return null;
    }
  }
}
