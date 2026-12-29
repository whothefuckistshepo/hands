import { FRAME_DATA } from './constants';
import type { GameSimulation } from './GameSimulation';
import type { AiTier, Side } from './types';

interface TierProfile {
  baseReactionMs: number;
  reactionJitterMs: number;
  attackThinkMinMs: number;
  attackThinkMaxMs: number;
  fakeChance: number;
  dodgeSuccessRate: number;
  biteOnFakeBaseChance: number;
  perfectDodgeFishChance: number;
  adaptivity: number;
}

const PROFILES: Record<AiTier, TierProfile> = {
  rookie: {
    baseReactionMs: 285,
    reactionJitterMs: 55,
    attackThinkMinMs: 650,
    attackThinkMaxMs: 1350,
    fakeChance: 0.2,
    dodgeSuccessRate: 0.48,
    biteOnFakeBaseChance: 0.56,
    perfectDodgeFishChance: 0.08,
    adaptivity: 0.15,
  },
  brawler: {
    baseReactionMs: 215,
    reactionJitterMs: 38,
    attackThinkMinMs: 420,
    attackThinkMaxMs: 1020,
    fakeChance: 0.34,
    dodgeSuccessRate: 0.72,
    biteOnFakeBaseChance: 0.36,
    perfectDodgeFishChance: 0.24,
    adaptivity: 0.55,
  },
  boss: {
    baseReactionMs: 175,
    reactionJitterMs: 26,
    attackThinkMinMs: 270,
    attackThinkMaxMs: 780,
    fakeChance: 0.45,
    dodgeSuccessRate: 0.88,
    biteOnFakeBaseChance: 0.18,
    perfectDodgeFishChance: 0.52,
    adaptivity: 0.9,
  },
};

export class CpuBrain {
  private tier: AiTier;
  private side: Side;
  private rng: () => number;

  private pendingThinkMs = 0;
  private defenseScheduledForTurnKey = '';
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
    this.defenseScheduledForTurnKey = '';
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
      // Clear defense timer when we take the turn
      this.defenseScheduledForTurnKey = '';
      this.defenseCountdownMs = -1;

      if (self.phase !== 'idle' || self.stunMs > 0 || self.flinchMs > 0) {
        return;
      }

      // Immediately punish baited flinch or opponent dodge cooldown!
      if (opp.flinchMs > 120 || opp.cooldownMs > 180) {
        if (this.pendingThinkMs > 105) {
          this.pendingThinkMs = this.randRange(45, 95);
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

        if (oppVulnerable || !canFake || this.rng() >= p.fakeChance) {
          sim.submitAction(this.side, 'slap');
        } else {
          sim.submitAction(this.side, 'fake');
        }
        this.pendingThinkMs = this.randRange(p.attackThinkMinMs, p.attackThinkMaxMs);
      }
      return;
    }

    // --- DEFENDER BRAIN ---
    this.pendingThinkMs = 0;
    const oppActing =
      opp.phase === 'windup' || opp.phase === 'slap_lunge' || opp.phase === 'fake_twitch';
    const turnKey = `${sim.getTurnSeq()}-${opp.phase}-${opp.consecutiveFakes}`;

    if (oppActing && this.defenseScheduledForTurnKey !== turnKey) {
      // Only react once per distinct windup start
      if (opp.phase === 'windup' && self.phase === 'idle' && self.cooldownMs <= 0 && self.flinchMs <= 0) {
        this.defenseScheduledForTurnKey = turnKey;
        const fakeRate = this.getOpponentFakeRate();

        if (opp.windupIsFake) {
          // Adaptive fake resistance: if player spams fakes, smart AI stops biting!
          const adaptedBite =
            p.biteOnFakeBaseChance * (1 - Math.max(0, fakeRate - 0.3) * p.adaptivity * 1.4);
          this.defenseShouldAct = this.rng() < Math.max(0.05, adaptedBite);
          this.defenseCountdownMs = Math.max(
            95,
            p.baseReactionMs * 0.62 + this.randRange(-p.reactionJitterMs, p.reactionJitterMs),
          );
        } else {
          // Real slap!
          const hitInfo = sim.getSlapInfo();
          this.defenseShouldAct = this.rng() < p.dodgeSuccessRate;
          if (this.defenseShouldAct && this.rng() < p.perfectDodgeFishChance) {
            // Aim squarely inside the final 115ms Perfect Dodge window!
            const targetOffset = this.randRange(28, FRAME_DATA.PERFECT_DODGE_WINDOW_MS - 18);
            this.defenseCountdownMs = Math.max(100, hitInfo.impactMs - targetOffset);
          } else {
            // Standard human reaction distribution
            const react = p.baseReactionMs + this.randRange(-p.reactionJitterMs, p.reactionJitterMs);
            this.defenseCountdownMs = Math.max(95, Math.min(hitInfo.impactMs - 14, react));
          }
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
