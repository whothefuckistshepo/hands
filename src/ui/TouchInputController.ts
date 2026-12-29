import type { ActionType, GameMode, Side, SimulationSnapshot } from '../engine/types';

const STORAGE_HAPTICS_KEY = 'hands_haptics_enabled';

export interface GestureCallbacks {
  onAction: (side: Side, action: ActionType) => void;
  onCoilStart: (side: Side) => void;
  onCoilRelease: (side: Side) => void;
  onCoilCancelFake: (side: Side) => void;
}

/**
 * Pure tactile full-screen swipe & gesture engine for Mobile Landscape (zero bordered buttons!).
 *
 * When Attacking (forward = toward opponent):
 *   - Swipe forward (>=22px) -> Quick Slap immediately during drag!
 *   - Pull back & hold (>=18px) -> Coils hand live under thumb!
 *     - Flick forward or lift -> Fast Snap Slap!
 *     - Flick up/down (>=26px) -> Fake Cancel!
 *   - Quick swipe up/down (>=24px) -> Fake!
 *
 * When Defending:
 *   - Instant tap on your half of the screen OR pull back (>=14px) -> Instant Dodge (zero lift lag!).
 */
export class TouchInputController {
  private cuesEl = document.getElementById('gesture-cues')!;
  private hapticsEnabled = true;
  private canvas: HTMLCanvasElement;
  private cbs: GestureCallbacks;
  private getContext: () => { mode: GameMode; localSide: Side; turn: Side; active: boolean };

  private pointer: {
    id: number;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    isAttacker: boolean;
    side: Side;
    coiling: boolean;
    consumed: boolean;
  } | null = null;

  private learnedSlap = false;
  private learnedDodge = false;

  constructor(
    canvas: HTMLCanvasElement,
    cbs: GestureCallbacks,
    getContext: () => { mode: GameMode; localSide: Side; turn: Side; active: boolean },
  ) {
    this.canvas = canvas;
    this.cbs = cbs;
    this.getContext = getContext;

    try {
      this.hapticsEnabled = localStorage.getItem(STORAGE_HAPTICS_KEY) !== '0';
    } catch {
      this.hapticsEnabled = true;
    }

    this.bindCanvasGestures();
  }

  public isHapticsEnabled(): boolean {
    return this.hapticsEnabled;
  }

  public toggleHaptics(): boolean {
    this.hapticsEnabled = !this.hapticsEnabled;
    try {
      localStorage.setItem(STORAGE_HAPTICS_KEY, this.hapticsEnabled ? '1' : '0');
    } catch {
      // ignore
    }
    if (this.hapticsEnabled) this.vibrate([15]);
    return this.hapticsEnabled;
  }

  public vibrate(pattern: number[]): void {
    if (!this.hapticsEnabled) return;
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(pattern);
      } catch {
        // ignore
      }
    }
  }

  public tryLockLandscape(): void {
    try {
      const orient = screen.orientation as ScreenOrientation & {
        lock?: (type: string) => Promise<void>;
      };
      if (orient && typeof orient.lock === 'function') {
        void orient.lock('landscape').catch(() => {});
      }
    } catch {
      // Not supported on iOS Safari — rotate-guard handles portrait cleanly
    }
  }

  public updateGestureCues(snap: SimulationSnapshot, mode: GameMode, localSide: Side): void {
    const isTouch =
      typeof window !== 'undefined' &&
      (window.matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0);
    const shouldShow =
      isTouch &&
      snap.active &&
      !snap.gameOver &&
      (mode === 'solo' || mode === 'online') &&
      (!this.learnedSlap || !this.learnedDodge) &&
      snap.turnSeq <= 5;

    this.cuesEl.classList.toggle('hidden', !shouldShow);
    if (!shouldShow) return;

    const isAttacking = snap.turn === localSide;
    const isLeft = localSide === 'left';
    if (isAttacking) {
      this.cuesEl.textContent = isLeft
        ? 'SWIPE → SLAP  /  HOLD ← COIL  /  ↕ FAKE'
        : '← SWIPE SLAP  /  HOLD → COIL  /  ↕ FAKE';
    } else {
      this.cuesEl.textContent = isLeft
        ? '← SWIPE OR TAP TO DODGE'
        : 'SWIPE → OR TAP TO DODGE';
    }
  }

  public hideCues(): void {
    this.cuesEl.classList.add('hidden');
  }

  private bindCanvasGestures(): void {
    this.canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const ctx = this.getContext();
      if (!ctx.active || ctx.mode === 'local') return;
      if (this.pointer !== null) return;

      const isAttacker = ctx.turn === ctx.localSide;
      this.canvas.setPointerCapture?.(e.pointerId);

      // Zero-lag Defense: tapping your side of the screen immediately dodges!
      if (!isAttacker) {
        const rect = this.canvas.getBoundingClientRect();
        const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
        const onMyHalf = ctx.localSide === 'left' ? relX <= 0.62 : relX >= 0.38;
        if (onMyHalf) {
          this.learnedDodge = true;
          this.cbs.onAction(ctx.localSide, 'dodge');
          this.pointer = {
            id: e.pointerId,
            startX: e.clientX,
            startY: e.clientY,
            lastX: e.clientX,
            lastY: e.clientY,
            isAttacker: false,
            side: ctx.localSide,
            coiling: false,
            consumed: true,
          };
          return;
        }
      }

      this.pointer = {
        id: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        lastX: e.clientX,
        lastY: e.clientY,
        isAttacker,
        side: ctx.localSide,
        coiling: false,
        consumed: false,
      };
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.pointer || this.pointer.id !== e.pointerId || this.pointer.consumed) return;
      const p = this.pointer;
      const dx = e.clientX - p.startX;
      const dy = e.clientY - p.startY;
      const stepDx = e.clientX - p.lastX;
      const stepDy = e.clientY - p.lastY;
      p.lastX = e.clientX;
      p.lastY = e.clientY;

      const forwardSign = p.side === 'left' ? 1 : -1;
      const forwardDist = dx * forwardSign;

      if (!p.isAttacker) {
        // Pulling back anywhere on screen while defending -> instant Dodge!
        if (forwardDist <= -14) {
          p.consumed = true;
          this.learnedDodge = true;
          this.cbs.onAction(p.side, 'dodge');
        }
        return;
      }

      // --- ATTACKING SWIPE PHYSICS ---
      if (!p.coiling) {
        // 1. Forward flick (>=22px) -> Quick Slap immediately!
        if (forwardDist >= 22 && Math.abs(dx) >= Math.abs(dy) * 0.8) {
          p.consumed = true;
          this.learnedSlap = true;
          this.cbs.onAction(p.side, 'slap');
          return;
        }
        // 2. Pull back (>=18px) -> Physically Coil the hand!
        if (forwardDist <= -18 && Math.abs(dx) >= Math.abs(dy) * 0.8) {
          p.coiling = true;
          this.vibrate([10]);
          this.cbs.onCoilStart(p.side);
          return;
        }
        // 3. Crisp vertical flick (>=24px) -> Fake!
        if (Math.abs(dy) >= 24 && Math.abs(dy) > Math.abs(dx) * 1.1) {
          p.consumed = true;
          this.cbs.onAction(p.side, 'fake');
        }
      } else {
        // Currently Coiling:
        // Flick up/down while coiled -> Cancel straight into Fake!
        if (Math.abs(dy) >= 34 || Math.abs(stepDy) >= 16) {
          p.consumed = true;
          p.coiling = false;
          this.cbs.onCoilCancelFake(p.side);
          return;
        }
        // Whip forward while coiled -> Snap Slap immediately!
        if (forwardDist >= 10 || stepDx * forwardSign >= 16) {
          p.consumed = true;
          p.coiling = false;
          this.learnedSlap = true;
          this.cbs.onCoilRelease(p.side);
        }
      }
    });

    const finishPointer = (e: PointerEvent) => {
      if (!this.pointer || this.pointer.id !== e.pointerId) return;
      const p = this.pointer;
      this.pointer = null;

      if (p.consumed) return;
      const ctx = this.getContext();
      if (!ctx.active) return;

      if (p.coiling) {
        // Releasing a coiled pull snaps the slap!
        this.learnedSlap = true;
        this.cbs.onCoilRelease(p.side);
      } else if (!p.isAttacker) {
        // Tap anywhere while defending -> Dodge
        this.learnedDodge = true;
        this.cbs.onAction(p.side, 'dodge');
      }
    };

    this.canvas.addEventListener('pointerup', finishPointer);
    this.canvas.addEventListener('pointercancel', finishPointer);
  }
}
