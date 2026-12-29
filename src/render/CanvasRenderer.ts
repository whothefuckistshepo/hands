import { COLORS, FRAME_DATA } from '../engine/constants';
import type { HandState, SimulationSnapshot } from '../engine/types';
import type { LoadedAssets } from './AssetLoader';
import type { VfxSystem } from './VfxSystem';

export interface ArenaLayout {
  width: number;
  height: number;
  vertical: boolean;
  centerX: number;
  centerY: number;
  handDrawSize: number;
  restDist: number;
  leftRest: { x: number; y: number };
  rightRest: { x: number; y: number };
}

/**
 * High-DPI HTML5 Canvas renderer preserving the original pixel-art sky & dual-layer hands,
 * plus progressive Red Hands crimson flush, diegetic clocks/rings, and 180° Tabletop layout.
 */
export class CanvasRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private assets: LoadedAssets;
  private vfx: VfxSystem;

  private width = 1;
  private height = 1;
  private dpr = 1;
  private skyScrollX = 0;
  private trailTimer = 0;
  private verticalMode = false;

  // Offscreen buffer for clean alpha-masked hand tinting (Red Hands sting, Enrage, Flinch)
  private tintCanvas: HTMLCanvasElement;
  private tintCtx: CanvasRenderingContext2D;

  constructor(canvas: HTMLCanvasElement, assets: LoadedAssets, vfx: VfxSystem) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D Canvas context unavailable');
    this.ctx = ctx;
    this.assets = assets;
    this.vfx = vfx;

    this.tintCanvas = document.createElement('canvas');
    this.tintCanvas.width = 512;
    this.tintCanvas.height = 512;
    const tCtx = this.tintCanvas.getContext('2d');
    if (!tCtx) throw new Error('Offscreen tint context unavailable');
    this.tintCtx = tCtx;

    this.resize();
  }

  public setAssets(assets: LoadedAssets): void {
    this.assets = assets;
  }

  public setVerticalMode(vertical: boolean): void {
    this.verticalMode = vertical;
  }

  public resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    this.width = Math.max(1, Math.round(rect.width));
    this.height = Math.max(1, Math.round(rect.height));
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
  }

  public getLayout(): ArenaLayout {
    const w = this.width;
    const h = this.height;
    const cx = w * 0.5;
    const cy = h * 0.5;

    if (this.verticalMode) {
      const span = Math.min(h * 0.175, w * 0.36);
      const handDrawSize = Math.max(120, Math.min(w * 0.42, h * 0.21, 215));
      return {
        width: w,
        height: h,
        vertical: true,
        centerX: cx,
        centerY: cy + 16,
        handDrawSize,
        restDist: span,
        // Tabletop: Left (P1) is at BOTTOM facing UP, Right (P2) is at TOP facing DOWN (180°)
        leftRest: { x: cx, y: cy + 16 + span },
        rightRest: { x: cx, y: cy + 16 - span },
      };
    }

    const compact = w < 640;
    const handDrawSize = compact
      ? Math.max(115, Math.min(w * 0.36, h * 0.42, 205))
      : Math.max(190, Math.min(w * 0.28, h * 0.56, 360));
    const restDist = compact
      ? Math.min(w * 0.255, handDrawSize * 0.9)
      : Math.min(w * 0.27, handDrawSize * 0.98);

    return {
      width: w,
      height: h,
      vertical: false,
      centerX: cx,
      centerY: cy + (compact ? 10 : 22),
      handDrawSize,
      restDist,
      leftRest: { x: cx - restDist, y: cy + (compact ? 10 : 22) },
      rightRest: { x: cx + restDist, y: cy + (compact ? 10 : 22) },
    };
  }

  public getHandScreenPos(hand: HandState, layout: ArenaLayout, timeMs: number): { x: number; y: number } {
    const rest = hand.side === 'left' ? layout.leftRest : layout.rightRest;
    const bobAmp = hand.phase === 'idle' ? 6 : 0;
    const bob = Math.sin(timeMs * 0.004 + (hand.side === 'left' ? 0 : Math.PI * 0.7)) * bobAmp;
    const travel = hand.xOffset * (layout.restDist * 0.76);

    if (layout.vertical) {
      const dirY = hand.side === 'left' ? -1 : 1;
      return { x: rest.x + bob * 0.45, y: rest.y + travel * dirY };
    }

    const dirX = hand.side === 'left' ? 1 : -1;
    return { x: rest.x + travel * dirX, y: rest.y + bob };
  }

  public render(snap: SimulationSnapshot, dtMs: number): void {
    const ctx = this.ctx;
    const layout = this.getLayout();

    // Gentle cloud drift — faster on Sudden Death / Match Point!
    const driftSpeed = snap.isSuddenDeath ? 0.045 : snap.isMatchPoint ? 0.028 : 0.014;
    this.skyScrollX += dtMs * driftSpeed;

    // Emit ambient sting steam on bruised hands
    const lPos = this.getHandScreenPos(snap.left, layout, snap.timeMs);
    const rPos = this.getHandScreenPos(snap.right, layout, snap.timeMs);
    if (snap.left.stingLevel >= 2 && snap.active) {
      this.vfx.spawnStingSteam(lPos.x, lPos.y, snap.left.stingLevel);
    }
    if (snap.right.stingLevel >= 2 && snap.active) {
      this.vfx.spawnStingSteam(rPos.x, rPos.y, snap.right.stingLevel);
    }

    // Emit lunge afterimages during slap / counter-smack
    this.trailTimer += dtMs;
    if (this.trailTimer >= 26) {
      this.trailTimer = 0;
      for (const h of [snap.left, snap.right]) {
        if (h.phase === 'slap_lunge' || h.phase === 'slap_peak') {
          const pos = this.getHandScreenPos(h, layout, snap.timeMs);
          this.vfx.pushAfterimage({
            side: h.side,
            x: pos.x,
            y: pos.y,
            rotationRad: this.computeRotationRad(h, layout),
            scaleX: h.scaleX,
            scaleY: h.scaleY,
            tint: h.isCounterAttack ? COLORS.counterSmack : h.side === 'left' ? COLORS.leftWin : COLORS.rightWin,
            maxLife: 165,
          });
        }
      }
    }

    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    // Camera punch-zoom & non-canceling shake!
    const shake = this.vfx.getShakeOffset();
    const zoom = 1 + this.vfx.zoomBoost;
    ctx.translate(layout.width * 0.5 + shake.x, layout.height * 0.5 + shake.y);
    ctx.scale(zoom, zoom);
    ctx.translate(-layout.width * 0.5, -layout.height * 0.5);

    // 1. Crisp scrolling pixel-art sky (demo01_PixelSky)
    this.drawSky(ctx, layout);

    // 2. Dynamic Score-Momentum Atmospheric Wash (realizing Unity's UpdateBackgroundColor!)
    this.drawMomentumWash(ctx, layout, snap);

    // 3. Subtle clash centerline & tabletop divider
    this.drawArenaGuides(ctx, layout, snap);

    // 4. Resting back wrists (lbottom / rbottom)
    this.drawBackWrist(ctx, snap.left, layout);
    this.drawBackWrist(ctx, snap.right, layout);

    // 5. Afterimage motion trails
    this.drawAfterimages(ctx, layout);

    // 6. Diegetic cooldown / flinch / enraged rings UNDER hands
    this.drawDiegeticRings(ctx, snap.left, lPos, layout, snap.timeMs);
    this.drawDiegeticRings(ctx, snap.right, rPos, layout, snap.timeMs);

    // 7. Front striking hands (draw attacker on top so slap reads over defender!)
    const drawOrder: [HandState, HandState] =
      snap.turn === 'left' ? [snap.right, snap.left] : [snap.left, snap.right];
    for (const h of drawOrder) {
      const p = h.side === 'left' ? lPos : rPos;
      this.drawFrontHand(ctx, h, p, layout, snap.isMatchPoint || snap.isSuddenDeath, snap.timeMs);
    }

    // 8. Turn orb & Tension Shot-Clock above active attacker
    if (snap.active && !snap.gameOver) {
      const atkHand = snap.turn === 'left' ? snap.left : snap.right;
      this.drawTurnOrbAndClock(ctx, atkHand, layout, snap.tensionMs, snap.timeMs);
    }

    // 9. Poster-inspired comic sparks, rings, dust, and pop glyphs
    ctx.imageSmoothingEnabled = true;
    this.vfx.draw(ctx);

    ctx.restore();

    // 10. Screen color flash overlay (independent of camera shake!)
    if (this.vfx.flashAlpha > 0.005) {
      ctx.save();
      ctx.scale(this.dpr, this.dpr);
      ctx.globalAlpha = this.vfx.flashAlpha;
      ctx.fillStyle = this.vfx.flashColor;
      ctx.fillRect(0, 0, layout.width, layout.height);
      ctx.restore();
    }
  }

  private drawSky(ctx: CanvasRenderingContext2D, layout: ArenaLayout): void {
    const sky = this.assets.pixelSky;
    if (!sky || !sky.naturalWidth) {
      const grad = ctx.createLinearGradient(0, 0, 0, layout.height);
      grad.addColorStop(0, '#369CD8');
      grad.addColorStop(0.6, '#7CCDF5');
      grad.addColorStop(1, '#E8F6FB');
      ctx.fillStyle = grad;
      ctx.fillRect(-30, -30, layout.width + 60, layout.height + 60);
      return;
    }

    ctx.save();
    ctx.imageSmoothingEnabled = false;
    const drawH = layout.height + 60;
    const scale = drawH / sky.naturalHeight;
    const tileW = sky.naturalWidth * scale;
    const offset = -((this.skyScrollX * 0.9) % tileW);
    for (let x = offset - tileW; x < layout.width + tileW; x += tileW) {
      ctx.drawImage(sky, Math.floor(x), -30, Math.ceil(tileW) + 1, drawH);
    }
    ctx.restore();
  }

  private drawMomentumWash(
    ctx: CanvasRenderingContext2D,
    layout: ArenaLayout,
    snap: SimulationSnapshot,
  ): void {
    const diff = snap.scores.left - snap.scores.right;
    const norm = Math.min(1, Math.abs(diff) / Math.max(1, snap.ruleset.targetScore));

    if (norm > 0.01) {
      ctx.save();
      ctx.fillStyle = diff > 0 ? COLORS.leftWin : COLORS.rightWin;
      ctx.globalAlpha = 0.06 + norm * 0.16;
      ctx.fillRect(-30, -30, layout.width + 60, layout.height + 60);
      ctx.restore();
    }

    if (snap.isSuddenDeath || snap.isMatchPoint) {
      const pulse = 0.5 + 0.5 * Math.sin(snap.timeMs * (snap.isSuddenDeath ? 0.012 : 0.006));
      const vignette = ctx.createRadialGradient(
        layout.centerX,
        layout.centerY,
        Math.min(layout.width, layout.height) * 0.28,
        layout.centerX,
        layout.centerY,
        Math.max(layout.width, layout.height) * 0.72,
      );
      vignette.addColorStop(0, 'rgba(0,0,0,0)');
      const col = snap.isSuddenDeath ? '220,20,59' : '255,127,0';
      vignette.addColorStop(1, `rgba(${col}, ${0.14 + pulse * 0.22})`);
      ctx.save();
      ctx.fillStyle = vignette;
      ctx.fillRect(-30, -30, layout.width + 60, layout.height + 60);
      ctx.restore();
    }
  }

  private drawArenaGuides(
    ctx: CanvasRenderingContext2D,
    layout: ArenaLayout,
    snap: SimulationSnapshot,
  ): void {
    ctx.save();
    ctx.strokeStyle = 'rgba(16, 19, 28, 0.14)';
    ctx.setLineDash([10, 10]);
    ctx.lineWidth = 3;
    ctx.beginPath();
    if (layout.vertical) {
      ctx.moveTo(28, layout.centerY);
      ctx.lineTo(layout.width - 28, layout.centerY);
    } else {
      ctx.moveTo(layout.centerX, 90);
      ctx.lineTo(layout.centerX, layout.height - 60);
    }
    ctx.stroke();
    ctx.setLineDash([]);

    // Clash danger zone glow when a slap is in flight!
    if (snap.slapInFlight) {
      const progress = Math.min(1, snap.slapElapsedMs / Math.max(1, snap.slapImpactMs));
      const atk = snap.turn === 'left' ? snap.left : snap.right;
      ctx.globalAlpha = 0.18 + progress * 0.25;
      ctx.fillStyle = atk.isCounterAttack ? COLORS.counterSmack : COLORS.posterYellow;
      ctx.beginPath();
      ctx.arc(layout.centerX, layout.centerY, 34 + progress * 44, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private computeRotationRad(hand: HandState, layout: ArenaLayout): number {
    if (layout.vertical) {
      // Left (bottom) points UP (-90°); Right (top) points DOWN (+90°)
      const baseDeg = hand.side === 'left' ? -90 : -90;
      // Right sprite already points left (180° flipped), so rotating -90° points it DOWN!
      const tilt = hand.side === 'left' ? -hand.rotationDeg : hand.rotationDeg;
      return ((baseDeg + tilt) * Math.PI) / 180;
    }
    const tilt = hand.side === 'left' ? -hand.rotationDeg : hand.rotationDeg;
    return (tilt * Math.PI) / 180;
  }

  private drawBackWrist(
    ctx: CanvasRenderingContext2D,
    hand: HandState,
    layout: ArenaLayout,
  ): void {
    const img = hand.side === 'left' ? this.assets.leftBack : this.assets.rightBack;
    if (!img || !img.naturalWidth) return;

    const rest = hand.side === 'left' ? layout.leftRest : layout.rightRest;
    const shakeAmt = hand.wristShakeMs > 0 ? 11 * (hand.wristShakeMs / FRAME_DATA.WRIST_SHAKE_MS) : 0;
    const sx = (Math.random() * 2 - 1) * shakeAmt;
    const sy = (Math.random() * 2 - 1) * shakeAmt;

    const drawW = layout.handDrawSize * 0.92;
    const drawH = drawW * (img.naturalHeight / img.naturalWidth);

    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.translate(rest.x + sx, rest.y + sy);
    if (layout.vertical) {
      ctx.rotate(-Math.PI * 0.5);
    }
    ctx.globalAlpha = 0.88;
    ctx.drawImage(img, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
    ctx.restore();
  }

  private drawAfterimages(ctx: CanvasRenderingContext2D, layout: ArenaLayout): void {
    for (const a of this.vfx.afterimages) {
      const img = a.side === 'left' ? this.assets.leftFront : this.assets.rightFront;
      if (!img || !img.naturalWidth) continue;
      const alpha = (1 - a.life / a.maxLife) * 0.36;
      const tinted = this.getTintedSprite(img, a.tint, 0.85);
      const drawW = layout.handDrawSize;
      const drawH = drawW * (img.naturalHeight / img.naturalWidth);

      ctx.save();
      ctx.imageSmoothingEnabled = false;
      ctx.globalAlpha = Math.max(0, alpha);
      ctx.translate(a.x, a.y);
      ctx.rotate(a.rotationRad);
      ctx.scale(a.scaleX, a.scaleY);
      ctx.drawImage(tinted, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
      ctx.restore();
    }
  }

  private drawDiegeticRings(
    ctx: CanvasRenderingContext2D,
    hand: HandState,
    pos: { x: number; y: number },
    layout: ArenaLayout,
    timeMs: number,
  ): void {
    const baseR = layout.handDrawSize * 0.42;

    // 1. Enraged Counter-Smack fiery aura + live 3.5s countdown arc!
    if (hand.enragedMs > 0) {
      const pct = hand.enragedMs / FRAME_DATA.ENRAGED_DURATION_MS;
      const pulse = 1 + Math.sin(timeMs * 0.025) * 0.06;
      ctx.save();
      ctx.translate(pos.x, pos.y);
      const grad = ctx.createRadialGradient(0, 0, baseR * 0.25, 0, 0, baseR * 1.35 * pulse);
      grad.addColorStop(0, 'rgba(138, 43, 226, 0.38)');
      grad.addColorStop(0.65, 'rgba(255, 2, 0, 0.22)');
      grad.addColorStop(1, 'rgba(255, 2, 0, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, baseR * 1.35 * pulse, 0, Math.PI * 2);
      ctx.fill();

      // Countdown ring
      ctx.lineWidth = 8;
      ctx.strokeStyle = 'rgba(16, 19, 28, 0.45)';
      ctx.beginPath();
      ctx.arc(0, 0, baseR * 1.05, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = COLORS.posterYellow;
      ctx.lineWidth = 6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(0, 0, baseR * 1.05, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * pct);
      ctx.stroke();
      ctx.restore();
    }

    // 2. Dodge Cooldown bar underneath defender hand
    if (hand.cooldownMs > 0) {
      const pct = 1 - hand.cooldownMs / FRAME_DATA.DODGE_COOLDOWN_MS;
      const barW = layout.handDrawSize * 0.56;
      const barH = 10;
      const by = layout.vertical
        ? hand.side === 'left'
          ? pos.y + layout.handDrawSize * 0.46
          : pos.y - layout.handDrawSize * 0.46 - barH
        : pos.y + layout.handDrawSize * 0.43;
      const bx = pos.x - barW * 0.5;
      ctx.save();
      ctx.fillStyle = 'rgba(16, 19, 28, 0.72)';
      ctx.beginPath();
      ctx.roundRect(bx - 2, by - 2, barW + 4, barH + 4, 6);
      ctx.fill();
      ctx.fillStyle = '#94A3B8';
      ctx.beginPath();
      ctx.roundRect(bx, by, Math.max(4, barW * pct), barH, 4);
      ctx.fill();
      ctx.restore();
    }

    // 3. Baited Flinch dizzy ring
    if (hand.flinchMs > 0) {
      ctx.save();
      ctx.translate(pos.x, pos.y);
      ctx.strokeStyle = COLORS.baited;
      ctx.lineWidth = 4;
      for (let i = 0; i < 3; i++) {
        const ang = timeMs * 0.011 + (i * Math.PI * 2) / 3;
        const dx = Math.cos(ang) * baseR * 0.9;
        const dy = Math.sin(ang) * baseR * 0.5;
        ctx.fillStyle = COLORS.posterYellow;
        ctx.beginPath();
        ctx.arc(dx, dy, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  private drawFrontHand(
    ctx: CanvasRenderingContext2D,
    hand: HandState,
    pos: { x: number; y: number },
    layout: ArenaLayout,
    highStakes: boolean,
    timeMs: number,
  ): void {
    const img = hand.side === 'left' ? this.assets.leftFront : this.assets.rightFront;
    const drawW = layout.handDrawSize;
    const drawH = img && img.naturalWidth ? drawW * (img.naturalHeight / img.naturalWidth) : drawW * 0.7;

    // Nervous micro-tremble on Match Point / Sudden Death
    const tremble = highStakes && hand.phase === 'idle' ? Math.sin(timeMs * 0.065) * 1.8 : 0;

    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.translate(pos.x + tremble, pos.y);
    ctx.rotate(this.computeRotationRad(hand, layout));
    ctx.scale(hand.scaleX, hand.scaleY);

    if (!img || !img.naturalWidth) {
      // Clean fallback vector glove if image missing
      ctx.fillStyle = hand.side === 'left' ? '#FAD2BC' : '#C6977E';
      ctx.strokeStyle = COLORS.inkBlack;
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.roundRect(-drawW * 0.45, -drawH * 0.35, drawW * 0.9, drawH * 0.7, 24);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      return;
    }

    // Draw base original pixel sprite
    ctx.drawImage(img, -drawW * 0.5, -drawH * 0.5, drawW, drawH);

    // Progressive "Red Hands" crimson flush (bridges pixel sprites & red-hand poster!)
    if (hand.stingLevel > 0) {
      const stingAlpha = Math.min(0.62, hand.stingLevel * 0.125);
      const tinted = this.getTintedSprite(img, COLORS.posterRed, 1);
      ctx.globalAlpha = stingAlpha;
      ctx.drawImage(tinted, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
      ctx.globalAlpha = 1;
    }

    // State overlays (Enraged fiery flash / Stun gray / Cooldown dim / Baited magenta)
    if (hand.enragedMs > 0) {
      const pulse = 0.28 + 0.16 * Math.sin(timeMs * 0.03);
      const tinted = this.getTintedSprite(img, '#FF3B30', 1);
      ctx.globalAlpha = pulse;
      ctx.drawImage(tinted, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
    } else if (hand.flinchMs > 0) {
      const tinted = this.getTintedSprite(img, COLORS.baited, 1);
      ctx.globalAlpha = 0.42;
      ctx.drawImage(tinted, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
    } else if (hand.stunMs > 0) {
      const tinted = this.getTintedSprite(img, '#FF1744', 1);
      ctx.globalAlpha = 0.48;
      ctx.drawImage(tinted, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
    } else if (hand.cooldownMs > 0) {
      const tinted = this.getTintedSprite(img, '#334155', 1);
      ctx.globalAlpha = 0.35;
      ctx.drawImage(tinted, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
    }

    ctx.restore();
  }

  private drawTurnOrbAndClock(
    ctx: CanvasRenderingContext2D,
    atk: HandState,
    layout: ArenaLayout,
    tensionMs: number,
    timeMs: number,
  ): void {
    const rest = atk.side === 'left' ? layout.leftRest : layout.rightRest;
    const bob = Math.sin(timeMs * 0.008) * 5;
    const orbX = layout.vertical ? rest.x - layout.handDrawSize * 0.48 : rest.x;
    const orbY = layout.vertical ? rest.y : rest.y - layout.handDrawSize * 0.52 + bob;
    const r = layout.vertical ? 18 : Math.max(16, Math.min(24, layout.handDrawSize * 0.085));

    // Tension Shot-Clock progress arc (activates visibly after TENSION_GRACE_MS)
    const tensionActive = tensionMs >= FRAME_DATA.TENSION_GRACE_MS;
    const tensionFrac = tensionActive
      ? Math.min(
          1,
          (tensionMs - FRAME_DATA.TENSION_GRACE_MS) /
            (FRAME_DATA.TENSION_TOTAL_MS - FRAME_DATA.TENSION_GRACE_MS),
        )
      : 0;

    ctx.save();
    ctx.translate(orbX, orbY);

    // Outer dark sticker ring
    ctx.beginPath();
    ctx.arc(0, 0, r + 5, 0, Math.PI * 2);
    ctx.fillStyle = COLORS.inkBlack;
    ctx.fill();

    // Inner green orb (echoing Unity's turnIndicator Circle!)
    const orbColor = atk.enragedMs > 0 ? COLORS.posterYellow : COLORS.defaultStatus;
    if (this.assets.turnCircle && this.assets.turnCircle.naturalWidth) {
      ctx.fillStyle = orbColor;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = orbColor;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Crisp clock drain arc
    if (tensionActive) {
      ctx.strokeStyle = tensionFrac > 0.68 ? COLORS.suddenDeath : COLORS.posterYellow;
      ctx.lineWidth = 5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(0, 0, r + 8, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (1 - tensionFrac));
      ctx.stroke();
    }

    // Fake Pips (shows remaining fakes before Fake Fatigue!)
    const remainingFakes = Math.max(0, FRAME_DATA.MAX_CONSECUTIVE_FAKES - atk.consecutiveFakes);
    const pipGap = 11;
    const pipY = r + 17;
    for (let i = 0; i < FRAME_DATA.MAX_CONSECUTIVE_FAKES; i++) {
      const px = (i - 1) * pipGap;
      ctx.beginPath();
      ctx.arc(px, pipY, 3.8, 0, Math.PI * 2);
      ctx.fillStyle = i < remainingFakes ? COLORS.baited : 'rgba(16, 19, 28, 0.35)';
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = COLORS.inkBlack;
      ctx.stroke();
    }

    // Clear indicator label inside active orb
    ctx.font = '800 10px "Silkscreen", monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = COLORS.inkBlack;
    ctx.fillText(atk.enragedMs > 0 ? '!' : 'ATK', 0, 3.5);

    ctx.restore();
  }

  private getTintedSprite(
    img: HTMLImageElement,
    color: string,
    alpha: number,
  ): HTMLCanvasElement {
    const w = Math.min(256, img.naturalWidth);
    const h = Math.min(256, img.naturalHeight);
    if (this.tintCanvas.width !== w || this.tintCanvas.height !== h) {
      this.tintCanvas.width = w;
      this.tintCanvas.height = h;
    }
    const tctx = this.tintCtx;
    tctx.clearRect(0, 0, w, h);
    tctx.globalCompositeOperation = 'source-over';
    tctx.imageSmoothingEnabled = false;
    tctx.drawImage(img, 0, 0, w, h);
    tctx.globalCompositeOperation = 'source-atop';
    tctx.globalAlpha = alpha;
    tctx.fillStyle = color;
    tctx.fillRect(0, 0, w, h);
    tctx.globalAlpha = 1;
    tctx.globalCompositeOperation = 'source-over';
    return this.tintCanvas;
  }
}
