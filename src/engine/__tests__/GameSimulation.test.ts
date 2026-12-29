import { describe, expect, it } from 'vitest';
import { FRAME_DATA, MOTION_NORMS, NORMAL_SLAP_IMPACT_MS } from '../constants';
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

describe('GameSimulation — Unity bug regressions & fighting-game design', () => {
  it('fixes Left dodge bug: both Left and Right hands dodge symmetrically', () => {
    const simLeft = new GameSimulation(() => 0.1);
    simLeft.resetMatch({ targetScore: 5 }, 'right', true);
    expect(simLeft.submitAction('left', 'dodge')).toBe(true);
    // Avoid BAITED only checking dodge motion via slapping first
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
    stepMs(sim, 30);
    expect(sim.submitAction('right', 'dodge')).toBe(true);
    stepMs(sim, FRAME_DATA.DODGE_EVADE_MS + FRAME_DATA.DODGE_RETURN_MS + 40);
    expect(sim.getHand('right').cooldownMs).toBeGreaterThan(300);
    // Turn swapped to right after miss, verify cooldown still blocks on defender side
    const sim2 = new GameSimulation(() => 0.2);
    sim2.resetMatch({ targetScore: 5 }, 'left', true);
    sim2.submitAction('left', 'slap');
    stepMs(sim2, 20);
    sim2.submitAction('right', 'dodge');
    // Force turn stays left by checking cooldownMs directly after return completes
    stepMs(sim2, FRAME_DATA.DODGE_EVADE_MS + FRAME_DATA.DODGE_RETURN_MS + 50);
    expect(sim2.getHand('right').cooldownMs).toBeGreaterThan(400);
    expect(sim2.getHand('right').cooldownMs).toBeLessThanOrEqual(FRAME_DATA.DODGE_COOLDOWN_MS);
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

    // 4th fake must be rejected with FAKE_FATIGUE
    expect(sim.submitAction('left', 'fake')).toBe(false);
    const events = sim.drainEvents();
    expect(events.some((e) => e.type === 'FAKE_FATIGUE')).toBe(true);
  });

  it('triggers BAITED flinch lockout when dodging during Fake, allowing guaranteed punish slap', () => {
    const sim = new GameSimulation(() => 0.0);
    sim.resetMatch({ targetScore: 5 }, 'left', true);
    sim.submitAction('left', 'fake');
    stepMs(sim, 80);
    expect(sim.submitAction('right', 'dodge')).toBe(true);

    const baitEvents = sim.drainEvents();
    expect(baitEvents.some((e) => e.type === 'BAITED')).toBe(true);
    expect(sim.getHand('right').flinchMs).toBe(FRAME_DATA.BAITED_FLINCH_MS);
    expect(sim.canAct('right', 'dodge')).toBe(false);

    // Wait for fake to return, then slap immediately into the flinch lockout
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
    // Step into the final 115ms Perfect Dodge window (e.g., 190ms elapsed out of 260ms)
    stepMs(sim, 190);
    expect(sim.submitAction('right', 'dodge')).toBe(true);

    const evs = sim.drainEvents();
    expect(evs.some((e) => e.type === 'PERFECT_DODGE')).toBe(true);
    expect(sim.getHand('right').cooldownMs).toBe(0);
    expect(sim.getHand('right').enragedMs).toBe(FRAME_DATA.ENRAGED_DURATION_MS);
    expect(sim.getTurn()).toBe('right');

    // Wait for dodge return & unleash Enraged Counter-Smack!
    stepMs(sim, FRAME_DATA.DODGE_EVADE_MS + FRAME_DATA.DODGE_RETURN_MS + 30);
    expect(sim.submitAction('right', 'slap')).toBe(true);
    stepMs(sim, 260);
    const hitEvs = sim.drainEvents();
    expect(hitEvs.some((e) => e.type === 'COUNTER_SMACK')).toBe(true);
    expect(sim.getSnapshot().scores.right).toBe(2);
    expect(sim.getHand('right').enragedMs).toBe(0);

    // Verify Enraged timer cleanly expires when unused (fixes dead Unity countdown bug!)
    sim.resetMatch({ targetScore: 5 }, 'left', true);
    sim.submitAction('left', 'slap');
    stepMs(sim, 190);
    sim.submitAction('right', 'dodge');
    stepMs(sim, FRAME_DATA.ENRAGED_DURATION_MS + 100);
    expect(sim.getHand('right').enragedMs).toBe(0);
  });

  it('supports Butterfingers (-1, min 0) modifier and Tension Clock hesitation flip', () => {
    const sim = new GameSimulation(() => 0.5);
    sim.resetMatch({ targetScore: 5, butterfingers: true }, 'left', true);
    // Score once first
    sim.submitAction('left', 'slap');
    stepMs(sim, 360);
    expect(sim.getSnapshot().scores.left).toBe(1);

    // Wait for recoil + idle then slap & get dodged cleanly
    stepMs(sim, 600);
    sim.submitAction('left', 'slap');
    stepMs(sim, 25);
    sim.submitAction('right', 'dodge');
    stepMs(sim, 450);
    expect(sim.getSnapshot().scores.left).toBe(0);
    expect(sim.drainEvents().some((e) => e.type === 'MISS' && e.butterfingers)).toBe(true);

    // Tension Clock expiration flips turn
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
      while (!sim.isGameOver() && ticks < 4000) {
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
