import { FRAME_DATA } from './constants';
import type { GameSimulation } from './GameSimulation';
import type { AiTier, Side } from './types';

interface TierProfile {
  baseReactionMs: number;
  reactionJitterMs: number;
  attackThinkMinMs: number;
  attackThinkMaxMs: number;
  fakeChance: number;
  coilChance: number;
  coilCancelChance: number;
  dodgeSuccessRate: number;
  biteOnFakeBaseChance: number;
  biteOnCoilChance: number;
  perfectDodgeFishChance: number;
  adaptivity: number;
}

const PROFILES: Record<AiTier, TierProfile> = {
  rookie: {
    baseReactionMs: 285,
    reactionJitterMs: 55,
    attackThinkMinMs: 650,
    attackThinkMaxMs: 1350,
    fakeChance: 0.18,
    coilChance: 0.15,
    coilCancelChance: 0.15,
    dodgeSuccessRate: 0.5,
    biteOnFakeBaseChance: 0.56,
    biteOnCoilChance: 0.42,
    perfectDodgeFishChance: 0.08,
    adaptivity: 0.15,
  },
  brawler: {
    baseReactionMs: 225,
    reactionJitterMs: 36,
    attackThinkMinMs: 420,
    attackThinkMaxMs: 1000,
    fakeChance: 0.28,
    coilChance: 0.34,
    coilCancelChance: 0.28,
    dodgeSuccessRate: 0.72,
    biteOnFakeBaseChance: 0.36,
    biteOnCoilChance: 0.26,
    perfectDodgeFishChance: 0.24,
    adaptivity: 0.55,
  },
  boss: {
    baseReactionMs: 185,
    reactionJitterMs: 24,
    attackThinkMinMs: 260,
    attackThinkMaxMs: 740,
    fakeChance: 0.32,
    coilChance: 0.48,
    coilCancelChance: 0.36,
    dodgeSuccessRate: 0.86,
    biteOnFakeBaseChance: 0.18,
    biteOnCoilChance: 0.14,
    perfectDodgeFishChance: 0.52,
    adaptivity: 0.9,
  },
};

export class CpuBrain {
  private tier: AiTier;
  private side: Side;
  private rng: () => number;

  private pendingThinkMs = 0;
  private coilTargetHoldMs = 0;
  private coilWillCancelFake = false;

  private defenseScheduledForKey = '';
  private defenseCountdownMs = -1;
  private defenseShouldAct = false;

  /** Tracks opponent's recent attack choices (true = fake, false = slap) so AI adapts! */
  private recentOpponentFakes: boolean[] = [];

  constructor(side: Side, tier: AiTier = 'brawler', rng: () => number = Math.random) {
    this.side = side;
    this.tier = tier;
    this.rng = rng;
  }

  public setTier(tier: AiTier): void {
    this.tier = tier;
  }

  public getTier(): AiTier {
    return this.tier;
  }

  public reset(): void {
    this.pendingThinkMs = 0;
    this.coilTargetHoldMs = 0;
    this.coilWillCancelFake = false;
    this.defenseScheduledForKey = '';
    this.defenseCountdownMs = -1;
    this.defenseShouldAct = false;
    this.recentOpponentFakes = [];
  }

  public recordOpponentAttack(isFake: boolean): void {
    this.recentOpponentFakes.push(isFake);
    if (this.recentOpponentFakes.length > 8) {
      this.recentOpponentFakes.shift();
    }
  }

  private getOpponentFakeRate(): number {
    if (this.recentOpponentFakes.length < 2) return 0.25;
    const fakes = this.recentOpponentFakes.filter(Boolean).length;
    return fakes / this.recentOpponentFakes.length;
  }

  private randRange(min: number, max: number): number {
    return min + this.rng() * (max - min);
  }

  public update(sim: GameSimulation, dtMs: number): void {
    if (!sim.isActive() || sim.isGameOver()) return;

    const p = PROFILES[this.tier];
    const self = sim.getHand(this.side);
    const oppSide: Side = this.side === 'left' ? 'right' : 'left';
    const opp = sim.getHand(oppSide);
    const isAttacker = sim.getTurn() === this.side;

    if (isAttacker) {
      this.defenseScheduledForKey = '';
      this.defenseCountdownMs = -1;

      // Active Coil decision: release Snap Slap or cancel into Fake!
      if (self.phase === 'coil') {
        // If opponent bit and is flinching -> SNAP IMMEDIATELY!
        if (opp.flinchMs > 120) {
          sim.releaseCoil(this.side);
          return;
        }
        if (self.coilMs >= this.coilTargetHoldMs) {
          if (
            this.coilWillCancelFake &&
            self.consecutiveFakes < FRAME_DATA.MAX_CONSECUTIVE_FAKES
          ) {
            sim.cancelCoilToFake(this.side);
          } else {
            sim.releaseCoil(this.side);
          }
          this.pendingThinkMs = this.randRange(p.attackThinkMinMs, p.attackThinkMaxMs);
        }
        return;
      }

      if (self.phase !== 'idle' || self.stunMs > 0 || self.flinchMs > 0) {
        return;
      }

      // Immediately punish baited flinch or opponent dodge cooldown!
      if (opp.flinchMs > 120 || opp.cooldownMs > 180) {
        if (this.pendingThinkMs > 95) {
          this.pendingThinkMs = this.randRange(40, 85);
        }
      }

      // Enraged Counter-Smack: unleash fast!
      if (self.enragedMs > 0 && this.pendingThinkMs <= 0) {
        if (this.rng() < 0.85 || self.enragedMs < 1100) {
          sim.submitAction(this.side, 'slap');
          this.pendingThinkMs = this.randRange(p.attackThinkMinMs, p.attackThinkMaxMs);
          return;
        }
      }

      if (this.pendingThinkMs <= 0) {
        this.pendingThinkMs = this.randRange(p.attackThinkMinMs, p.attackThinkMaxMs);
        return;
      }

      this.pendingThinkMs -= dtMs;
      if (this.pendingThinkMs <= 0) {
        const oppVulnerable = opp.flinchMs > 80 || opp.cooldownMs > 100;
        const canFake = self.consecutiveFakes < FRAME_DATA.MAX_CONSECUTIVE_FAKES;

        if (oppVulnerable) {
          sim.submitAction(this.side, 'slap');
        } else {
          const roll = this.rng();
          if (roll < p.coilChance) {
            this.coilTargetHoldMs = this.randRange(230, 740);
            this.coilWillCancelFake = canFake && this.rng() < p.coilCancelChance;
            sim.startCoil(this.side);
          } else if (canFake && roll < p.coilChance + p.fakeChance) {
            sim.submitAction(this.side, 'fake');
          } else {
            sim.submitAction(this.side, 'slap');
          }
        }
        this.pendingThinkMs = this.randRange(p.attackThinkMinMs, p.attackThinkMaxMs);
      }
      return;
    }

    // --- DEFENDER BRAIN ---
    this.pendingThinkMs = 0;
    const isThreatPhase =
      opp.phase === 'windup' ||
      opp.phase === 'coil' ||
      (opp.phase === 'slap_lunge' && opp.isCoiledSnap);
    const turnKey = `${sim.getTurnSeq()}-${opp.phase}-${opp.consecutiveFakes}-${opp.isCoiledSnap ? 1 : 0}`;

    if (
      isThreatPhase &&
      this.defenseScheduledForKey !== turnKey &&
      self.phase === 'idle' &&
      self.cooldownMs <= 0 &&
      self.flinchMs <= 0
    ) {
      this.defenseScheduledForKey = turnKey;
      const fakeRate = this.getOpponentFakeRate();

      if (opp.phase === 'coil') {
        // Nervous bite chance while attacker holds coil
        this.defenseShouldAct = this.rng() < p.biteOnCoilChance;
        this.defenseCountdownMs = this.randRange(240, 620);
      } else if (opp.phase === 'windup' && opp.windupIsFake) {
        const adaptedBite =
          p.biteOnFakeBaseChance * (1 - Math.max(0, fakeRate - 0.3) * p.adaptivity * 1.4);
        this.defenseShouldAct = this.rng() < Math.max(0.05, adaptedBite);
        this.defenseCountdownMs = Math.max(
          95,
          p.baseReactionMs * 0.65 + this.randRange(-p.reactionJitterMs, p.reactionJitterMs),
        );
      } else {
        // Real Slap (either Quick 315ms or Coiled Snap 215ms)
        const hitInfo = sim.getSlapInfo();
        // Coiled snap is meaningfully harder to dodge than quick slap!
        const effectiveDodgeRate = hitInfo.coiled ? p.dodgeSuccessRate * 0.78 : p.dodgeSuccessRate;
        this.defenseShouldAct = this.rng() < effectiveDodgeRate;
        if (this.defenseShouldAct && this.rng() < p.perfectDodgeFishChance) {
          const targetOffset = this.randRange(25, FRAME_DATA.PERFECT_DODGE_WINDOW_MS - 16);
          this.defenseCountdownMs = Math.max(95, hitInfo.impactMs - targetOffset);
        } else {
          const react = p.baseReactionMs + this.randRange(-p.reactionJitterMs, p.reactionJitterMs);
          this.defenseCountdownMs = Math.max(95, Math.min(hitInfo.impactMs - 14, react));
        }
      }
    }

    if (this.defenseCountdownMs >= 0) {
      this.defenseCountdownMs -= dtMs;
      if (this.defenseCountdownMs <= 0) {
        this.defenseCountdownMs = -1;
        if (this.defenseShouldAct && sim.canAct(this.side, 'dodge')) {
          sim.submitAction(this.side, 'dodge');
        }
      }
    }
  }
}
