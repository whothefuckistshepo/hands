import { describe, expect, it } from 'vitest';
import { GameSimulation } from '../../engine/GameSimulation';
import { DEFAULT_RULESET } from '../../engine/types';
import { OnlineMatchCoordinator } from '../OnlineMatchCoordinator';
import type { ConnectionState, PvpPacket, PvpTransportLike } from '../PvpTransport';

class MockTransport implements PvpTransportLike {
  public role: 'host' | 'guest';
  public rttMs: number;
  public peer?: MockTransport;
  public latencyQueue: Array<{ deliverAt: number; packet: PvpPacket }> = [];
  private nowFn: () => number;
  private packetCb: ((p: PvpPacket) => void) | null = null;

  constructor(role: 'host' | 'guest', rttMs: number, nowFn: () => number) {
    this.role = role;
    this.rttMs = rttMs;
    this.nowFn = nowFn;
  }

  public send(packet: PvpPacket): void {
    if (!this.peer) return;
    this.peer.latencyQueue.push({
      deliverAt: this.nowFn() + this.rttMs / 2,
      packet,
    });
  }

  public flush(): void {
    const now = this.nowFn();
    const ready = this.latencyQueue.filter((m) => m.deliverAt <= now);
    this.latencyQueue = this.latencyQueue.filter((m) => m.deliverAt > now);
    for (const m of ready) {
      this.packetCb?.(m.packet);
    }
  }

  public getRole(): 'host' | 'guest' {
    return this.role;
  }
  public getRttMs(): number {
    return this.rttMs;
  }
  public isConnected(): boolean {
    return true;
  }
  public onPacket(cb: (packet: PvpPacket) => void): void {
    this.packetCb = cb;
  }
  public onStateChange(_cb: (state: ConnectionState, info?: string) => void): void {}
  public onRttChange(_cb: (rttMs: number) => void): void {}
}

describe('OnlineMatchCoordinator — Defender-Fair 120ms RTT & Live Coil convergence', () => {
  it('converges Hit, live Coil -> Snap Slap, Perfect Dodge, and Bait identically under 120ms ping', () => {
    let now = 0;
    const nowFn = () => now;

    const tHost = new MockTransport('host', 120, nowFn);
    const tGuest = new MockTransport('guest', 120, nowFn);
    tHost.peer = tGuest;
    tGuest.peer = tHost;

    const simHost = new GameSimulation(() => 0.1);
    const simGuest = new GameSimulation(() => 0.1);

    const host = new OnlineMatchCoordinator(simHost, tHost, {}, nowFn, () => 0.1);
    const guest = new OnlineMatchCoordinator(simGuest, tGuest, {}, nowFn, () => 0.1);

    host.startSession();
    guest.startSession();
    host.startMatchAsHost(DEFAULT_RULESET, 'left');

    const advance = (ms: number) => {
      for (let i = 0; i < ms; i += 10) {
        now += 10;
        tHost.flush();
        tGuest.flush();
        simHost.step(10);
        simGuest.step(10);
        host.tick();
        guest.tick();
      }
    };

    advance(100);
    expect(simHost.getTurn()).toBe('left');
    expect(simGuest.getTurn()).toBe('left');

    // 1. Host starts live Coil -> Guest visually sees Host coiling!
    expect(host.startLocalCoil()).toBe(true);
    advance(100);
    expect(simHost.getHand('left').phase).toBe('coil');
    expect(simGuest.getHand('left').phase).toBe('coil');

    // Host releases Coil -> fast 215ms Snap Slap hits unreacting Guest identically on both peers
    expect(host.releaseLocalCoil()).toBe(true);
    advance(620);
    expect(simHost.getSnapshot().scores).toEqual({ left: 1, right: 0 });
    expect(simGuest.getSnapshot().scores).toEqual({ left: 1, right: 0 });

    advance(350);

    // 2. Host Quick Slaps (315ms); Guest dodges 240ms AFTER seeing attack locally -> PERFECT DODGE even at 120ms RTT!
    expect(host.submitLocalAction('slap')).toBe(true);
    advance(60); // one-way arrival at Guest
    advance(240); // remaining = 75ms inside 105ms Perfect Dodge window!
    expect(guest.submitLocalAction('dodge')).toBe(true);
    advance(200);

    expect(simHost.getTurn()).toBe('right');
    expect(simGuest.getTurn()).toBe('right');
    expect(simHost.getHand('right').enragedMs).toBeGreaterThan(2500);
    expect(simGuest.getHand('right').enragedMs).toBeGreaterThan(2500);

    // 3. Guest fakes; Host bites -> BAITED flinch synced identically
    advance(400);
    expect(guest.submitLocalAction('fake')).toBe(true);
    advance(90);
    expect(host.submitLocalAction('dodge')).toBe(true);
    advance(200);

    expect(simHost.getHand('left').flinchMs).toBeGreaterThan(0);
    expect(simGuest.getHand('left').flinchMs).toBeGreaterThan(0);
  });
});
