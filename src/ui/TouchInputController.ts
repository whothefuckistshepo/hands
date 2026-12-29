import { FRAME_DATA } from '../engine/constants';
import type { ActionType, GameMode, Side, SimulationSnapshot } from '../engine/types';

const STORAGE_HAPTICS_KEY = 'hands_haptics_enabled';

/**
 * Multi-touch PointerEvent controller supporting:
 * - Context-aware single-player/online thumb deck (SLAP+FAKE when attacking, giant DODGE when defending)
 * - Simultaneous 180° Tabletop 2P multi-touch pads
 * - Direct canvas swipe gestures (swipe forward = Slap, quick tap/flick = Fake, swipe back = Dodge)
 * - Toggleable haptic vibration feedback
 */
export class TouchInputController {
  private deck = document.getElementById('thumb-deck')!;
  private attackRow = document.getElementById('deck-attack-row')!;
  private defendRow = document.getElementById('deck-defend-row')!;
  private btnSlap = document.getElementById('btn-slap') as HTMLButtonElement;
  private btnFake = document.getElementById('btn-fake') as HTMLButtonElement;
  private btnDodge = document.getElementById('btn-dodge') as HTMLButtonElement;
  private hintSlap = document.getElementById('hint-slap')!;
  private hintFake = document.getElementById('hint-fake')!;
  private hintDodge = document.getElementById('hint-dodge')!;
  private dodgeCdFill = document.getElementById('dodge-cd-fill')!;

  private hapticsEnabled = true;
  private canvas: HTMLCanvasElement;
  private onAction: (side: Side, action: ActionType) => void;
  private getContext: () => { mode: GameMode; localSide: Side; turn: Side; active: boolean };

  // Canvas swipe tracking
  private activeSwipe: { id: number; x: number; y: number; t: number } | null = null;

  constructor(
    canvas: HTMLCanvasElement,
    onAction: (side: Side, action: ActionType) => void,
    getContext: () => { mode: GameMode; localSide: Side; turn: Side; active: boolean },
  ) {
    this.canvas = canvas;
    this.onAction = onAction;
    this.getContext = getContext;

    try {
      this.hapticsEnabled = localStorage.getItem(STORAGE_HAPTICS_KEY) !== '0';
    } catch {
      this.hapticsEnabled = true;
    }

    this.bindDeckButtons();
    this.bindTabletopButtons();
    this.bindCanvasSwipes();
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

  public updateDeck(snap: SimulationSnapshot, mode: GameMode, localSide: Side): void {
    const showDeck = snap.active && !snap.gameOver && (mode === 'solo' || mode === 'online');
    this.deck.classList.toggle('hidden', !showDeck);
    if (!showDeck) return;

    const h = localSide === 'left' ? snap.left : snap.right;
    const isAttacking = snap.turn === localSide;

    this.attackRow.classList.toggle('hidden', !isAttacking);
    this.defendRow.classList.toggle('hidden', isAttacking);

    const keySet =
      localSide === 'left'
        ? { slap: 'F', dodge: 'D', fake: 'S' }
        : { slap: 'J', dodge: 'K', fake: 'L' };
    const fakesLeft = Math.max(0, FRAME_DATA.MAX_CONSECUTIVE_FAKES - h.consecutiveFakes);
    this.hintSlap.textContent = h.enragedMs > 0 ? `${keySet.slap} · COUNTER!` : keySet.slap;
    this.hintFake.textContent = `${keySet.fake} · ${fakesLeft} LEFT`;
    this.hintDodge.textContent = h.flinchMs > 0 ? 'BAITED!' : h.cooldownMs > 0 ? 'RECOVERING...' : keySet.dodge;

    const busy = h.phase !== 'idle' || h.stunMs > 0 || h.flinchMs > 0;
    this.btnSlap.disabled = !isAttacking || busy;
    this.btnFake.disabled = !isAttacking || busy || fakesLeft === 0;
    this.btnDodge.disabled = isAttacking || busy || h.cooldownMs > 0;

    // Live cooldown sweep bar on Dodge button
    if (h.cooldownMs > 0) {
      const pct = Math.min(100, (h.cooldownMs / FRAME_DATA.DODGE_COOLDOWN_MS) * 100);
      this.dodgeCdFill.style.width = `${pct}%`;
    } else if (h.flinchMs > 0) {
      const pct = Math.min(100, (h.flinchMs / FRAME_DATA.BAITED_FLINCH_MS) * 100);
      this.dodgeCdFill.style.width = `${pct}%`;
    } else {
      this.dodgeCdFill.style.width = '0%';
    }
  }

  public hideDeck(): void {
    this.deck.classList.add('hidden');
  }

  private bindDeckButtons(): void {
    const bind = (el: HTMLButtonElement, action: ActionType) => {
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        el.classList.add('is-pressed');
        const ctx = this.getContext();
        if (!ctx.active) return;
        this.onAction(ctx.localSide, action);
      });
      const release = () => el.classList.remove('is-pressed');
      el.addEventListener('pointerup', release);
      el.addEventListener('pointercancel', release);
      el.addEventListener('pointerleave', release);
    };

    bind(this.btnSlap, 'slap');
    bind(this.btnFake, 'fake');
    bind(this.btnDodge, 'dodge');
  }

  private bindTabletopButtons(): void {
    const buttons = document.querySelectorAll<HTMLButtonElement>('[data-tt-side]');
    buttons.forEach((btn) => {
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        btn.classList.add('is-pressed');
        const side = btn.dataset.ttSide as Side;
        const action = btn.dataset.ttAction as ActionType;
        this.onAction(side, action);
      });
      const release = () => btn.classList.remove('is-pressed');
      btn.addEventListener('pointerup', release);
      btn.addEventListener('pointercancel', release);
      btn.addEventListener('pointerleave', release);
    });
  }

  private bindCanvasSwipes(): void {
    this.canvas.addEventListener('pointerdown', (e) => {
      const ctx = this.getContext();
      if (!ctx.active || (ctx.mode !== 'solo' && ctx.mode !== 'online')) return;
      this.activeSwipe = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now() };
    });

    this.canvas.addEventListener('pointerup', (e) => {
      if (!this.activeSwipe || this.activeSwipe.id !== e.pointerId) return;
      const dx = e.clientX - this.activeSwipe.x;
      const dy = e.clientY - this.activeSwipe.y;
      const dt = performance.now() - this.activeSwipe.t;
      this.activeSwipe = null;

      const ctx = this.getContext();
      if (!ctx.active || (ctx.mode !== 'solo' && ctx.mode !== 'online')) return;

      const dist = Math.hypot(dx, dy);
      const isAttacker = ctx.turn === ctx.localSide;
      const forwardSign = ctx.localSide === 'left' ? 1 : -1;

      if (dist > 34) {
        if (dx * forwardSign > 18 && isAttacker) {
          this.onAction(ctx.localSide, 'slap');
        } else if (dx * forwardSign < -18 && !isAttacker) {
          this.onAction(ctx.localSide, 'dodge');
        } else if (Math.abs(dy) > 30 && isAttacker) {
          this.onAction(ctx.localSide, 'fake');
        }
      } else if (dt < 220 && isAttacker) {
        // Quick tap on canvas triggers Slap for instant arcade feel
        this.onAction(ctx.localSide, 'slap');
      }
    });

    this.canvas.addEventListener('pointercancel', () => {
      this.activeSwipe = null;
    });
  }
}
