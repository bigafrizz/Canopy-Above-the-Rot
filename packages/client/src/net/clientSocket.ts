import type { ClientMessage, ServerMessage, WorldState } from '@canopy/shared';

export interface SocketHandlers {
  onJoined: (data: {
    code: string;
    playerId: string;
    world: WorldState;
    lanUrls: string[];
  }) => void;
  onSnapshot: (world: WorldState) => void;
  onError: (message: string) => void;
  onDisconnect: () => void;
}

export class CanopyClientSocket {
  private ws: WebSocket | null = null;
  private handlers: SocketHandlers;
  public rttMs = 0;
  private pingTimer: number | null = null;

  constructor(handlers: SocketHandlers) {
    this.handlers = handlers;
  }

  public connect(url: string, onOpen: () => void): void {
    this.disconnect();
    const cleanUrl = url.trim();
    const ws = new WebSocket(cleanUrl);
    this.ws = ws;

    ws.onopen = () => {
      this.startRttLoop();
      onOpen();
    };

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as ServerMessage;
        if (msg.type === 'room_joined') {
          this.handlers.onJoined({
            code: msg.code,
            playerId: msg.playerId,
            world: msg.world,
            lanUrls: msg.lanUrls,
          });
        } else if (msg.type === 'snapshot') {
          this.handlers.onSnapshot(msg.world);
        } else if (msg.type === 'error') {
          this.handlers.onError(msg.message);
        } else if (msg.type === 'pong_rtt') {
          this.rttMs = Math.max(0, Math.round(performance.now() - msg.ts));
        }
      } catch {
        // Ignore malformed messages
      }
    };

    ws.onerror = () => {
      this.handlers.onError(`Could not reach server at ${cleanUrl}`);
    };

    ws.onclose = () => {
      this.stopRttLoop();
      if (this.ws === ws) {
        this.ws = null;
        this.handlers.onDisconnect();
      }
    };
  }

  public send(msg: ClientMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  public disconnect(): void {
    this.stopRttLoop();
    if (this.ws) {
      const old = this.ws;
      this.ws = null;
      old.onclose = null;
      old.close();
    }
  }

  private startRttLoop(): void {
    this.stopRttLoop();
    this.pingTimer = window.setInterval(() => {
      this.send({ type: 'ping_rtt', ts: performance.now() });
    }, 3000);
  }

  private stopRttLoop(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }
}
