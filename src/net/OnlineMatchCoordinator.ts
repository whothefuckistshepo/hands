import {
  COILED_SLAP_IMPACT_MS,
  ENRAGED_COILED_IMPACT_MS,
  ENRAGED_SLAP_IMPACT_MS,
  FRAME_DATA,
  NORMAL_SLAP_IMPACT_MS,
} from '../engine/constants';
import type { GameSimulation } from '../engine/GameSimulation';
import type {
  ActionType,
  OnlineOutcomePayload,
  RulesetConfig,
  Side,
} from '../engine/types';
import type { PvpPacket, PvpTransportLike } from './PvpTransport';

interface PendingExchange {
  turnSeq: number;
  attacker: Side;
  defender: Side;
  action: 'slap' | 'fake';
  enraged: boolean;
  coiled: boolean;
  startupMs: number;
  startedAt: number;
  resolved: boolean;
}

export interface OnlineCallbacks {
  onMatchReady?: () => void;
  onRematchRequest?: (from: Side) => void;
  onRulesetUpdated?: (ruleset: RulesetConfig) => void;
  onMatchStarted?: (startingTurn: Side, ruleset: RulesetConfig) => void;
}

/**
 * Defender-Fair Reflex Coordinator for Online PvP.
 * - Syncs live COIL_START so defenders see the trembling pullback over WebRTC in real time.
 * - Host ('left') authoritatively evaluates every exchange using the defender's `relMs`
 *   (elapsed ms since the attack appeared on the defender's screen).
 * - Broadcasts canonical OUTCOME snapshots so both clients never drift.
 */
export class OnlineMatchCoordinator {
  private sim: GameSimulation;
  private transport: PvpTransportLike;
  private callbacks: OnlineCallbacks;
  private nowFn: () => number;
  private rng: () => number;

  private active = false;
  private pendingExchange: PendingExchange | null = null;
  private attackArrivedAt = -1;
  private incomingAction: 'slap' | 'fake' | null = null;
  private incomingTurnSeq = -1;
  private coilStartedAt = -1;
  private coilSide: Side | null = null;

  private localRematchReady = false;
  private remoteRematchReady = false;
  private matchHasStarted = false;
  private lastResolvedTurnSeq = -1;

  constructor(
    sim: GameSimulation,
    transport: PvpTransportLike,
    callbacks: OnlineCallbacks = {},
    nowFn: () => number = () => performance.now(),
    rng: () => number = Math.random,
  ) {
    this.sim = sim;
    this.transport = transport;
    this.callbacks = callbacks;
    this.nowFn = nowFn;
    this.rng = rng;

    this.transport.onPacket((packet) => this.handlePacket(packet));
  }

  public getLocalSide(): Side {
    return this.transport.getRole() === 'host' ? 'left' : 'right';
  }

  public isHost(): boolean {
    return this.transport.getRole() === 'host';
  }

  public isActive(): boolean {
    return this.active;
  }

  public startSession(): void {
    this.active = true;
    this.resetTransientState();
    this.localRematchReady = false;
    this.remoteRematchReady = false;
    this.matchHasStarted = false;
    this.lastResolvedTurnSeq = -1;
    this.sim.setExternalAuthority(true);
  }

  public stopSession(): void {
    this.active = false;
    this.resetTransientState();
    this.localRematchReady = false;
    this.remoteRematchReady = false;
    this.matchHasStarted = false;
    this.lastResolvedTurnSeq = -1;
    this.sim.setExternalAuthority(false);
  }

  public startMatchAsHost(ruleset: RulesetConfig, startingTurn?: Side): void {
    if (!this.isHost()) return;
    const starter = startingTurn ?? (this.rng() < 0.5 ? 'left' : 'right');
    this.localRematchReady = false;
    this.remoteRematchReady = false;
    this.matchHasStarted = true;
    this.lastResolvedTurnSeq = -1;
    this.resetTransientState();
    this.sim.setExternalAuthority(true);
    this.sim.resetMatch(ruleset, starter, true);
    this.transport.send({ type: 'MATCH_START', startingTurn: starter, ruleset });
    this.callbacks.onMatchStarted?.(starter, ruleset);
  }

  public pushRuleset(ruleset: RulesetConfig): void {
    if (!this.isHost()) return;
    this.sim.setRuleset(ruleset);
    this.transport.send({ type: 'RULESET_UPDATE', ruleset });
  }

  public requestRematch(): void {
    if (!this.active) return;
    const localSide = this.getLocalSide();
    this.localRematchReady = true;
    this.transport.send({ type: 'REMATCH_REQ', from: localSide });

    if (this.isHost() && this.remoteRematchReady) {
      this.startMatchAsHost(this.sim.getRuleset());
    }
  }

  public startLocalCoil(): boolean {
    if (!this.active || !this.sim.isActive() || this.sim.isGameOver()) return false;
    const side = this.getLocalSide();
    if (!this.sim.canCoil(side)) return false;

    this.sim.startCoil(side);
    const turnSeq = this.sim.getTurnSeq();
    if (this.isHost()) {
      this.coilStartedAt = this.nowFn();
      this.coilSide = side;
    }
    this.transport.send({ type: 'COIL_START', turnSeq, side });
    return true;
  }

  public releaseLocalCoil(): boolean {
    if (!this.active || !this.sim.isActive() || this.sim.isGameOver()) return false;
    const side = this.getLocalSide();
    const h = this.sim.getHand(side);
    if (side !== this.sim.getTurn() || h.phase !== 'coil') return false;

    const enraged = h.enragedMs > 0;
    const turnSeq = this.sim.getTurnSeq();
    const leadInMs = Math.min(this.transport.getRttMs() / 2, FRAME_DATA.ONLINE_LEADIN_CAP_MS);

    this.coilStartedAt = -1;
    this.coilSide = null;
    this.sim.triggerRemoteAction(side, 'slap', { enraged, coiled: true, leadInMs });

    if (this.isHost()) {
      this.openHostExchange(turnSeq, side, 'slap', enraged, true);
    }

    this.transport.send({
      type: 'ACTION',
      turnSeq,
      side,
      action: 'slap',
      enraged,
      coiled: true,
      fakeCount: 0,
    });
    return true;
  }

  public cancelLocalCoilToFake(): boolean {
    if (!this.active || !this.sim.isActive() || this.sim.isGameOver()) return false;
    const side = this.getLocalSide();
    const h = this.sim.getHand(side);
    if (side !== this.sim.getTurn() || h.phase !== 'coil') return false;
    if (h.consecutiveFakes >= FRAME_DATA.MAX_CONSECUTIVE_FAKES) {
      this.sim.cancelCoilToFake(side); // emits FAKE_FATIGUE
      return false;
    }

    const turnSeq = this.sim.getTurnSeq();
    this.coilStartedAt = -1;
    this.coilSide = null;
    this.sim.cancelCoilToFake(side);
    const fakeCount = this.sim.getHand(side).consecutiveFakes;

    if (this.isHost()) {
      this.openHostExchange(turnSeq, side, 'fake', false, false);
    }

    this.transport.send({
      type: 'ACTION',
      turnSeq,
      side,
      action: 'fake',
      enraged: false,
      coiled: false,
      fakeCount,
    });
    return true;
  }

  public submitLocalAction(action: ActionType): boolean {
    if (!this.active || !this.sim.isActive() || this.sim.isGameOver()) return false;
    const side = this.getLocalSide();
    const isAttacker = this.sim.getTurn() === side;
    const h = this.sim.getHand(side);

    if (isAttacker && h.phase === 'coil') {
      if (action === 'slap') return this.releaseLocalCoil();
      if (action === 'fake') return this.cancelLocalCoilToFake();
      return false;
    }

    if (!this.sim.canAct(side, action)) {
      if (action === 'fake' && isAttacker) {
        this.sim.submitAction(side, 'fake');
      }
      return false;
    }

    if (isAttacker && (action === 'slap' || action === 'fake')) {
      const enraged = action === 'slap' && h.enragedMs > 0;
      const turnSeq = this.sim.getTurnSeq();
      const leadInMs = Math.min(this.transport.getRttMs() / 2, FRAME_DATA.ONLINE_LEADIN_CAP_MS);

      this.coilStartedAt = -1;
      this.coilSide = null;
      this.sim.triggerRemoteAction(side, action, { enraged, coiled: false, leadInMs });
      const fakeCount = this.sim.getHand(side).consecutiveFakes;

      if (this.isHost()) {
        this.openHostExchange(turnSeq, side, action, enraged, false);
      }

      this.transport.send({
        type: 'ACTION',
        turnSeq,
        side,
        action,
        enraged,
        coiled: false,
        fakeCount,
      });
      return true;
    }

    if (!isAttacker && action === 'dodge') {
      const now = this.nowFn();
      const hasAttack =
        this.incomingAction !== null &&
        this.attackArrivedAt >= 0 &&
        this.incomingTurnSeq === this.sim.getTurnSeq();
      const relMs = hasAttack ? Math.max(0, Math.round(now - this.attackArrivedAt)) : -1;

      this.sim.triggerRemoteAction(side, 'dodge');

      if (this.isHost()) {
        this.resolveHostDodge(this.sim.getTurnSeq(), relMs);
      } else {
        this.transport.send({
          type: 'DODGE',
          turnSeq: this.sim.getTurnSeq(),
          relMs,
        });
      }
      return true;
    }

    return false;
  }

  /**
   * Called each frame to check host-authoritative timeouts (Slap impact, Over-Coil & Tension Clock).
   */
  public tick(): void {
    if (!this.active || !this.isHost() || !this.sim.isActive() || this.sim.isGameOver()) {
      return;
    }

    const now = this.nowFn();
    const rtt = this.transport.getRttMs();

    // 1. Over-coil check (attacker held coil past COIL_MAX_MS)
    if (this.coilStartedAt >= 0 && this.coilSide !== null) {
      if (now - this.coilStartedAt >= FRAME_DATA.COIL_MAX_MS + 60) {
        const snap = this.sim.getSnapshot();
        const attacker = this.coilSide;
        const defender: Side = attacker === 'left' ? 'right' : 'left';
        this.coilStartedAt = -1;
        this.coilSide = null;
        this.broadcastOutcome({
          turnSeq: snap.turnSeq,
          outcome: 'HESITATED',
          attacker,
          defender,
          scores: { ...snap.scores },
          streak: 0,
          lastWinner: snap.lastWinner,
          nextTurn: defender,
          stingLevels: { left: snap.left.stingLevel, right: snap.right.stingLevel },
          enragedMs: { left: snap.left.enragedMs, right: snap.right.enragedMs },
          cooldownMs: { left: snap.left.cooldownMs, right: snap.right.cooldownMs },
          flinchMs: { left: snap.left.flinchMs, right: snap.right.flinchMs },
          winner: null,
          hesitateReason: 'overcoil',
        });
        return;
      }
    }

    // 2. Pending attack resolution timeout
    if (this.pendingExchange && !this.pendingExchange.resolved) {
      const ex = this.pendingExchange;
      const elapsed = now - ex.startedAt;

      if (ex.action === 'fake') {
        if (elapsed >= FRAME_DATA.FAKE_WINDUP_MS + FRAME_DATA.FAKE_TWITCH_MS + FRAME_DATA.FAKE_RETURN_MS) {
          this.pendingExchange = null;
          this.incomingAction = null;
          this.attackArrivedAt = -1;
        }
      } else {
        const timeoutMs = ex.startupMs + rtt + FRAME_DATA.ONLINE_TIMEOUT_BUFFER_MS;
        if (elapsed >= timeoutMs) {
          this.finalizeHostOutcome(ex, ex.enraged ? 'COUNTER_SMACK' : 'HIT');
        }
      }
      return;
    }

    // 3. Tension Clock hesitation (Host owns turn clock)
    const snap = this.sim.getSnapshot();
    if (
      snap.tensionMs >= FRAME_DATA.TENSION_TOTAL_MS &&
      snap.left.phase === 'idle' &&
      snap.right.phase === 'idle'
    ) {
      const attacker = snap.turn;
      const defender: Side = attacker === 'left' ? 'right' : 'left';
      this.broadcastOutcome({
        turnSeq: snap.turnSeq,
        outcome: 'HESITATED',
        attacker,
        defender,
        scores: { ...snap.scores },
        streak: 0,
        lastWinner: snap.lastWinner,
        nextTurn: defender,
        stingLevels: { left: snap.left.stingLevel, right: snap.right.stingLevel },
        enragedMs: { left: snap.left.enragedMs, right: snap.right.enragedMs },
        cooldownMs: { left: snap.left.cooldownMs, right: snap.right.cooldownMs },
        flinchMs: { left: snap.left.flinchMs, right: snap.right.flinchMs },
        winner: null,
        hesitateReason: 'idle',
      });
    }
  }

  private resetTransientState(): void {
    this.pendingExchange = null;
    this.attackArrivedAt = -1;
    this.incomingAction = null;
    this.incomingTurnSeq = -1;
    this.coilStartedAt = -1;
    this.coilSide = null;
  }

  private computeStartupMs(enraged: boolean, coiled: boolean): number {
    if (coiled) {
      return enraged ? ENRAGED_COILED_IMPACT_MS : COILED_SLAP_IMPACT_MS;
    }
    return enraged ? ENRAGED_SLAP_IMPACT_MS : NORMAL_SLAP_IMPACT_MS;
  }

  private openHostExchange(
    turnSeq: number,
    attacker: Side,
    action: 'slap' | 'fake',
    enraged: boolean,
    coiled: boolean,
  ): void {
    const defender: Side = attacker === 'left' ? 'right' : 'left';
    const startupMs = this.computeStartupMs(enraged, coiled);
    this.coilStartedAt = -1;
    this.coilSide = null;
    this.pendingExchange = {
      turnSeq,
      attacker,
      defender,
      action,
      enraged,
      coiled,
      startupMs,
      startedAt: this.nowFn(),
      resolved: false,
    };
    this.incomingAction = action;
    this.incomingTurnSeq = turnSeq;
    this.attackArrivedAt = this.nowFn();
  }

  private resolveHostDodge(turnSeq: number, relMs: number): void {
    const snap = this.sim.getSnapshot();
    if (this.lastResolvedTurnSeq === turnSeq) {
      return;
    }
    const attacker = snap.turn;
    const defender: Side = attacker === 'left' ? 'right' : 'left';

    // Dodging while attacker is idle, coiling, or faking -> BAITED!
    if (
      !this.pendingExchange ||
      this.pendingExchange.resolved ||
      this.pendingExchange.turnSeq !== turnSeq ||
      this.pendingExchange.action === 'fake' ||
      relMs < 0
    ) {
      const baitWord = this.rng() < 0.5 ? 'BAITED!' : 'PSYCH!';
      this.broadcastOutcome({
        turnSeq,
        outcome: 'BAITED',
        attacker,
        defender,
        scores: { ...snap.scores },
        streak: snap.streak,
        lastWinner: snap.lastWinner,
        nextTurn: attacker,
        stingLevels: { left: snap.left.stingLevel, right: snap.right.stingLevel },
        enragedMs: { left: snap.left.enragedMs, right: snap.right.enragedMs },
        cooldownMs: { left: snap.left.cooldownMs, right: snap.right.cooldownMs },
        flinchMs: {
          left: defender === 'left' ? FRAME_DATA.BAITED_FLINCH_MS : snap.left.flinchMs,
          right: defender === 'right' ? FRAME_DATA.BAITED_FLINCH_MS : snap.right.flinchMs,
        },
        winner: null,
        baitWord,
      });
      return;
    }

    const ex = this.pendingExchange;
    const clampedRel = Math.max(0, Math.min(ex.startupMs + 80, relMs));
    const remainingToImpact = ex.startupMs - clampedRel;

    if (
      remainingToImpact <= FRAME_DATA.PERFECT_DODGE_WINDOW_MS &&
      remainingToImpact >= -FRAME_DATA.ONLINE_IMPACT_GRACE_MS
    ) {
      this.finalizeHostOutcome(ex, 'PERFECT_DODGE', clampedRel);
    } else if (remainingToImpact > FRAME_DATA.PERFECT_DODGE_WINDOW_MS) {
      this.finalizeHostOutcome(ex, 'MISS', clampedRel);
    } else {
      this.finalizeHostOutcome(ex, ex.enraged ? 'COUNTER_SMACK' : 'HIT', clampedRel);
    }
  }

  private finalizeHostOutcome(
    ex: PendingExchange,
    outcome: 'HIT' | 'COUNTER_SMACK' | 'MISS' | 'PERFECT_DODGE',
    reactionMs?: number,
  ): void {
    if (ex.resolved) return;
    ex.resolved = true;
    this.lastResolvedTurnSeq = ex.turnSeq;
    this.pendingExchange = null;
    this.incomingAction = null;
    this.attackArrivedAt = -1;

    const snap = this.sim.getSnapshot();
    const scores = { ...snap.scores };
    const stingLevels = { left: snap.left.stingLevel, right: snap.right.stingLevel };
    const enragedMs = { left: snap.left.enragedMs, right: snap.right.enragedMs };
    const cooldownMs = { left: snap.left.cooldownMs, right: snap.right.cooldownMs };
    const flinchMs = { left: snap.left.flinchMs, right: snap.right.flinchMs };

    let streak = snap.streak;
    let lastWinner = snap.lastWinner;
    let nextTurn: Side = ex.attacker;
    let winner: Side | null = null;
    let points = 1;
    let butterfingers = false;
    let wastedEnrage = false;

    if (outcome === 'HIT' || outcome === 'COUNTER_SMACK') {
      const isCounter = outcome === 'COUNTER_SMACK';
      points = isCounter && snap.ruleset.counterDoublePoints ? 2 : 1;
      scores[ex.attacker] = Math.min(snap.ruleset.targetScore, scores[ex.attacker] + points);
      stingLevels[ex.defender] = Math.min(5, stingLevels[ex.defender] + (isCounter ? 2 : 1));
      enragedMs[ex.attacker] = 0;
      enragedMs[ex.defender] = 0;
      flinchMs[ex.defender] = 0;
      if (isCounter) {
        cooldownMs[ex.defender] = 0;
      }

      if (lastWinner === ex.attacker) {
        streak += 1;
      } else {
        streak = 1;
        lastWinner = ex.attacker;
      }

      nextTurn = ex.attacker;
      if (scores[ex.attacker] >= snap.ruleset.targetScore) {
        winner = ex.attacker;
      }
    } else if (outcome === 'PERFECT_DODGE') {
      enragedMs[ex.defender] = FRAME_DATA.ENRAGED_DURATION_MS;
      enragedMs[ex.attacker] = 0;
      cooldownMs[ex.defender] = 0;
      streak = 0;
      nextTurn = ex.defender;
    } else if (outcome === 'MISS') {
      wastedEnrage = ex.enraged;
      enragedMs[ex.attacker] = 0;
      cooldownMs[ex.defender] = FRAME_DATA.DODGE_COOLDOWN_MS;
      streak = 0;
      if (snap.ruleset.butterfingers) {
        scores[ex.attacker] = Math.max(0, scores[ex.attacker] - 1);
        butterfingers = true;
      }
      nextTurn = ex.defender;
    }

    this.broadcastOutcome({
      turnSeq: ex.turnSeq,
      outcome,
      attacker: ex.attacker,
      defender: ex.defender,
      scores,
      streak,
      lastWinner,
      nextTurn,
      stingLevels,
      enragedMs,
      cooldownMs,
      flinchMs,
      winner,
      points,
      reactionMs,
      butterfingers,
      wastedEnrage,
    });
  }

  private broadcastOutcome(payload: OnlineOutcomePayload): void {
    this.sim.applyOnlineOutcome(payload);
    this.transport.send({ type: 'OUTCOME', payload });
  }

  private handlePacket(packet: PvpPacket): void {
    if (!this.active) return;

    switch (packet.type) {
      case 'HELLO': {
        this.callbacks.onMatchReady?.();
        if (this.isHost() && packet.role === 'guest' && !this.matchHasStarted) {
          this.startMatchAsHost(this.sim.getRuleset());
        }
        break;
      }

      case 'RULESET_UPDATE': {
        if (!this.isHost()) {
          this.sim.setRuleset(packet.ruleset);
          this.callbacks.onRulesetUpdated?.(packet.ruleset);
        }
        break;
      }

      case 'MATCH_START': {
        if (!this.isHost()) {
          this.localRematchReady = false;
          this.remoteRematchReady = false;
          this.matchHasStarted = true;
          this.lastResolvedTurnSeq = -1;
          this.resetTransientState();
          this.sim.setExternalAuthority(true);
          this.sim.resetMatch(packet.ruleset, packet.startingTurn, true);
          this.callbacks.onMatchStarted?.(packet.startingTurn, packet.ruleset);
        }
        break;
      }

      case 'COIL_START': {
        if (packet.side === this.getLocalSide()) return;
        this.sim.triggerRemoteCoil(packet.side);
        if (this.isHost()) {
          this.coilStartedAt = this.nowFn();
          this.coilSide = packet.side;
        }
        break;
      }

      case 'ACTION': {
        if (packet.side === this.getLocalSide()) return;
        this.coilStartedAt = -1;
        this.coilSide = null;
        this.incomingAction = packet.action;
        this.incomingTurnSeq = packet.turnSeq;
        this.attackArrivedAt = this.nowFn();
        this.sim.triggerRemoteAction(packet.side, packet.action, {
          enraged: packet.enraged,
          coiled: packet.coiled,
        });

        if (this.isHost()) {
          this.openHostExchange(
            packet.turnSeq,
            packet.side,
            packet.action,
            packet.enraged,
            packet.coiled,
          );
        }
        break;
      }

      case 'DODGE': {
        const oppSide: Side = this.getLocalSide() === 'left' ? 'right' : 'left';
        this.sim.triggerRemoteAction(oppSide, 'dodge');
        if (this.isHost()) {
          this.resolveHostDodge(packet.turnSeq, packet.relMs);
        }
        break;
      }

      case 'OUTCOME': {
        if (!this.isHost()) {
          this.incomingAction = null;
          this.attackArrivedAt = -1;
          this.coilStartedAt = -1;
          this.coilSide = null;
          this.sim.applyOnlineOutcome(packet.payload);
        }
        break;
      }

      case 'REMATCH_REQ': {
        this.remoteRematchReady = true;
        this.callbacks.onRematchRequest?.(packet.from);
        if (this.isHost() && this.localRematchReady) {
          this.startMatchAsHost(this.sim.getRuleset());
        }
        break;
      }
    }
  }
}
