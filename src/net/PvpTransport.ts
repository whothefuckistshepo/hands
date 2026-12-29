import Peer, { type DataConnection } from 'peerjs';
import type { OnlineOutcomePayload, RulesetConfig, Side } from '../engine/types';

export type ConnectionState =
  | 'idle'
  | 'hosting'
  | 'joining'
  | 'connected_local'
  | 'connected_webrtc'
  | 'disconnected';

export type PvpPacket =
  | { type: 'HELLO'; role: 'host' | 'guest'; ruleset?: RulesetConfig }
  | { type: 'RULESET_UPDATE'; ruleset: RulesetConfig }
  | { type: 'MATCH_START'; startingTurn: Side; ruleset: RulesetConfig }
  | { type: 'COIL_START'; turnSeq: number; side: Side }
  | {
      type: 'ACTION';
      turnSeq: number;
      side: Side;
      action: 'slap' | 'fake';
      enraged: boolean;
      coiled: boolean;
      fakeCount: number;
    }
  | { type: 'DODGE'; turnSeq: number; relMs: number }
  | { type: 'OUTCOME'; payload: OnlineOutcomePayload }
  | { type: 'REMATCH_REQ'; from: Side }
  | { type: 'PING'; t0: number }
  | { type: 'PONG'; t0: number };

export type NetEnvelope = PvpPacket & {
  senderId: string;
  seq: number;
};

export interface PvpTransportLike {
  send(packet: PvpPacket): void;
  getRole(): 'host' | 'guest';
  getRttMs(): number;
  isConnected(): boolean;
  onPacket(cb: (packet: PvpPacket) => void): void;
  onStateChange(cb: (state: ConnectionState, info?: string) => void): void;
  onRttChange(cb: (rttMs: number) => void): void;
}

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateRoomCode(): string {
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += ROOM_ALPHABET[Math.floor(Math.random() * ROOM_ALPHABET.length)];
  }
  return code;
}

export function sanitizeRoomCode(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[^A-Z2-9]/g, '')
    .slice(0, 4);
}

export function buildInviteUrl(code: string): string {
  const url = new URL(window.location.href);
  url.searchParams.set('room', sanitizeRoomCode(code));
  return url.toString();
}

export function readRoomCodeFromUrl(): string | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const raw = params.get('room');
    if (!raw) return null;
    const clean = sanitizeRoomCode(raw);
    return clean.length === 4 ? clean : null;
  } catch {
    return null;
  }
}

export async function shareOrCopyInvite(code: string): Promise<'shared' | 'copied' | 'failed'> {
  const url = buildInviteUrl(code);
  const text = `Join my HANDS! room — Code: ${code}`;

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title: 'HANDS! PvP', text, url });
      return 'shared';
    } catch {
      // User dismissed share or share unavailable -> fallback to copy
    }
  }

  try {
    await navigator.clipboard.writeText(url);
    return 'copied';
  } catch {
    return 'failed';
  }
}

export class PvpTransport implements PvpTransportLike {
  public readonly peerIdLocal = 'h-' + Math.random().toString(36).slice(2, 10);

  private roomCode = '';
  private role: 'host' | 'guest' = 'host';
  private state: ConnectionState = 'idle';
  private rttMs = 0;

  private bc: BroadcastChannel | null = null;
  private peer: Peer | null = null;
  private conn: DataConnection | null = null;
  private pingTimer: number | null = null;
  private hostRuleset?: RulesetConfig;

  private seqOut = 0;
  private readonly seenSeqBySender = new Map<string, number>();

  private packetCb: ((packet: PvpPacket) => void) | null = null;
  private stateCb: ((state: ConnectionState, info?: string) => void) | null = null;
  private rttCb: ((rttMs: number) => void) | null = null;

  public onPacket(cb: (packet: PvpPacket) => void): void {
    this.packetCb = cb;
  }

  public onStateChange(cb: (state: ConnectionState, info?: string) => void): void {
    this.stateCb = cb;
  }

  public onRttChange(cb: (rttMs: number) => void): void {
    this.rttCb = cb;
  }

  public getRoomCode(): string {
    return this.roomCode;
  }

  public getRole(): 'host' | 'guest' {
    return this.role;
  }

  public getConnectionState(): ConnectionState {
    return this.state;
  }

  public getRttMs(): number {
    return this.rttMs;
  }

  public isConnected(): boolean {
    return this.state === 'connected_local' || this.state === 'connected_webrtc';
  }

  private setState(state: ConnectionState, info?: string): void {
    this.state = state;
    this.stateCb?.(state, info);
  }

  public hostRoom(code?: string, ruleset?: RulesetConfig): string {
    this.disconnect();
    this.roomCode = sanitizeRoomCode(code ?? '') || generateRoomCode();
    this.role = 'host';
    this.hostRuleset = ruleset;
    this.setState('hosting', `Waiting for opponent — Code ${this.roomCode}`);

    this.setupBroadcastChannel();
    this.setupPeerHost();
    return this.roomCode;
  }

  public joinRoom(code: string): boolean {
    const clean = sanitizeRoomCode(code);
    if (clean.length !== 4) return false;

    this.disconnect();
    this.roomCode = clean;
    this.role = 'guest';
    this.setState('joining', `Connecting to room ${this.roomCode}...`);

    this.setupBroadcastChannel();
    // Instant local two-tab handshake via BroadcastChannel
    this.send({ type: 'HELLO', role: 'guest' });
    this.setupPeerGuest();
    return true;
  }

  public send(packet: PvpPacket): void {
    const envelope: NetEnvelope = {
      ...packet,
      senderId: this.peerIdLocal,
      seq: ++this.seqOut,
    };

    if (this.bc) {
      try {
        this.bc.postMessage(envelope);
      } catch {
        // Ignore closed channel
      }
    }

    if (this.conn && this.conn.open) {
      try {
        this.conn.send(envelope);
      } catch {
        // Ignore transient send error
      }
    }
  }

  public disconnect(): void {
    this.stopPingLoop();
    if (this.bc) {
      try {
        this.bc.close();
      } catch {
        // ignore
      }
      this.bc = null;
    }
    if (this.conn) {
      try {
        this.conn.close();
      } catch {
        // ignore
      }
      this.conn = null;
    }
    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // ignore
      }
      this.peer = null;
    }
    this.seenSeqBySender.clear();
    this.rttMs = 0;
    this.setState('idle');
  }

  private setupBroadcastChannel(): void {
    if (typeof BroadcastChannel === 'undefined') return;
    this.bc = new BroadcastChannel(`hands-room-${this.roomCode}`);
    this.bc.onmessage = (ev) => {
      const data = ev.data as NetEnvelope | undefined;
      if (!data || typeof data.type !== 'string') return;
      this.handleIncoming(data, 'local');
    };
  }

  private createPeerConfig() {
    return {
      debug: 0,
      config: {
        iceServers: [
          { urls: 'stun:stun.l.google.com:19302' },
          { urls: 'stun:stun1.l.google.com:19302' },
        ],
      },
    };
  }

  private setupPeerHost(): void {
    const peerId = `hands-sa-room-${this.roomCode}`;
    try {
      const peer = new Peer(peerId, this.createPeerConfig());
      this.peer = peer;

      peer.on('connection', (connection) => {
        if (this.conn && this.conn.open) {
          connection.close();
          return;
        }
        this.conn = connection;
        connection.on('open', () => {
          this.setState('connected_webrtc', `WebRTC live (${this.roomCode})`);
          this.startPingLoop();
          this.send({ type: 'HELLO', role: 'host', ruleset: this.hostRuleset });
        });
        connection.on('data', (data) => {
          this.handleIncoming(data as NetEnvelope, 'webrtc');
        });
        connection.on('close', () => {
          this.stopPingLoop();
          if (this.state === 'connected_webrtc') {
            this.setState('disconnected', 'Opponent disconnected');
          }
        });
      });

      peer.on('error', (err) => {
        // Keep BroadcastChannel active so same-browser 2-tab play works seamlessly
        if (err.type === 'unavailable-id' && this.state === 'hosting') {
          this.setState('hosting', `Room ${this.roomCode} active locally (code busy on WebRTC)`);
        }
      });
    } catch {
      // BroadcastChannel fallback remains active
    }
  }

  private setupPeerGuest(): void {
    const hostId = `hands-sa-room-${this.roomCode}`;
    try {
      const peer = new Peer(this.createPeerConfig());
      this.peer = peer;

      peer.on('open', () => {
        try {
          const connection = peer.connect(hostId, { reliable: true });
          this.conn = connection;
          connection.on('open', () => {
            this.setState('connected_webrtc', `WebRTC live (${this.roomCode})`);
            this.startPingLoop();
            this.send({ type: 'HELLO', role: 'guest' });
          });
          connection.on('data', (data) => {
            this.handleIncoming(data as NetEnvelope, 'webrtc');
          });
          connection.on('close', () => {
            this.stopPingLoop();
            if (this.state === 'connected_webrtc') {
              this.setState('disconnected', 'Host disconnected');
            }
          });
        } catch {
          // Stay on BroadcastChannel
        }
      });

      peer.on('error', () => {
        // BroadcastChannel fallback remains active
      });
    } catch {
      // BroadcastChannel fallback remains active
    }
  }

  private startPingLoop(): void {
    this.stopPingLoop();
    this.send({ type: 'PING', t0: performance.now() });
    this.pingTimer = window.setInterval(() => {
      if (this.isConnected()) {
        this.send({ type: 'PING', t0: performance.now() });
      }
    }, 1500);
  }

  private stopPingLoop(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private handleIncoming(env: NetEnvelope, via: 'local' | 'webrtc'): void {
    if (!env || env.senderId === this.peerIdLocal) return;

    const lastSeq = this.seenSeqBySender.get(env.senderId) ?? -1;
    if (env.seq <= lastSeq) return;
    this.seenSeqBySender.set(env.senderId, env.seq);

    if (via === 'webrtc' && this.state !== 'connected_webrtc') {
      this.setState('connected_webrtc', `WebRTC live (${this.roomCode})`);
      this.startPingLoop();
    } else if (via === 'local' && !this.isConnected()) {
      this.setState('connected_local', `Local Tab Link (${this.roomCode})`);
      this.startPingLoop();
    }

    if (env.type === 'PING') {
      this.send({ type: 'PONG', t0: env.t0 });
      return;
    }

    if (env.type === 'PONG') {
      const sample = Math.max(0, Math.round(performance.now() - env.t0));
      this.rttMs = this.rttMs === 0 ? sample : Math.round(this.rttMs * 0.65 + sample * 0.35);
      this.rttCb?.(this.rttMs);
      return;
    }

    if (env.type === 'HELLO' && this.role === 'host' && env.role === 'guest') {
      this.send({ type: 'HELLO', role: 'host', ruleset: this.hostRuleset });
    }

    this.packetCb?.(env);
  }
}
