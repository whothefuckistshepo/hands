export type Side = 'left' | 'right';
export type ActionType = 'slap' | 'fake' | 'dodge';
export type GameMode = 'solo' | 'local' | 'online';
export type AiTier = 'rookie' | 'brawler' | 'boss';

export type HandPhase =
  | 'idle'
  | 'windup'
  | 'coil'
  | 'slap_lunge'
  | 'slap_peak'
  | 'recoil'
  | 'fake_twitch'
  | 'fake_return'
  | 'dodge_out'
  | 'dodge_return'
  | 'stunned'
  | 'flinch';

export interface RulesetConfig {
  targetScore: 5 | 7 | 1;
  butterfingers: boolean;
  counterDoublePoints: boolean;
}

export const DEFAULT_RULESET: RulesetConfig = {
  targetScore: 5,
  butterfingers: false,
  counterDoublePoints: false,
};

export interface HandState {
  side: Side;
  phase: HandPhase;
  phaseMs: number;
  phaseDurationMs: number;
  /** Signed displacement along the clash axis: +toward center, -away from center. */
  xOffset: number;
  /** Visual tilt in degrees. */
  rotationDeg: number;
  scaleX: number;
  scaleY: number;
  /** Smooth diegetic posture blend: 1 = active attacker stance, 0 = calm defender stance. */
  stanceMix: number;
  /** Active offensive state: only true during lethal slap lunge/peak. */
  isLethal: boolean;
  /** True while defender is inside active evade frames. */
  isEvading: boolean;
  /** True while the current slap/windup/coil is an enraged Counter-Smack. */
  isCounterAttack: boolean;
  /** True if current slap launched from a coiled hold. */
  isCoiledSnap: boolean;
  /** True if current windup belongs to a Fake (hidden visually during first 115ms). */
  windupIsFake: boolean;
  /** Elapsed ms spent coiled back waiting to snap. */
  coilMs: number;
  /** Remaining ms of crisp white pixel fingertip commitment gleam. */
  gleamMs: number;
  /** Brief white pixel glint when dodge cooldown finishes. */
  readyGlintMs: number;
  /** Remaining dodge cooldown (ms). */
  cooldownMs: number;
  /** Remaining flinch stagger lockout from getting baited (ms). */
  flinchMs: number;
  /** Remaining hit stun (ms). */
  stunMs: number;
  /** Remaining Enraged Counter-Smack aura timer (ms). */
  enragedMs: number;
  /** Cumulative hit wear (0..5) driving progressive Red Hands crimson flush. */
  stingLevel: number;
  /** Number of consecutive fakes used on the current turn. */
  consecutiveFakes: number;
  /** Wrist shake timer (ms) on taking a slap. */
  wristShakeMs: number;
  /** True if defender already resolved this slap with a dodge/perfect dodge. */
  dodgeResolvedCurrentSlap: boolean;
  /** True if attacker already resolved contact/miss on this slap. */
  attackResolved: boolean;
}

export interface SideStats {
  hits: number;
  counterSmacks: number;
  perfectDodges: number;
  baits: number;
  misses: number;
  maxStreak: number;
  reactionSamplesMs: number[];
}

export interface MatchStats {
  left: SideStats;
  right: SideStats;
}

export type GameEvent =
  | { type: 'MATCH_START'; attacker: Side; ruleset: RulesetConfig }
  | { type: 'COIL_START'; side: Side; turnSeq: number }
  | { type: 'SLAP_START'; side: Side; enraged: boolean; coiled: boolean; turnSeq: number }
  | { type: 'SLAP_COMMIT'; side: Side; enraged: boolean; coiled: boolean }
  | { type: 'FAKE_START'; side: Side; fakeCount: number; turnSeq: number }
  | { type: 'FAKE_FATIGUE'; side: Side }
  | { type: 'DODGE_START'; side: Side }
  | {
      type: 'HIT';
      attacker: Side;
      defender: Side;
      points: number;
      scores: { left: number; right: number };
      streak: number;
      isCounter: false;
      callout: string;
      calloutColor: string;
    }
  | {
      type: 'COUNTER_SMACK';
      attacker: Side;
      defender: Side;
      points: number;
      scores: { left: number; right: number };
      streak: number;
      callout: string;
      calloutColor: string;
    }
  | {
      type: 'MISS';
      attacker: Side;
      defender: Side;
      butterfingers: boolean;
      wastedEnrage: boolean;
      scores: { left: number; right: number };
      nextTurn: Side;
      callout: string;
      calloutColor: string;
    }
  | {
      type: 'PERFECT_DODGE';
      dodger: Side;
      attacker: Side;
      enragedMs: number;
      nextTurn: Side;
      reactionMs?: number;
      callout: string;
      calloutColor: string;
    }
  | {
      type: 'BAITED';
      attacker: Side;
      defender: Side;
      flinchMs: number;
      callout: string;
      calloutColor: string;
    }
  | {
      type: 'HESITATED';
      side: Side;
      nextTurn: Side;
      reason: 'idle' | 'overcoil';
      callout: string;
      calloutColor: string;
    }
  | {
      type: 'SHUTDOWN';
      attacker: Side;
      brokenStreak: number;
    }
  | {
      type: 'MATCH_POINT';
      side: Side;
    }
  | {
      type: 'SUDDEN_DEATH';
    }
  | {
      type: 'MATCH_END';
      winner: Side;
      scores: { left: number; right: number };
      stats: MatchStats;
    };

export interface OnlineOutcomePayload {
  turnSeq: number;
  outcome:
    | 'HIT'
    | 'COUNTER_SMACK'
    | 'MISS'
    | 'PERFECT_DODGE'
    | 'BAITED'
    | 'HESITATED';
  attacker: Side;
  defender: Side;
  scores: { left: number; right: number };
  streak: number;
  lastWinner: Side | null;
  nextTurn: Side;
  stingLevels: { left: number; right: number };
  enragedMs: { left: number; right: number };
  cooldownMs: { left: number; right: number };
  flinchMs: { left: number; right: number };
  winner: Side | null;
  points?: number;
  reactionMs?: number;
  butterfingers?: boolean;
  wastedEnrage?: boolean;
  baitWord?: 'BAITED!' | 'PSYCH!';
  hesitateReason?: 'idle' | 'overcoil';
}

export interface SimulationSnapshot {
  timeMs: number;
  turn: Side;
  turnSeq: number;
  scores: { left: number; right: number };
  streak: number;
  lastWinner: Side | null;
  gameOver: boolean;
  winner: Side | null;
  tensionMs: number;
  ruleset: RulesetConfig;
  left: HandState;
  right: HandState;
  stats: MatchStats;
  /** True when the current attacker has an active slap (not yet resolved). */
  slapInFlight: boolean;
  slapElapsedMs: number;
  slapImpactMs: number;
  /** True while a match is actively accepting player inputs. */
  active: boolean;
  isMatchPoint: boolean;
  isSuddenDeath: boolean;
}
