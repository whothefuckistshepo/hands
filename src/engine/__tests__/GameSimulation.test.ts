import { describe, expect, it } from 'vitest';
import {
  COILED_SLAP_IMPACT_MS,
  FRAME_DATA,
  MOTION_NORMS,
  NORMAL_SLAP_IMPACT_MS,
} from '../constants';
import { CpuBrain } from '../CpuBrain';
import { GameSimulation } from '../GameSimulation';

function stepMs(sim: GameSimulation, ms: number): void {
  const step = 16.67;
  let elapsed = 0;
  while (elapsed < ms) {
    sim.step(Math.min(step, ms - elapsed));
    elapsed += step;
  }
}

describe('GameSimulation — 2-layer tells, Coil & Snap, and Unity bug fixes', () => {
  it('both Left and Right hands dodge symmetrically', () => {
    const simLeft = new GameSimulation(() => 0.1);
    simLeft.resetMatch({ targetScore: 5 }, 'right', true);
    expect(simLeft.submitAction('right', 'slap')).toBe(true);
    expect(simLeft.submitAction('left', 'dodge')).toBe(true);
    stepMs(simLeft, FRAME_DATA.DODGE_EVADE_MS);
    const leftPeakX = simLeft.getHand('left').xOffset;

    const simRight = new GameSimulation(() => 0.1);
    simRight.resetMatch({ targetScore: 5 }, 'left', true);
    expect(simRight.submitAction('left', 'slap')).toBe(true);
    expect(simRight.submitAction('right', 'dodge')).toBe(true);
    stepMs(simRight, FRAME_DATA.DODGE_EVADE_MS);
    const rightPeakX = simRight.getHand('right').xOffset;

    expect(leftPeakX).toBeLessThan(MOTION_NORMS.DODGE_BACK * 0.85);
    expect(rightPeakX).toBeCloseTo(leftPeakX, 2);
  });

  it('enforces 520ms dodge cooldown after standard dodge', () => {
    const sim = new GameSimulation(() => 0.2);
    sim.resetMatch({ targetScore: 5 }, 'left', true);
    sim.submitAction('left', 'slap');
    stepMs(sim, 20);
    expect(sim.submitAction('right', 'dodge')).toBe(true);
    stepMs(sim, FRAME_DATA.DODGE_EVADE_MS + FRAME_DATA.DODGE_RETURN_MS + 50);
    expect(sim.getHand('right').cooldownMs).toBeGreaterThan(400);
    expect(sim.getHand('right').cooldownMs).toBeLessThanOrEqual(FRAME_DATA.DODGE_COOLDOWN_MS);
  });

  it('emits SLAP_COMMIT + fingertip gleam at 115ms (200ms fair visual read window)', () => {
    const sim = new GameSimulation(() => 0.5);
    sim.resetMatch({ targetScore: 5 }, 'left', true);
    expect(sim.submitAction('left', 'slap')).toBe(true);
    stepMs(sim, 100);
    expect(sim.getHand('left').gleamMs).toBe(0);
    stepMs(sim, 30);
    expect(sim.getHand('left').gleamMs).toBeGreaterThan(0);
    expect(sim.drainEvents().some((e) => e.type === 'SLAP_COMMIT')).toBe(true);
  });

  it('supports Hold-to-Coil -> fast 215ms Snap Slap, Fake Cancel, Bait on Coil, and Over-Coil cramp', () => {
    // 1. Seamless zero-lag hold: hold F through 115ms windup -> enters coil -> release -> fast Snap Slap hits!
    const sim = new GameSimulation(() => 0.2);
    sim.resetMatch({ targetScore: 5 }, 'left', true);
    sim.setAttackHold('left', true);
    expect(sim.submitAction('left', 'slap')).toBe(true);
    stepMs(sim, FRAME_DATA.SLAP_WINDUP_MS + 35);
    expect(sim.getHand('left').phase).toBe('coil');

    stepMs(sim, 250);
    sim.setAttackHold('left', false);
    expect(sim.releaseCoil('left')).toBe(true);
    expect(sim.getHand('left').isCoiledSnap).toBe(true);
    expect(sim.getHand('left').gleamMs).toBe(FRAME_DATA.GLEAM_DURATION_MS);
    stepMs(sim, COILED_SLAP_IMPACT_MS + 60);
    expect(sim.getSnapshot().scores.left).toBe(1);

    // 2. Dodging while attacker is Coiled triggers BAITED flinch lockout!
    const sim2 = new GameSimulation(() => 0.1);
    sim2.resetMatch({ targetScore: 5 }, 'left', true);
    expect(sim2.startCoil('left')).toBe(true);
    stepMs(sim2, 180);
    expect(sim2.submitAction('right', 'dodge')).toBe(true);
    expect(sim2.drainEvents().some((e) => e.type === 'BAITED')).toBe(true);
    expect(sim2.getHand('right').flinchMs).toBe(FRAME_DATA.BAITED_FLINCH_MS);

    // 3. Cancel coil straight into Fake
    expect(sim2.cancelCoilToFake('left')).toBe(true);
    expect(sim2.getHand('left').phase).toBe('fake_twitch');

    // 4. Holding coil past COIL_MAX_MS cramps & flips turn
    const sim3 = new GameSimulation(() => 0.1);
    sim3.resetMatch({ targetScore: 5 }, 'left', true);
    expect(sim3.startCoil('left')).toBe(true);
    stepMs(sim3, FRAME_DATA.COIL_MAX_MS + 60);
    expect(sim3.getTurn()).toBe('right');
    expect(sim3.drainEvents().some((e) => e.type === 'HESITATED' && e.reason === 'overcoil')).toBe(
      true,
    );
  });

  it('never registers a hit on Fake and enforces 3-fake fatigue cap', () => {
    const sim = new GameSimulation(() => 0.5);
    sim.resetMatch({ targetScore: 5 }, 'left', true);

    for (let i = 0; i < 3; i++) {
      expect(sim.submitAction('left', 'fake')).toBe(true);
      stepMs(sim, FRAME_DATA.FAKE_WINDUP_MS + FRAME_DATA.FAKE_TWITCH_MS + FRAME_DATA.FAKE_RETURN_MS + 30);
      expect(sim.getSnapshot().scores).toEqual({ left: 0, right: 0 });
      expect(sim.getTurn()).toBe('left');
    }

    expect(sim.submitAction('left', 'fake')).toBe(false);
    expect(sim.drainEvents().some((e) => e.type === 'FAKE_FATIGUE')).toBe(true);
  });

  it('triggers BAITED flinch lockout on Fake and allows guaranteed punish slap', () => {
    const sim = new GameSimulation(() => 0.0);
    sim.resetMatch({ targetScore: 5 }, 'left', true);
    sim.submitAction('left', 'fake');
    stepMs(sim, 80);
    expect(sim.submitAction('right', 'dodge')).toBe(true);
    expect(sim.drainEvents().some((e) => e.type === 'BAITED')).toBe(true);
    expect(sim.canAct('right', 'dodge')).toBe(false);

    stepMs(sim, FRAME_DATA.FAKE_WINDUP_MS + FRAME_DATA.FAKE_TWITCH_MS + FRAME_DATA.FAKE_RETURN_MS);
    expect(sim.submitAction('left', 'slap')).toBe(true);
    stepMs(sim, NORMAL_SLAP_IMPACT_MS + 80);
    expect(sim.getSnapshot().scores.left).toBe(1);
    expect(sim.getHand('right').stingLevel).toBe(1);
  });

  it('grants Perfect Dodge -> 0ms cooldown + 3.5s Enraged -> Counter-Smack + expiry', () => {
    const sim = new GameSimulation(() => 0.5);
    sim.resetMatch({ targetScore: 5, counterDoublePoints: true }, 'left', true);
    sim.submitAction('left', 'slap');
    // Final 105ms Perfect Dodge window out of 315ms Quick Slap -> 240ms elapsed (75ms remaining)
    stepMs(sim, 240);
    expect(sim.submitAction('right', 'dodge')).toBe(true);

    expect(sim.drainEvents().some((e) => e.type === 'PERFECT_DODGE')).toBe(true);
    expect(sim.getHand('right').cooldownMs).toBe(0);
    expect(sim.getHand('right').enragedMs).toBe(FRAME_DATA.ENRAGED_DURATION_MS);
    expect(sim.getTurn()).toBe('right');

    stepMs(sim, FRAME_DATA.DODGE_EVADE_MS + FRAME_DATA.DODGE_RETURN_MS + 30);
    expect(sim.submitAction('right', 'slap')).toBe(true);
    stepMs(sim, 280);
    expect(sim.drainEvents().some((e) => e.type === 'COUNTER_SMACK')).toBe(true);
    expect(sim.getSnapshot().scores.right).toBe(2);
    expect(sim.getHand('right').enragedMs).toBe(0);

    // Enraged cleanly expires if unused
    sim.resetMatch({ targetScore: 5 }, 'left', true);
    sim.submitAction('left', 'slap');
    stepMs(sim, 240);
    sim.submitAction('right', 'dodge');
    stepMs(sim, FRAME_DATA.ENRAGED_DURATION_MS + 100);
    expect(sim.getHand('right').enragedMs).toBe(0);
  });

  it('supports Butterfingers (-1, min 0) and Tension Clock hesitation flip', () => {
    const sim = new GameSimulation(() => 0.5);
    sim.resetMatch({ targetScore: 5, butterfingers: true }, 'left', true);
    sim.submitAction('left', 'slap');
    stepMs(sim, NORMAL_SLAP_IMPACT_MS + 100);
    expect(sim.getSnapshot().scores.left).toBe(1);

    stepMs(sim, 600);
    sim.submitAction('left', 'slap');
    stepMs(sim, 25);
    sim.submitAction('right', 'dodge');
    stepMs(sim, 500);
    expect(sim.getSnapshot().scores.left).toBe(0);
    expect(sim.drainEvents().some((e) => e.type === 'MISS' && e.butterfingers)).toBe(true);

    stepMs(sim, FRAME_DATA.TENSION_TOTAL_MS + 120);
    expect(sim.getTurn()).toBe('left');
    expect(sim.drainEvents().some((e) => e.type === 'HESITATED')).toBe(true);
  });

  it('CpuBrain drives matches cleanly across Rookie, Brawler, and Boss tiers', () => {
    const makeRng = (seed: number) => {
      let s = seed;
      return () => {
        s = (s * 1664525 + 1013904223) >>> 0;
        return s / 0xffffffff;
      };
    };

    for (const tier of ['rookie', 'brawler', 'boss'] as const) {
      const sim = new GameSimulation(makeRng(1337));
      const cpuL = new CpuBrain('left', tier, makeRng(42));
      const cpuR = new CpuBrain('right', tier, makeRng(99));
      sim.resetMatch({ targetScore: 3 as 5 }, 'left', true);
      let ticks = 0;
      while (!sim.isGameOver() && ticks < 4500) {
        cpuL.update(sim, 16.67);
        cpuR.update(sim, 16.67);
        sim.step(16.67);
        ticks++;
      }
      expect(sim.isGameOver()).toBe(true);
      expect(sim.getSnapshot().winner).not.toBeNull();
    }
  });
});
