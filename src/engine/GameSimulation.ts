import {
  COILED_SLAP_IMPACT_MS,
  COLORS,
  ENRAGED_COILED_IMPACT_MS,
  ENRAGED_SLAP_IMPACT_MS,
  FIXED_STEP_MS,
  FRAME_DATA,
  MOTION_NORMS,
  NORMAL_SLAP_IMPACT_MS,
} from './constants';
import type {
  ActionType,
  GameEvent,
  HandState,
  MatchStats,
  OnlineOutcomePayload,
  RulesetConfig,
  Side,
  SideStats,
  SimulationSnapshot,
} from './types';
import { DEFAULT_RULESET } from './types';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function smoothStep(t: number): number {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

function easeOutSin(t: number): number {
  return Math.sin(clamp(t, 0, 1) * Math.PI * 0.5);
}

function easeOutBack(t: number): number {
  const c = clamp(t, 0, 1);
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(c - 1, 3) + c1 * Math.pow(c - 1, 2);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function createSideStats(): SideStats {
  return {
    hits: 0,
    counterSmacks: 0,
    perfectDodges: 0,
    baits: 0,
    misses: 0,
    maxStreak: 0,
    reactionSamplesMs: [],
  };
}

function createHand(side: Side, isAttacker: boolean): HandState {
  return {
    side,
    phase: 'idle',
    phaseMs: 0,
    phaseDurationMs: 0,
    xOffset: 0,
    rotationDeg: 0,
    scaleX: 1,
    scaleY: 1,
    stanceMix: isAttacker ? 1 : 0,
    isLethal: false,
    isEvading: false,
    isCounterAttack: false,
    isCoiledSnap: false,
    windupIsFake: false,
    coilMs: 0,
    gleamMs: 0,
    readyGlintMs: 0,
    cooldownMs: 0,
    flinchMs: 0,
    stunMs: 0,
    enragedMs: 0,
    stingLevel: 0,
    consecutiveFakes: 0,
    wristShakeMs: 0,
    dodgeResolvedCurrentSlap: false,
    attackResolved: false,
  };
}

function cloneHand(h: HandState): HandState {
  return { ...h };
}

function otherSide(side: Side): Side {
  return side === 'left' ? 'right' : 'left';
}

export class GameSimulation {
  private ruleset: RulesetConfig = { ...DEFAULT_RULESET };
  private left: HandState = createHand('left', true);
  private right: HandState = createHand('right', false);
  private stats: MatchStats = { left: createSideStats(), right: createSideStats() };

  private scores = { left: 0, right: 0 };
  private turn: Side = 'left';
  private turnSeq = 1;
  private streak = 0;
  private lastWinner: Side | null = null;
  private gameOver = false;
  private winner: Side | null = null;
  private active = false;
  private timeMs = 0;
  private tensionMs = 0;

  /** Elapsed ms since attacker started current slap (for reaction / Perfect Dodge checks). */
  private slapElapsedMs = 0;
  private slapImpactMs = NORMAL_SLAP_IMPACT_MS;
  private slapActive = false;

  /** Optional zero-lag desktop hold check: if attack key is still held at 115ms windup end, enters coil! */
  private attackHoldHeld: Record<Side, boolean> = { left: false, right: false };

  /** When true, local collision/timeout resolution is deferred to the OnlineMatchCoordinator. */
  private externalAuthority = false;

  private accumulatorMs = 0;
  private events: GameEvent[] = [];
  private rng: () => number;

  constructor(rng: () => number = Math.random) {
    this.rng = rng;
  }

  public setExternalAuthority(enabled: boolean): void {
    this.externalAuthority = enabled;
  }

  public setAttackHold(side: Side, held: boolean): void {
    this.attackHoldHeld[side] = held;
  }

  public resetMatch(
    ruleset: Partial<RulesetConfig> = {},
    startingTurn?: Side,
    active = true,
  ): void {
    this.ruleset = { ...DEFAULT_RULESET, ...ruleset };
    this.turn = startingTurn ?? (this.rng() < 0.5 ? 'left' : 'right');
    this.left = createHand('left', this.turn === 'left');
    this.right = createHand('right', this.turn === 'right');
    this.stats = { left: createSideStats(), right: createSideStats() };
    this.scores = { left: 0, right: 0 };
    this.turnSeq = 1;
    this.streak = 0;
    this.lastWinner = null;
    this.gameOver = false;
    this.winner = null;
    this.active = active;
    this.tensionMs = 0;
    this.slapElapsedMs = 0;
    this.slapImpactMs = NORMAL_SLAP_IMPACT_MS;
    this.slapActive = false;
    this.attackHoldHeld = { left: false, right: false };
    this.accumulatorMs = 0;
    this.events = [];

    if (active) {
      this.events.push({
        type: 'MATCH_START',
        attacker: this.turn,
        ruleset: { ...this.ruleset },
      });
    }
  }

  public setActive(active: boolean): void {
    this.active = active;
  }

  public setRuleset(ruleset: Partial<RulesetConfig>): void {
    this.ruleset = { ...this.ruleset, ...ruleset };
  }

  public getRuleset(): RulesetConfig {
    return { ...this.ruleset };
  }

  public getTurn(): Side {
    return this.turn;
  }

  public getTurnSeq(): number {
    return this.turnSeq;
  }

  public getHand(side: Side): HandState {
    return side === 'left' ? this.left : this.right;
  }

  public isGameOver(): boolean {
    return this.gameOver;
  }

  public isActive(): boolean {
    return this.active;
  }

  public getSlapInfo(): {
    inFlight: boolean;
    elapsedMs: number;
    impactMs: number;
    enraged: boolean;
    coiled: boolean;
  } {
    const atk = this.getHand(this.turn);
    return {
      inFlight: this.slapActive,
      elapsedMs: this.slapElapsedMs,
      impactMs: this.slapImpactMs,
      enraged: atk.isCounterAttack,
      coiled: atk.isCoiledSnap,
    };
  }

  public drainEvents(): GameEvent[] {
    if (this.events.length === 0) return [];
    const out = this.events;
    this.events = [];
    return out;
  }

  public getSnapshot(): SimulationSnapshot {
    const target = this.ruleset.targetScore;
    const isSuddenDeath =
      !this.gameOver &&
      (target === 1 || (this.scores.left === target - 1 && this.scores.right === target - 1));
    const isMatchPoint =
      !this.gameOver &&
      !isSuddenDeath &&
      (this.scores.left === target - 1 || this.scores.right === target - 1);

    return {
      timeMs: this.timeMs,
      turn: this.turn,
      turnSeq: this.turnSeq,
      scores: { ...this.scores },
      streak: this.streak,
      lastWinner: this.lastWinner,
      gameOver: this.gameOver,
      winner: this.winner,
      tensionMs: this.tensionMs,
      ruleset: { ...this.ruleset },
      left: cloneHand(this.left),
      right: cloneHand(this.right),
      stats: {
        left: { ...this.stats.left, reactionSamplesMs: [...this.stats.left.reactionSamplesMs] },
        right: { ...this.stats.right, reactionSamplesMs: [...this.stats.right.reactionSamplesMs] },
      },
      slapInFlight: this.slapActive,
      slapElapsedMs: this.slapElapsedMs,
      slapImpactMs: this.slapImpactMs,
      active: this.active,
      isMatchPoint,
      isSuddenDeath,
    };
  }

  public canAct(side: Side, action: ActionType): boolean {
    if (!this.active || this.gameOver) return false;
    const h = this.getHand(side);
    if (h.stunMs > 0 || h.flinchMs > 0) return false;

    if (side === this.turn) {
      if (action === 'dodge') return false;
      if (action === 'fake') {
        const canCancelCoil = h.phase === 'coil' || (h.phase === 'windup' && !h.windupIsFake);
        return (
          (h.phase === 'idle' || canCancelCoil) &&
          h.consecutiveFakes < FRAME_DATA.MAX_CONSECUTIVE_FAKES
        );
      }
      return action === 'slap' && h.phase === 'idle';
    }
    if (action !== 'dodge') return false;
    return h.phase === 'idle' && h.cooldownMs <= 0;
  }

  public canCoil(side: Side): boolean {
    if (!this.active || this.gameOver || side !== this.turn) return false;
    const h = this.getHand(side);
    return h.phase === 'idle' && h.stunMs <= 0 && h.flinchMs <= 0;
  }

  /**
   * Starts coiling the attacker's hand back (mobile pull-back or AI coil).
   */
  public startCoil(side: Side): boolean {
    if (!this.canCoil(side)) return false;
    const h = this.getHand(side);
    this.enterCoilPhase(h);
    return true;
  }

  /**
   * Releases a coiled hand directly into a fast Snap Slap (215ms / 175ms Enraged).
   */
  public releaseCoil(side: Side): boolean {
    if (!this.active || this.gameOver || side !== this.turn) return false;
    const h = this.getHand(side);
    if (h.phase !== 'coil') return false;
    this.launchCoiledSnapSlap(h, h.enragedMs > 0);
    return true;
  }

  /**
   * Cancels an active coil (or early windup) straight into a deceptive Fake twitch!
   */
  public cancelCoilToFake(side: Side): boolean {
    if (!this.active || this.gameOver || side !== this.turn) return false;
    const h = this.getHand(side);
    if (h.phase !== 'coil' && !(h.phase === 'windup' && !h.windupIsFake)) return false;
    if (h.consecutiveFakes >= FRAME_DATA.MAX_CONSECUTIVE_FAKES) {
      this.events.push({ type: 'FAKE_FATIGUE', side });
      return false;
    }

    this.slapActive = false;
    this.slapElapsedMs = 0;
    h.coilMs = 0;
    h.windupIsFake = true;
    h.isCounterAttack = false;
    h.isCoiledSnap = false;
    h.isLethal = false;
    h.phase = 'fake_twitch';
    h.phaseMs = 0;
    h.phaseDurationMs = FRAME_DATA.FAKE_TWITCH_MS;
    h.consecutiveFakes += 1;

    if (h.consecutiveFakes < FRAME_DATA.MAX_CONSECUTIVE_FAKES) {
      this.tensionMs = 0;
    }

    this.events.push({
      type: 'FAKE_START',
      side,
      fakeCount: h.consecutiveFakes,
      turnSeq: this.turnSeq,
    });
    return true;
  }

  /**
   * Submits a player or AI action locally. Returns true if accepted.
   */
  public submitAction(side: Side, action: ActionType): boolean {
    if (!this.active || this.gameOver) return false;
    const h = this.getHand(side);
    if (h.stunMs > 0 || h.flinchMs > 0) return false;

    if (side === this.turn) {
      if (action === 'slap') {
        if (h.phase === 'coil') {
          this.launchCoiledSnapSlap(h, h.enragedMs > 0);
          return true;
        }
        if (h.phase !== 'idle') return false;
        this.startSlap(h, h.enragedMs > 0);
        return true;
      }
      if (action === 'fake') {
        if (h.phase === 'coil' || (h.phase === 'windup' && !h.windupIsFake)) {
          return this.cancelCoilToFake(side);
        }
        if (h.phase !== 'idle') return false;
        if (h.consecutiveFakes >= FRAME_DATA.MAX_CONSECUTIVE_FAKES) {
          this.events.push({ type: 'FAKE_FATIGUE', side });
          return false;
        }
        this.startFake(h);
        return true;
      }
      return false;
    }

    // Defender action
    if (action !== 'dodge') return false;
    if (h.phase !== 'idle' || h.cooldownMs > 0) return false;
    this.startDodge(h, !this.externalAuthority);
    return true;
  }

  /**
   * Starts remote coil animation cleanly in Online PvP mode.
   */
  public triggerRemoteCoil(side: Side): void {
    const h = this.getHand(side);
    if (h.phase === 'idle' || h.phase === 'windup') {
      this.enterCoilPhase(h);
    }
  }

  /**
   * Starts a remote peer's action animation cleanly in Online PvP mode.
   */
  public triggerRemoteAction(
    side: Side,
    action: ActionType,
    opts: { enraged?: boolean; coiled?: boolean; leadInMs?: number } = {},
  ): void {
    const h = this.getHand(side);
    if (action === 'slap') {
      if (opts.coiled) {
        this.launchCoiledSnapSlap(h, opts.enraged ?? h.enragedMs > 0);
      } else {
        this.startSlap(h, opts.enraged ?? h.enragedMs > 0);
      }
      if (opts.leadInMs && opts.leadInMs > 0) {
        const clamped = Math.min(opts.leadInMs, 60);
        this.advanceHandPhase(h, clamped);
        this.slapElapsedMs += clamped;
      }
    } else if (action === 'fake') {
      if (h.phase === 'coil') {
        this.cancelCoilToFake(side);
      } else {
        this.startFake(h);
      }
      if (opts.leadInMs && opts.leadInMs > 0) {
        this.advanceHandPhase(h, Math.min(opts.leadInMs, 60));
      }
    } else {
      this.startDodge(h, false);
    }
  }

  /**
   * Applies an authoritative outcome received from Host in Online PvP mode.
   */
  public applyOnlineOutcome(payload: OnlineOutcomePayload): void {
    const atk = this.getHand(payload.attacker);
    const def = this.getHand(payload.defender);

    this.scores = { ...payload.scores };
    this.streak = payload.streak;
    this.lastWinner = payload.lastWinner;
    this.left.stingLevel = payload.stingLevels.left;
    this.right.stingLevel = payload.stingLevels.right;
    this.left.enragedMs = payload.enragedMs.left;
    this.right.enragedMs = payload.enragedMs.right;
    this.left.cooldownMs = payload.cooldownMs.left;
    this.right.cooldownMs = payload.cooldownMs.right;
    this.left.flinchMs = payload.flinchMs.left;
    this.right.flinchMs = payload.flinchMs.right;

    this.slapActive = false;
    this.slapElapsedMs = 0;

    if (payload.outcome === 'HIT' || payload.outcome === 'COUNTER_SMACK') {
      const isCounter = payload.outcome === 'COUNTER_SMACK';
      const points = payload.points ?? 1;
      const atkStats = this.stats[payload.attacker];
      atkStats.hits++;
      if (isCounter) atkStats.counterSmacks++;
      atkStats.maxStreak = Math.max(atkStats.maxStreak, payload.streak);

      atk.isLethal = false;
      atk.isCounterAttack = false;
      atk.isCoiledSnap = false;
      atk.coilMs = 0;
      atk.attackResolved = true;
      atk.consecutiveFakes = 0;
      atk.phase = 'recoil';
      atk.phaseMs = 0;
      atk.phaseDurationMs = isCounter ? FRAME_DATA.ENRAGED_RECOIL_MS : FRAME_DATA.SLAP_RECOIL_MS;

      def.isEvading = false;
      def.phase = 'stunned';
      def.phaseMs = 0;
      def.phaseDurationMs = FRAME_DATA.STUN_ON_HIT_MS;
      def.stunMs = FRAME_DATA.STUN_ON_HIT_MS;
      def.wristShakeMs = FRAME_DATA.WRIST_SHAKE_MS;

      const { callout, color } = this.computeHitCallout(
        payload.attacker,
        isCounter,
        payload.streak,
        false,
      );

      this.events.push(
        isCounter
          ? {
              type: 'COUNTER_SMACK',
              attacker: payload.attacker,
              defender: payload.defender,
              points,
              scores: { ...this.scores },
              streak: payload.streak,
              callout,
              calloutColor: color,
            }
          : {
              type: 'HIT',
              attacker: payload.attacker,
              defender: payload.defender,
              points,
              scores: { ...this.scores },
              streak: payload.streak,
              isCounter: false,
              callout,
              calloutColor: color,
            },
      );

      this.emitStateMilestone(payload.attacker);
      this.turn = payload.nextTurn;
      this.turnSeq++;
      this.tensionMs = 0;

      if (payload.winner) {
        this.gameOver = true;
        this.winner = payload.winner;
        this.events.push({
          type: 'MATCH_END',
          winner: payload.winner,
          scores: { ...this.scores },
          stats: this.getSnapshot().stats,
        });
      }
      return;
    }

    if (payload.outcome === 'PERFECT_DODGE') {
      this.stats[payload.defender].perfectDodges++;
      if (payload.reactionMs !== undefined) {
        this.stats[payload.defender].reactionSamplesMs.push(payload.reactionMs);
      }
      atk.isLethal = false;
      atk.isCoiledSnap = false;
      atk.coilMs = 0;
      atk.attackResolved = true;
      atk.dodgeResolvedCurrentSlap = true;
      def.dodgeResolvedCurrentSlap = true;
      if (
        atk.phase === 'windup' ||
        atk.phase === 'coil' ||
        atk.phase === 'slap_lunge' ||
        atk.phase === 'slap_peak'
      ) {
        atk.phase = 'recoil';
        atk.phaseMs = 0;
        atk.phaseDurationMs = FRAME_DATA.SLAP_RECOIL_MS;
      }
      atk.consecutiveFakes = 0;
      this.turn = payload.nextTurn;
      this.turnSeq++;
      this.tensionMs = 0;
      this.events.push({
        type: 'PERFECT_DODGE',
        dodger: payload.defender,
        attacker: payload.attacker,
        enragedMs: this.getHand(payload.defender).enragedMs,
        nextTurn: payload.nextTurn,
        reactionMs: payload.reactionMs,
        callout: 'PERFECT DODGE!',
        calloutColor: COLORS.perfectDodge,
      });
      return;
    }

    if (payload.outcome === 'MISS') {
      if (payload.reactionMs !== undefined) {
        this.stats[payload.defender].reactionSamplesMs.push(payload.reactionMs);
      }
      this.stats[payload.attacker].misses++;
      atk.isLethal = false;
      atk.isCounterAttack = false;
      atk.isCoiledSnap = false;
      atk.coilMs = 0;
      atk.attackResolved = true;
      atk.consecutiveFakes = 0;
      if (
        atk.phase === 'windup' ||
        atk.phase === 'coil' ||
        atk.phase === 'slap_lunge' ||
        atk.phase === 'slap_peak'
      ) {
        atk.phase = 'recoil';
        atk.phaseMs = 0;
        atk.phaseDurationMs = FRAME_DATA.SLAP_RECOIL_MS;
      }
      this.turn = payload.nextTurn;
      this.turnSeq++;
      this.tensionMs = 0;

      const label = payload.attacker === 'left' ? 'LEFT MISSED...' : 'RIGHT MISSED...';
      const callout = payload.butterfingers
        ? 'BUTTERFINGERS! (-1)'
        : payload.wastedEnrage
          ? 'WASTED!'
          : label;
      const color = payload.butterfingers || payload.wastedEnrage ? COLORS.wasted : COLORS.defaultStatus;

      this.events.push({
        type: 'MISS',
        attacker: payload.attacker,
        defender: payload.defender,
        butterfingers: Boolean(payload.butterfingers),
        wastedEnrage: Boolean(payload.wastedEnrage),
        scores: { ...this.scores },
        nextTurn: payload.nextTurn,
        callout,
        calloutColor: color,
      });
      return;
    }

    if (payload.outcome === 'BAITED') {
      this.stats[payload.attacker].baits++;
      def.isEvading = false;
      def.phase = 'flinch';
      def.phaseMs = 0;
      def.phaseDurationMs = FRAME_DATA.BAITED_FLINCH_MS;
      def.flinchMs = FRAME_DATA.BAITED_FLINCH_MS;
      def.rotationDeg = 0;
      this.events.push({
        type: 'BAITED',
        attacker: payload.attacker,
        defender: payload.defender,
        flinchMs: FRAME_DATA.BAITED_FLINCH_MS,
        callout: payload.baitWord ?? 'BAITED!',
        calloutColor: COLORS.baited,
      });
      return;
    }

    if (payload.outcome === 'HESITATED') {
      atk.consecutiveFakes = 0;
      atk.coilMs = 0;
      if (atk.phase === 'coil') {
        atk.phase = 'idle';
      }
      this.turn = payload.nextTurn;
      this.turnSeq++;
      this.tensionMs = 0;
      const reason = payload.hesitateReason ?? 'idle';
      this.events.push({
        type: 'HESITATED',
        side: payload.attacker,
        nextTurn: payload.nextTurn,
        reason,
        callout: reason === 'overcoil' ? 'CRAMPED!' : 'HESITATED!',
        calloutColor: COLORS.wasted,
      });
    }
  }

  /**
   * Advances the simulation using a fixed 60Hz timestep.
   */
  public step(dtMs: number): void {
    const clampedDt = Math.min(dtMs, 100);
    this.accumulatorMs += clampedDt;
    while (this.accumulatorMs >= FIXED_STEP_MS) {
      this.fixedTick(FIXED_STEP_MS);
      this.accumulatorMs -= FIXED_STEP_MS;
    }
  }

  private fixedTick(dt: number): void {
    this.timeMs += dt;

    this.tickTimers(this.left, dt);
    this.tickTimers(this.right, dt);

    // Smooth diegetic attacker/defender stance blend (~160ms transition)
    const stanceRate = Math.min(1, dt / 155);
    this.left.stanceMix = lerp(this.left.stanceMix, this.turn === 'left' ? 1 : 0, stanceRate);
    this.right.stanceMix = lerp(this.right.stanceMix, this.turn === 'right' ? 1 : 0, stanceRate);

    if (this.slapActive) {
      this.slapElapsedMs += dt;
    }

    this.advanceHandPhase(this.left, dt);
    this.advanceHandPhase(this.right, dt);

    // Tension shot clock ticks when active, attacker is idle, and not in game over.
    if (this.active && !this.gameOver && !this.externalAuthority) {
      const atk = this.getHand(this.turn);
      const def = this.getHand(otherSide(this.turn));
      if (atk.phase === 'idle' && atk.stunMs <= 0 && atk.flinchMs <= 0 && def.stunMs <= 0) {
        this.tensionMs += dt;
        if (this.tensionMs >= FRAME_DATA.TENSION_TOTAL_MS) {
          this.handleHesitation(this.turn, 'idle');
        }
      }
    }
  }

  private tickTimers(h: HandState, dt: number): void {
    if (h.cooldownMs > 0) {
      h.cooldownMs = Math.max(0, h.cooldownMs - dt);
      if (h.cooldownMs === 0) {
        h.readyGlintMs = FRAME_DATA.READY_GLINT_MS;
      }
    }
    if (h.flinchMs > 0) h.flinchMs = Math.max(0, h.flinchMs - dt);
    if (h.stunMs > 0) h.stunMs = Math.max(0, h.stunMs - dt);
    if (h.enragedMs > 0) h.enragedMs = Math.max(0, h.enragedMs - dt);
    if (h.wristShakeMs > 0) h.wristShakeMs = Math.max(0, h.wristShakeMs - dt);
    if (h.gleamMs > 0) h.gleamMs = Math.max(0, h.gleamMs - dt);
    if (h.readyGlintMs > 0) h.readyGlintMs = Math.max(0, h.readyGlintMs - dt);
  }

  private enterCoilPhase(h: HandState): void {
    this.slapActive = false;
    this.slapElapsedMs = 0;
    h.phase = 'coil';
    h.phaseMs = 0;
    h.phaseDurationMs = FRAME_DATA.COIL_MAX_MS;
    h.coilMs = 0;
    h.windupIsFake = false;
    h.isCounterAttack = h.enragedMs > 0;
    h.isCoiledSnap = false;
    h.isLethal = false;
    h.attackResolved = false;
    this.tensionMs = 0;

    this.events.push({
      type: 'COIL_START',
      side: h.side,
      turnSeq: this.turnSeq,
    });
  }

  private launchCoiledSnapSlap(h: HandState, enraged: boolean): void {
    const def = this.getHand(otherSide(h.side));
    h.phase = 'slap_lunge';
    h.phaseMs = 0;
    h.windupIsFake = false;
    h.isCounterAttack = enraged;
    h.isCoiledSnap = true;
    h.coilMs = 0;
    h.phaseDurationMs = enraged
      ? FRAME_DATA.ENRAGED_COILED_LUNGE_MS
      : FRAME_DATA.COILED_SNAP_LUNGE_MS;
    h.isLethal = true;
    h.gleamMs = FRAME_DATA.GLEAM_DURATION_MS;
    h.attackResolved = false;
    h.consecutiveFakes = 0;
    def.dodgeResolvedCurrentSlap = false;

    this.slapActive = true;
    this.slapElapsedMs = 0;
    this.slapImpactMs = enraged ? ENRAGED_COILED_IMPACT_MS : COILED_SLAP_IMPACT_MS;
    this.tensionMs = 0;

    this.events.push({
      type: 'SLAP_START',
      side: h.side,
      enraged,
      coiled: true,
      turnSeq: this.turnSeq,
    });
    this.events.push({
      type: 'SLAP_COMMIT',
      side: h.side,
      enraged,
      coiled: true,
    });
  }

  private startSlap(h: HandState, enraged: boolean): void {
    const def = this.getHand(otherSide(h.side));
    h.phase = 'windup';
    h.phaseMs = 0;
    h.windupIsFake = false;
    h.isCounterAttack = enraged;
    h.isCoiledSnap = false;
    h.coilMs = 0;
    h.phaseDurationMs = enraged ? FRAME_DATA.ENRAGED_WINDUP_MS : FRAME_DATA.SLAP_WINDUP_MS;
    h.isLethal = false;
    h.attackResolved = false;
    h.consecutiveFakes = 0;
    def.dodgeResolvedCurrentSlap = false;

    this.slapActive = true;
    this.slapElapsedMs = 0;
    this.slapImpactMs = enraged ? ENRAGED_SLAP_IMPACT_MS : NORMAL_SLAP_IMPACT_MS;
    this.tensionMs = 0;

    this.events.push({
      type: 'SLAP_START',
      side: h.side,
      enraged,
      coiled: false,
      turnSeq: this.turnSeq,
    });
  }

  private startFake(h: HandState): void {
    h.phase = 'windup';
    h.phaseMs = 0;
    h.windupIsFake = true;
    h.isCounterAttack = false;
    h.isCoiledSnap = false;
    h.coilMs = 0;
    h.phaseDurationMs = FRAME_DATA.FAKE_WINDUP_MS;
    h.isLethal = false;
    h.attackResolved = false;
    h.consecutiveFakes += 1;

    if (h.consecutiveFakes < FRAME_DATA.MAX_CONSECUTIVE_FAKES) {
      this.tensionMs = 0;
    }

    this.events.push({
      type: 'FAKE_START',
      side: h.side,
      fakeCount: h.consecutiveFakes,
      turnSeq: this.turnSeq,
    });
  }

  private startDodge(h: HandState, resolveLocally: boolean): void {
    const atk = this.getHand(otherSide(h.side));

    h.phase = 'dodge_out';
    h.phaseMs = 0;
    h.phaseDurationMs = FRAME_DATA.DODGE_EVADE_MS;
    h.isEvading = true;
    h.isLethal = false;

    this.events.push({ type: 'DODGE_START', side: h.side });

    if (!resolveLocally) return;

    // 1. Dodging a Fake, Idle attacker, OR a Coiled attacker (before release!) -> BAITED!
    const attackerIsFaking =
      (atk.phase === 'windup' && atk.windupIsFake) ||
      atk.phase === 'fake_twitch' ||
      atk.phase === 'fake_return';
    const attackerNotCommitted = atk.phase === 'idle' || atk.phase === 'coil';

    if (attackerIsFaking || attackerNotCommitted) {
      this.triggerBaited(atk.side, h.side);
      return;
    }

    // 2. If a slap is actively in flight -> evaluate Perfect Dodge vs Clean Dodge!
    if (this.slapActive && !h.dodgeResolvedCurrentSlap && !atk.attackResolved) {
      const remainingToImpact = this.slapImpactMs - this.slapElapsedMs;
      h.dodgeResolvedCurrentSlap = true;
      this.stats[h.side].reactionSamplesMs.push(Math.round(this.slapElapsedMs));

      if (
        remainingToImpact <= FRAME_DATA.PERFECT_DODGE_WINDOW_MS &&
        remainingToImpact >= -FRAME_DATA.PERFECT_DODGE_GRACE_AFTER_MS
      ) {
        this.triggerPerfectDodge(h, atk, Math.round(this.slapElapsedMs));
      }
    }
  }

  private triggerBaited(attacker: Side, defender: Side): void {
    const def = this.getHand(defender);
    this.stats[attacker].baits++;
    def.isEvading = false;
    def.phase = 'flinch';
    def.phaseMs = 0;
    def.phaseDurationMs = FRAME_DATA.BAITED_FLINCH_MS;
    def.flinchMs = FRAME_DATA.BAITED_FLINCH_MS;
    def.rotationDeg = -18;
    def.scaleX = 0.88;
    def.scaleY = 1.12;

    const word = this.rng() < 0.5 ? 'BAITED!' : 'PSYCH!';
    this.events.push({
      type: 'BAITED',
      attacker,
      defender,
      flinchMs: FRAME_DATA.BAITED_FLINCH_MS,
      callout: word,
      calloutColor: COLORS.baited,
    });
  }

  private triggerPerfectDodge(dodger: HandState, attacker: HandState, reactionMs: number): void {
    this.stats[dodger.side].perfectDodges++;
    dodger.cooldownMs = 0;
    dodger.enragedMs = FRAME_DATA.ENRAGED_DURATION_MS;
    attacker.enragedMs = 0;
    attacker.isLethal = false;
    attacker.isCounterAttack = false;
    attacker.isCoiledSnap = false;
    attacker.coilMs = 0;
    attacker.attackResolved = true;
    attacker.consecutiveFakes = 0;
    attacker.phase = 'recoil';
    attacker.phaseMs = 0;
    attacker.phaseDurationMs = FRAME_DATA.SLAP_RECOIL_MS;

    this.slapActive = false;
    this.slapElapsedMs = 0;
    this.streak = 0;
    this.turn = dodger.side;
    this.turnSeq++;
    this.tensionMs = 0;

    this.events.push({
      type: 'PERFECT_DODGE',
      dodger: dodger.side,
      attacker: attacker.side,
      enragedMs: FRAME_DATA.ENRAGED_DURATION_MS,
      nextTurn: dodger.side,
      reactionMs,
      callout: 'PERFECT DODGE!',
      calloutColor: COLORS.perfectDodge,
    });
  }

  private advanceHandPhase(h: HandState, dt: number): void {
    if (h.phase === 'idle') {
      h.xOffset = lerp(h.xOffset, 0, Math.min(1, dt * 0.024));
      const idleRot = h.cooldownMs > 0 ? -11 : 0;
      h.rotationDeg = lerp(h.rotationDeg, idleRot, Math.min(1, dt * 0.022));
      h.scaleX = lerp(h.scaleX, 1, Math.min(1, dt * 0.024));
      h.scaleY = lerp(h.scaleY, 1, Math.min(1, dt * 0.024));
      return;
    }

    h.phaseMs += dt;
    const t = h.phaseDurationMs > 0 ? clamp(h.phaseMs / h.phaseDurationMs, 0, 1) : 1;

    switch (h.phase) {
      case 'windup': {
        h.xOffset = lerp(0, MOTION_NORMS.WINDUP_BACK, smoothStep(t));
        h.scaleX = lerp(1, 0.88, smoothStep(t));
        h.scaleY = lerp(1, 1.12, smoothStep(t));
        h.rotationDeg = lerp(0, -6, smoothStep(t));

        if (t >= 1) {
          h.phaseMs = 0;
          if (h.windupIsFake) {
            h.phase = 'fake_twitch';
            h.phaseDurationMs = FRAME_DATA.FAKE_TWITCH_MS;
          } else if (!this.externalAuthority && this.attackHoldHeld[h.side]) {
            // Zero-lag desktop hold: key still held at 115ms -> seamlessly enters Coil!
            this.enterCoilPhase(h);
          } else {
            // Layer 2 commitment: stretch flat + sharp white pixel fingertip gleam!
            h.phase = 'slap_lunge';
            h.phaseDurationMs = h.isCounterAttack
              ? FRAME_DATA.ENRAGED_LUNGE_MS
              : FRAME_DATA.SLAP_LUNGE_MS;
            h.isLethal = true;
            h.gleamMs = FRAME_DATA.GLEAM_DURATION_MS;
            this.events.push({
              type: 'SLAP_COMMIT',
              side: h.side,
              enraged: h.isCounterAttack,
              coiled: false,
            });
          }
        }
        break;
      }

      case 'coil': {
        h.coilMs += dt;
        const coilFrac = clamp(h.coilMs / FRAME_DATA.COIL_MAX_MS, 0, 1);
        const pullT = clamp(h.coilMs / 160, 0, 1);
        const tremor = Math.sin(h.coilMs * 0.14) * (0.012 + coilFrac * 0.024);
        h.xOffset = lerp(MOTION_NORMS.WINDUP_BACK, MOTION_NORMS.COIL_BACK, smoothStep(pullT)) + tremor;
        h.scaleX = lerp(0.88, 0.82, smoothStep(pullT));
        h.scaleY = lerp(1.12, 1.18, smoothStep(pullT));
        h.rotationDeg = lerp(-6, -12, smoothStep(pullT)) + Math.sin(h.coilMs * 0.11) * (1.2 + coilFrac * 2.4);

        if (h.coilMs >= FRAME_DATA.COIL_MAX_MS && !this.externalAuthority) {
          this.handleHesitation(h.side, 'overcoil');
        }
        break;
      }

      case 'slap_lunge': {
        const startX = h.isCoiledSnap ? MOTION_NORMS.COIL_BACK : MOTION_NORMS.WINDUP_BACK;
        // Dramatic snap-acceleration curve: telegraphed stretch, then explosive impact!
        const eased = Math.pow(t, 0.72);
        h.xOffset = lerp(startX, MOTION_NORMS.SLAP_REACH, eased);
        h.scaleX = h.isCounterAttack ? 1.32 : 1.24;
        h.scaleY = h.isCounterAttack ? 0.72 : 0.78;
        h.rotationDeg = lerp(-8, 4, eased);

        if (t >= 1) {
          h.phase = 'slap_peak';
          h.phaseMs = 0;
          h.phaseDurationMs = h.isCounterAttack
            ? FRAME_DATA.ENRAGED_PEAK_MS
            : FRAME_DATA.SLAP_PEAK_MS;
          if (!this.externalAuthority && !h.attackResolved) {
            this.resolveSlapImpact(h);
          }
        }
        break;
      }

      case 'slap_peak': {
        h.xOffset = MOTION_NORMS.SLAP_REACH;
        if (t >= 1) {
          h.isLethal = false;
          h.phase = 'recoil';
          h.phaseMs = 0;
          h.phaseDurationMs = h.isCounterAttack
            ? FRAME_DATA.ENRAGED_RECOIL_MS
            : FRAME_DATA.SLAP_RECOIL_MS;
          h.isCounterAttack = false;
          h.isCoiledSnap = false;
          if (!this.externalAuthority && !h.attackResolved) {
            this.resolveSlapMiss(h);
          }
        }
        break;
      }

      case 'recoil': {
        const startX =
          h.attackResolved && this.getHand(otherSide(h.side)).stunMs > 0
            ? 0.62
            : MOTION_NORMS.SLAP_REACH;
        h.xOffset = lerp(startX, 0, easeOutBack(t));
        h.scaleX = lerp(1.12, 1, t);
        h.scaleY = lerp(0.9, 1, t);
        h.rotationDeg = lerp(4, 0, t);
        if (t >= 1) {
          h.phase = 'idle';
          h.xOffset = 0;
          h.scaleX = 1;
          h.scaleY = 1;
          h.rotationDeg = 0;
          h.isLethal = false;
          h.isCounterAttack = false;
          h.isCoiledSnap = false;
        }
        break;
      }

      case 'fake_twitch': {
        // Distinct Layer-2 Fake tell: stiff upward tilt-juke, shorter reach, NO stretch or gleam
        const jitter = Math.sin(t * Math.PI * 5) * 0.04;
        h.xOffset = lerp(MOTION_NORMS.WINDUP_BACK, MOTION_NORMS.FAKE_REACH, easeOutSin(t)) + jitter;
        h.scaleX = 0.96;
        h.scaleY = 1.08;
        h.rotationDeg = lerp(-6, 15, easeOutSin(t));
        if (t >= 1) {
          h.phase = 'fake_return';
          h.phaseMs = 0;
          h.phaseDurationMs = FRAME_DATA.FAKE_RETURN_MS;
        }
        break;
      }

      case 'fake_return': {
        h.xOffset = lerp(MOTION_NORMS.FAKE_REACH, 0, smoothStep(t));
        h.scaleX = lerp(0.96, 1, t);
        h.scaleY = lerp(1.08, 1, t);
        h.rotationDeg = lerp(15, 0, smoothStep(t));
        if (t >= 1) {
          h.phase = 'idle';
          h.xOffset = 0;
          h.scaleX = 1;
          h.scaleY = 1;
          h.rotationDeg = 0;
        }
        break;
      }

      case 'dodge_out': {
        const eased = easeOutSin(t);
        h.xOffset = lerp(0, MOTION_NORMS.DODGE_BACK, eased);
        h.rotationDeg = lerp(0, -FRAME_DATA.DODGE_ROTATION_DEG, eased);
        h.scaleX = lerp(1, 0.9, eased);
        h.scaleY = lerp(1, 1.08, eased);
        if (t >= 1) {
          h.phase = 'dodge_return';
          h.phaseMs = 0;
          h.phaseDurationMs = FRAME_DATA.DODGE_RETURN_MS;
        }
        break;
      }

      case 'dodge_return': {
        const eased = smoothStep(t);
        h.xOffset = lerp(MOTION_NORMS.DODGE_BACK, 0, eased);
        h.rotationDeg = lerp(-FRAME_DATA.DODGE_ROTATION_DEG, 0, eased);
        h.scaleX = lerp(0.9, 1, eased);
        h.scaleY = lerp(1.08, 1, eased);
        if (t >= 0.65) {
          h.isEvading = false;
        }
        if (t >= 1) {
          h.phase = 'idle';
          h.xOffset = 0;
          h.rotationDeg = 0;
          h.scaleX = 1;
          h.scaleY = 1;
          h.isEvading = false;
          if (h.enragedMs <= 0 && !this.externalAuthority) {
            h.cooldownMs = FRAME_DATA.DODGE_COOLDOWN_MS;
          }
        }
        break;
      }

      case 'stunned': {
        const shake = Math.sin(h.phaseMs * 0.085) * 0.08 * (1 - t);
        h.xOffset = lerp(-0.34, 0, smoothStep(t)) + shake;
        h.rotationDeg = lerp(-18, 0, smoothStep(t));
        h.scaleX = lerp(0.84, 1, t);
        h.scaleY = lerp(1.16, 1, t);
        if (t >= 1) {
          h.phase = 'idle';
          h.xOffset = 0;
          h.rotationDeg = 0;
          h.scaleX = 1;
          h.scaleY = 1;
        }
        break;
      }

      case 'flinch': {
        const wobble = Math.sin(h.phaseMs * 0.06) * 9 * (1 - t);
        h.xOffset = lerp(-0.28, 0, smoothStep(t));
        h.rotationDeg = lerp(-18, 0, smoothStep(t)) + wobble;
        h.scaleX = lerp(0.9, 1, t);
        h.scaleY = lerp(1.1, 1, t);
        if (t >= 1) {
          h.phase = 'idle';
          h.xOffset = 0;
          h.rotationDeg = 0;
          h.scaleX = 1;
          h.scaleY = 1;
        }
        break;
      }
    }
  }

  private resolveSlapImpact(atk: HandState): void {
    const def = this.getHand(otherSide(atk.side));
    if (def.isEvading || def.phase === 'dodge_out' || def.phase === 'dodge_return') {
      return;
    }

    atk.attackResolved = true;
    atk.isLethal = false;
    this.slapActive = false;
    this.slapElapsedMs = 0;

    const isCounter = atk.isCounterAttack || atk.enragedMs > 0;
    const points = isCounter && this.ruleset.counterDoublePoints ? 2 : 1;

    this.scores[atk.side] = Math.min(this.ruleset.targetScore, this.scores[atk.side] + points);
    def.stingLevel = Math.min(5, def.stingLevel + (isCounter ? 2 : 1));
    def.stunMs = FRAME_DATA.STUN_ON_HIT_MS;
    def.phase = 'stunned';
    def.phaseMs = 0;
    def.phaseDurationMs = FRAME_DATA.STUN_ON_HIT_MS;
    def.wristShakeMs = FRAME_DATA.WRIST_SHAKE_MS;
    def.flinchMs = 0;
    def.enragedMs = 0;
    def.isEvading = false;

    if (isCounter) {
      def.cooldownMs = 0;
    }

    atk.enragedMs = 0;
    atk.isCounterAttack = false;
    atk.isCoiledSnap = false;
    atk.coilMs = 0;
    atk.consecutiveFakes = 0;
    atk.phase = 'recoil';
    atk.phaseMs = 0;
    atk.phaseDurationMs = isCounter ? FRAME_DATA.ENRAGED_RECOIL_MS : FRAME_DATA.SLAP_RECOIL_MS;

    const atkStats = this.stats[atk.side];
    atkStats.hits++;
    if (isCounter) atkStats.counterSmacks++;

    const wasOpponentStreak = this.lastWinner !== null && this.lastWinner !== atk.side;
    const brokenStreak = wasOpponentStreak ? this.streak : 0;

    if (this.lastWinner === atk.side) {
      this.streak += 1;
    } else {
      this.streak = 1;
      this.lastWinner = atk.side;
    }
    atkStats.maxStreak = Math.max(atkStats.maxStreak, this.streak);

    if (brokenStreak >= 2) {
      this.events.push({
        type: 'SHUTDOWN',
        attacker: atk.side,
        brokenStreak,
      });
    }

    const { callout, color } = this.computeHitCallout(
      atk.side,
      isCounter,
      this.streak,
      brokenStreak >= 2,
    );

    this.events.push(
      isCounter
        ? {
            type: 'COUNTER_SMACK',
            attacker: atk.side,
            defender: def.side,
            points,
            scores: { ...this.scores },
            streak: this.streak,
            callout,
            calloutColor: color,
          }
        : {
            type: 'HIT',
            attacker: atk.side,
            defender: def.side,
            points,
            scores: { ...this.scores },
            streak: this.streak,
            isCounter: false,
            callout,
            calloutColor: color,
          },
    );

    this.tensionMs = 0;
    this.turnSeq++;

    if (this.scores[atk.side] >= this.ruleset.targetScore) {
      this.gameOver = true;
      this.winner = atk.side;
      this.events.push({
        type: 'MATCH_END',
        winner: atk.side,
        scores: { ...this.scores },
        stats: this.getSnapshot().stats,
      });
    } else {
      this.emitStateMilestone(atk.side);
    }
  }

  private resolveSlapMiss(atk: HandState): void {
    const def = this.getHand(otherSide(atk.side));
    const wastedEnrage = atk.enragedMs > 0 || atk.isCounterAttack;
    atk.attackResolved = true;
    atk.isLethal = false;
    atk.isCounterAttack = false;
    atk.isCoiledSnap = false;
    atk.coilMs = 0;
    atk.enragedMs = 0;
    atk.consecutiveFakes = 0;
    this.slapActive = false;
    this.slapElapsedMs = 0;

    this.stats[atk.side].misses++;
    this.streak = 0;

    let butterfingers = false;
    if (this.ruleset.butterfingers) {
      this.scores[atk.side] = Math.max(0, this.scores[atk.side] - 1);
      butterfingers = true;
    }

    const nextTurn = def.side;
    this.turn = nextTurn;
    this.turnSeq++;
    this.tensionMs = 0;

    const sideLabel = atk.side === 'left' ? 'LEFT' : 'RIGHT';
    const callout = butterfingers
      ? 'BUTTERFINGERS! (-1)'
      : wastedEnrage
        ? 'WASTED!'
        : `${sideLabel} MISSED...`;
    const calloutColor =
      butterfingers || wastedEnrage ? COLORS.wasted : COLORS.defaultStatus;

    this.events.push({
      type: 'MISS',
      attacker: atk.side,
      defender: def.side,
      butterfingers,
      wastedEnrage,
      scores: { ...this.scores },
      nextTurn,
      callout,
      calloutColor,
    });
  }

  private handleHesitation(side: Side, reason: 'idle' | 'overcoil'): void {
    const atk = this.getHand(side);
    const nextTurn = otherSide(side);
    atk.consecutiveFakes = 0;
    atk.coilMs = 0;
    atk.isCounterAttack = false;
    atk.isCoiledSnap = false;
    atk.phase = 'idle';
    this.attackHoldHeld[side] = false;
    this.streak = 0;
    this.turn = nextTurn;
    this.turnSeq++;
    this.tensionMs = 0;

    this.events.push({
      type: 'HESITATED',
      side,
      nextTurn,
      reason,
      callout: reason === 'overcoil' ? 'CRAMPED!' : 'HESITATED!',
      calloutColor: COLORS.wasted,
    });
  }

  private emitStateMilestone(attacker: Side): void {
    const target = this.ruleset.targetScore;
    if (this.scores.left === target - 1 && this.scores.right === target - 1) {
      this.events.push({ type: 'SUDDEN_DEATH' });
    } else if (this.scores[attacker] === target - 1) {
      this.events.push({ type: 'MATCH_POINT', side: attacker });
    }
  }

  private computeHitCallout(
    attacker: Side,
    isCounter: boolean,
    streak: number,
    isShutdown: boolean,
  ): { callout: string; color: string } {
    const target = this.ruleset.targetScore;
    if (isCounter) {
      return { callout: 'COUNTER-SMACK!', color: COLORS.counterSmack };
    }
    if (this.scores.left === target - 1 && this.scores.right === target - 1) {
      return { callout: 'SUDDEN DEATH!', color: COLORS.suddenDeath };
    }
    if (this.scores[attacker] === target - 1 && this.scores[attacker] < target) {
      return { callout: 'MATCH POINT!', color: COLORS.matchPoint };
    }
    if (isShutdown) {
      return { callout: 'SHUTDOWN!', color: COLORS.shutdown };
    }
    const label = attacker === 'left' ? 'LEFT' : 'RIGHT';
    if (streak === 1) return { callout: `${label} HITS!`, color: COLORS.defaultStatus };
    if (streak === 2) return { callout: `${label} COMBO x2!`, color: COLORS.scoreSlam };
    if (streak === 3) return { callout: `${label} DOMINATING!`, color: COLORS.scoreSlam };
    if (streak === 4) return { callout: `${label} UNSTOPPABLE!`, color: COLORS.highStreak };
    return { callout: `${label} GODLIKE!`, color: COLORS.highStreak };
  }
}
