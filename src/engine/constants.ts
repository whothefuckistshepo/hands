export const FIXED_STEP_MS = 1000 / 60;

/**
 * Tuned fighting-game frame data (in milliseconds).
 * First 120ms of SLAP and FAKE share an identical pullback so defenders must read the twitch!
 */
export const FRAME_DATA = {
  // Normal slap: 160ms pullback + 130ms lunge -> impact at 260ms (~reactable)
  // Note: SLAP_IMPACT_MS is measured from start of action to collision peak.
  SLAP_WINDUP_MS: 160,
  SLAP_LUNGE_MS: 100, // 160 + 100 = 260ms total to impact!
  SLAP_PEAK_MS: 35,
  SLAP_RECOIL_MS: 220,

  // Enraged Counter-Smack: 1.35x faster & fiercer!
  ENRAGED_WINDUP_MS: 110,
  ENRAGED_LUNGE_MS: 82, // 110 + 82 = 192ms total (~1.35x speed)
  ENRAGED_PEAK_MS: 35,
  ENRAGED_RECOIL_MS: 170,

  // Fake: identical first 120ms pullback, then short jitter twitch & snap back
  FAKE_WINDUP_MS: 120,
  FAKE_TWITCH_MS: 80,
  FAKE_RETURN_MS: 110,
  FAKE_REACH_NORM: 0.4,
  MAX_CONSECUTIVE_FAKES: 3,

  // Dodge: symmetric left & right!
  DODGE_STARTUP_MS: 15,
  DODGE_EVADE_MS: 190,
  DODGE_RETURN_MS: 130,
  DODGE_COOLDOWN_MS: 520,
  DODGE_ROTATION_DEG: 35,

  // Perfect Dodge (Just Defend) window: final 115ms before slap impact
  PERFECT_DODGE_WINDOW_MS: 115,
  PERFECT_DODGE_GRACE_AFTER_MS: 15,
  ENRAGED_DURATION_MS: 3500,

  // Punish & Recovery
  BAITED_FLINCH_MS: 680,
  STUN_ON_HIT_MS: 420,
  WRIST_SHAKE_MS: 320,

  // Tension shot clock (prevents stalling in PvP & builds rhythm)
  TENSION_GRACE_MS: 1500,
  TENSION_TOTAL_MS: 4500,

  // Online timing tolerances
  ONLINE_LEADIN_CAP_MS: 55,
  ONLINE_IMPACT_GRACE_MS: 25,
  ONLINE_TIMEOUT_BUFFER_MS: 140,
} as const;

/** Normalized hand reach/retreat geometry (symmetric for both hands). */
export const MOTION_NORMS = {
  WINDUP_BACK: -0.19,
  SLAP_REACH: 0.94,
  FAKE_REACH: 0.39,
  DODGE_BACK: -0.78,
} as const;

/** Original Unity GameManager Inspector palette tokens + poster accents. */
export const COLORS = {
  defaultStatus: '#46FF63',
  scoreSlam: '#FFCC33',
  perfectDodge: '#22D3EE',
  perfectDodgeOutline: '#221EF2',
  baited: '#FF00FF',
  shutdown: '#FF4400',
  matchPoint: '#FF7F00',
  suddenDeath: '#DC143B',
  counterSmack: '#A855F7',
  counterSmackCore: '#8A2BE2',
  highStreak: '#00FA9A',
  wasted: '#9CA3AF',
  leftWin: '#FF0200',
  rightWin: '#0FC6FF',
  leftHitFlash: '#FF0200',
  rightHitFlash: '#0FC6FF',
  posterYellow: '#FFE629',
  posterRed: '#ED1C24',
  inkBlack: '#10131C',
  skyBlue: '#2FA7E0',
} as const;

export const NORMAL_SLAP_IMPACT_MS =
  FRAME_DATA.SLAP_WINDUP_MS + FRAME_DATA.SLAP_LUNGE_MS; // 260ms
export const ENRAGED_SLAP_IMPACT_MS =
  FRAME_DATA.ENRAGED_WINDUP_MS + FRAME_DATA.ENRAGED_LUNGE_MS; // 192ms
