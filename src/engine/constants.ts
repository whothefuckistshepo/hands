export const FIXED_STEP_MS = 1000 / 60;

/**
 * Tuned 2-layer fighting-game frame data (in milliseconds).
 *
 * Layer 1 (0–115ms): Identical pullback gather for Quick Slap & Fake (catches panic dodges).
 * Layer 2 (115–315ms): Quick Slap commits with horizontal stretch + white pixel fingertip gleam
 *                      giving a fair 200ms human visual read window.
 * Coil & Snap: Holding attack draws the hand back & trembles (up to 1100ms). Releasing fires
 *              an immediate 215ms Snap Slap with zero extra gather, breaking defensive turtles!
 */
export const FRAME_DATA = {
  // Quick Slap: 115ms shared gather + 200ms committed lunge = 315ms total
  SLAP_WINDUP_MS: 115,
  SLAP_LUNGE_MS: 200,
  SLAP_PEAK_MS: 35,
  SLAP_RECOIL_MS: 220,

  // Coiled Snap Slap: launches directly from coiled pullback (215ms normal / 175ms enraged)
  COILED_SNAP_LUNGE_MS: 215,
  ENRAGED_COILED_LUNGE_MS: 175,
  COIL_MAX_MS: 1100,

  // Enraged Quick Counter-Smack: 1.34x faster & fiercer
  ENRAGED_WINDUP_MS: 90,
  ENRAGED_LUNGE_MS: 145, // 235ms total
  ENRAGED_PEAK_MS: 35,
  ENRAGED_RECOIL_MS: 175,

  // Fake: identical 115ms gather, then stiff upward tilt-twitch (no fingertip gleam)
  FAKE_WINDUP_MS: 115,
  FAKE_TWITCH_MS: 85,
  FAKE_RETURN_MS: 110,
  MAX_CONSECUTIVE_FAKES: 3,

  // Dodge: symmetric left & right
  DODGE_STARTUP_MS: 15,
  DODGE_EVADE_MS: 200,
  DODGE_RETURN_MS: 130,
  DODGE_COOLDOWN_MS: 520,
  DODGE_ROTATION_DEG: 35,

  // Perfect Dodge (Just Defend): final 105ms before slap impact
  PERFECT_DODGE_WINDOW_MS: 105,
  PERFECT_DODGE_GRACE_AFTER_MS: 15,
  ENRAGED_DURATION_MS: 3500,

  // Punish & Recovery
  BAITED_FLINCH_MS: 650,
  STUN_ON_HIT_MS: 420,
  WRIST_SHAKE_MS: 320,
  GLEAM_DURATION_MS: 135,
  READY_GLINT_MS: 160,

  // Diegetic Tension Clock (quiet 3px bottom bar after 2.0s idle -> 4.5s flip)
  TENSION_GRACE_MS: 2000,
  TENSION_TOTAL_MS: 4500,

  // Online timing tolerances
  ONLINE_LEADIN_CAP_MS: 55,
  ONLINE_IMPACT_GRACE_MS: 25,
  ONLINE_TIMEOUT_BUFFER_MS: 145,
} as const;

/** Normalized symmetric hand travel along the clash axis. */
export const MOTION_NORMS = {
  WINDUP_BACK: -0.18,
  COIL_BACK: -0.38,
  SLAP_REACH: 0.94,
  FAKE_REACH: 0.34,
  DODGE_BACK: -0.78,
} as const;

/** Exact original Unity GameManager Inspector palette tokens. */
export const COLORS = {
  defaultStatus: '#46FF63',
  scoreSlam: '#FFCC33',
  perfectDodge: '#22D3EE',
  perfectDodgeDeep: '#221EF2',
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
  FRAME_DATA.SLAP_WINDUP_MS + FRAME_DATA.SLAP_LUNGE_MS; // 315ms
export const ENRAGED_SLAP_IMPACT_MS =
  FRAME_DATA.ENRAGED_WINDUP_MS + FRAME_DATA.ENRAGED_LUNGE_MS; // 235ms
export const COILED_SLAP_IMPACT_MS = FRAME_DATA.COILED_SNAP_LUNGE_MS; // 215ms
export const ENRAGED_COILED_IMPACT_MS = FRAME_DATA.ENRAGED_COILED_LUNGE_MS; // 175ms
