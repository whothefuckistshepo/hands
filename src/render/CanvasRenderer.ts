import { COLORS, FRAME_DATA } from '../engine/constants';
import type { HandState, SimulationSnapshot } from '../engine/types';
import type { LoadedAssets } from './AssetLoader';
import type { VfxSystem } from './VfxSystem';

export interface ArenaLayout {
  width: number;
  height: number;
  stageW: number;
  stageH: number;
  centerX: number;
  centerY: number;
  handDrawSize: number;
  restDist: number;
  leftRest: { x: number; y: number };
  rightRest: { x: number; y: number };
}

/**
 * Strict 16:9 full-bleed pixel-art renderer faithful to the original Unity scene.
 * Zero floating turn orbs, zero dashed dividers, zero bordered UI shapes.
 * All combat state is communicated diegetically through hand posture, fingertip gleam,
 * coil tremble, Red Hands crimson flush, and a razor-thin 3px horizon tension bar.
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

  // Offscreen buffer for clean alpha-masked hand tinting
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

  public resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    this.width = Math.max(1, Math.round(rect.width));
    this.height = Math.max(1, Math.round(rect.height));
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
  }

  /**
   * Computes exact 16:9 Unity proportions (orthoSize = 5, world 17.78 x 10, hands at x = ±4.0)
   * centered inside any landscape viewport (desktop 16:9, ultrawide, or mobile landscape).
   */
  public getLayout(): ArenaLayout {
    const w = this.width;
    const h = this.height;
    const stageW = Math.min(w, h * (16 / 9));
    const stageH = stageW * (9 / 16);
    const cx = w * 0.5;
    const cy = h * 0.52;

    // Original Unity scale: hands at ±4.0 out of ±8.89 half-width (~23.5% of stageW from center)
    const handDrawSize = stageW * 0.275;
    const restDist = stageW * 0.238;

    return {
      width: w,
      height: h,
      stageW,
      stageH,
      centerX: cx,
      centerY: cy,
      handDrawSize,
      restDist,
      leftRest: { x: cx - restDist, y: cy },
      rightRest: { x: cx + restDist, y: cy },
    };
  }

  public getHandScreenPos(
    hand: HandState,
    layout: ArenaLayout,
    timeMs: number,
    activeMatch: boolean,
  ): { x: number; y: number } {
    const rest = hand.side === 'left' ? layout.leftRest : layout.rightRest;
    const dirX = hand.side === 'left' ? 1 : -1;

    // Diegetic posture: Attacker floats slightly higher & subtly forward; Defender sits calmer & lower
    const stanceY = activeMatch
      ? (1 - hand.stanceMix) * (layout.stageH * 0.018) - hand.stanceMix * (layout.stageH * 0.024)
      : 0;
    const stanceForward = activeMatch ? hand.stanceMix * (layout.stageW * 0.018) : 0;

    // Rhythmic breathing bob: Attacker has sharper coiled sway, Defender breathes calmer
    const bobSpeed = activeMatch ? 0.0036 + hand.stanceMix * 0.0018 : 0.0038;
    const bobAmp =
      hand.phase === 'idle' ? layout.stageH * (0.008 + hand.stanceMix * 0.005) : 0;
    const phaseOff = hand.side === 'left' ? 0 : Math.PI * 0.72;
    const bobY = Math.sin(timeMs * bobSpeed + phaseOff) * bobAmp;
    const coilSwayX =
      activeMatch && hand.phase === 'idle' && hand.stanceMix > 0.5
        ? Math.sin(timeMs * 0.0052) * layout.stageW * 0.005
        : 0;

    const travel = hand.xOffset * (layout.restDist * 0.8);
    return {
      x: rest.x + (travel + stanceForward + coilSwayX) * dirX,
      y: rest.y + stanceY + bobY,
    };
  }

  public render(snap: SimulationSnapshot, dtMs: number): void {
    const ctx = this.ctx;
    const layout = this.getLayout();

    const driftSpeed = snap.isSuddenDeath ? 0.044 : snap.isMatchPoint ? 0.026 : 0.013;
    this.skyScrollX += dtMs * driftSpeed;

    const lPos = this.getHandScreenPos(snap.left, layout, snap.timeMs, snap.active);
    const rPos = this.getHandScreenPos(snap.right, layout, snap.timeMs, snap.active);

    // Ambient pixel sting steam & enrage embers
    if (snap.active && !snap.gameOver) {
      if (snap.left.stingLevel >= 2) {
        this.vfx.spawnStingSteam(lPos.x, lPos.y, snap.left.stingLevel);
      }
      if (snap.right.stingLevel >= 2) {
        this.vfx.spawnStingSteam(rPos.x, rPos.y, snap.right.stingLevel);
      }
      if (snap.left.enragedMs > 0) {
        this.vfx.spawnEnrageEmber(lPos.x, lPos.y);
      }
      if (snap.right.enragedMs > 0) {
        this.vfx.spawnEnrageEmber(rPos.x, rPos.y);
      }
    }

    // Lunge motion afterimages
    this.trailTimer += dtMs;
    if (this.trailTimer >= 26) {
      this.trailTimer = 0;
      for (const h of [snap.left, snap.right]) {
        if (h.phase === 'slap_lunge' || h.phase === 'slap_peak') {
          const pos = h.side === 'left' ? lPos : rPos;
          const stanceScale = snap.active ? 0.96 + h.stanceMix * 0.1 : 1;
          this.vfx.pushAfterimage({
            side: h.side,
            x: pos.x,
            y: pos.y,
            rotationRad: this.computeRotationRad(h),
            scaleX: h.scaleX * stanceScale,
            scaleY: h.scaleY * stanceScale,
            tint: h.isCounterAttack
              ? COLORS.counterSmack
              : h.side === 'left'
                ? COLORS.leftWin
                : COLORS.rightWin,
            maxLife: 155,
          });
        }
      }
    }

    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    // Independent camera punch-zoom & shake
    const shake = this.vfx.getShakeOffset();
    const zoom = 1 + this.vfx.zoomBoost;
    ctx.translate(layout.width * 0.5 + shake.x, layout.height * 0.5 + shake.y);
    ctx.scale(zoom, zoom);
    ctx.translate(-layout.width * 0.5, -layout.height * 0.5);

    // 1. Full-bleed crisp scrolling pixel-art sky (demo01_PixelSky)
    this.drawSky(ctx, layout);

    // 2. Dynamic Score-Momentum Atmospheric Wash
    this.drawMomentumWash(ctx, layout, snap);

    // 3. Resting back wrists (lbottom / rbottom)
    this.drawBackWrist(ctx, snap.left, layout, snap.active);
    this.drawBackWrist(ctx, snap.right, layout, snap.active);

    // 4. Lunge afterimages
    this.drawAfterimages(ctx, layout);

    // 5. Front striking hands (attacker drawn on top!)
    const drawOrder: [HandState, HandState] =
      snap.turn === 'left' ? [snap.right, snap.left] : [snap.left, snap.right];
    for (const h of drawOrder) {
      const p = h.side === 'left' ? lPos : rPos;
      this.drawFrontHand(
        ctx,
        h,
        p,
        layout,
        snap.active,
        snap.isMatchPoint || snap.isSuddenDeath,
        snap.timeMs,
      );
    }

    // 6. Authentic pixel-art VFX bursts & shockwave rings
    this.vfx.draw(ctx);

    ctx.restore();

    // 7. Whisper-thin diegetic 3px bottom-edge horizon bar (Tension Clock / Coil Limit)
    if (snap.active && !snap.gameOver) {
      this.drawHorizonTensionBar(ctx, layout, snap);
    }

    // 8. Independent screen flash overlay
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
      ctx.globalAlpha = 0.05 + norm * 0.14;
      ctx.fillRect(-30, -30, layout.width + 60, layout.height + 60);
      ctx.restore();
    }

    if (snap.isSuddenDeath || snap.isMatchPoint) {
      const pulse = 0.5 + 0.5 * Math.sin(snap.timeMs * (snap.isSuddenDeath ? 0.012 : 0.006));
      const vignette = ctx.createRadialGradient(
        layout.centerX,
        layout.centerY,
        layout.stageH * 0.34,
        layout.centerX,
        layout.centerY,
        Math.max(layout.width, layout.height) * 0.72,
      );
      vignette.addColorStop(0, 'rgba(0,0,0,0)');
      const col = snap.isSuddenDeath ? '220,20,59' : '255,127,0';
      vignette.addColorStop(1, `rgba(${col}, ${0.12 + pulse * 0.2})`);
      ctx.save();
      ctx.fillStyle = vignette;
      ctx.fillRect(-30, -30, layout.width + 60, layout.height + 60);
      ctx.restore();
    }
  }

  private computeRotationRad(hand: HandState): number {
    const tilt = hand.side === 'left' ? -hand.rotationDeg : hand.rotationDeg;
    return (tilt * Math.PI) / 180;
  }

  private drawBackWrist(
    ctx: CanvasRenderingContext2D,
    hand: HandState,
    layout: ArenaLayout,
    activeMatch: boolean,
  ): void {
    const img = hand.side === 'left' ? this.assets.leftBack : this.assets.rightBack;
    if (!img || !img.naturalWidth) return;

    const rest = hand.side === 'left' ? layout.leftRest : layout.rightRest;
    const shakeAmt =
      hand.wristShakeMs > 0 ? 11 * (hand.wristShakeMs / FRAME_DATA.WRIST_SHAKE_MS) : 0;
    const sx = (Math.random() * 2 - 1) * shakeAmt;
    const sy = (Math.random() * 2 - 1) * shakeAmt;

    const stanceScale = activeMatch ? 0.96 + hand.stanceMix * 0.07 : 1;
    const drawW = layout.handDrawSize * 0.92 * stanceScale;
    const drawH = drawW * (img.naturalHeight / img.naturalWidth);

    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.translate(rest.x + sx, rest.y + sy);
    ctx.globalAlpha = activeMatch ? 0.72 + hand.stanceMix * 0.16 : 0.85;
    ctx.drawImage(img, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
    ctx.restore();
  }

  private drawAfterimages(ctx: CanvasRenderingContext2D, layout: ArenaLayout): void {
    for (const a of this.vfx.afterimages) {
      const img = a.side === 'left' ? this.assets.leftFront : this.assets.rightFront;
      if (!img || !img.naturalWidth) continue;
      const alpha = (1 - a.life / a.maxLife) * 0.32;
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

  private drawFrontHand(
    ctx: CanvasRenderingContext2D,
    hand: HandState,
    pos: { x: number; y: number },
    layout: ArenaLayout,
    activeMatch: boolean,
    highStakes: boolean,
    timeMs: number,
  ): void {
    const img = hand.side === 'left' ? this.assets.leftFront : this.assets.rightFront;
    const stanceScale = activeMatch ? 0.96 + hand.stanceMix * 0.1 : 1;
    const drawW = layout.handDrawSize * stanceScale;
    const drawH =
      img && img.naturalWidth ? drawW * (img.naturalHeight / img.naturalWidth) : drawW * 0.7;

    // Subtle micro-tremor on Match Point / Sudden Death or late Tension idle
    const tremble = highStakes && hand.phase === 'idle' ? Math.sin(timeMs * 0.065) * 1.6 : 0;

    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.translate(pos.x + tremble, pos.y);
    ctx.rotate(this.computeRotationRad(hand));
    ctx.scale(hand.scaleX, hand.scaleY);

    if (!img || !img.naturalWidth) {
      ctx.fillStyle = hand.side === 'left' ? '#FAD2BC' : '#C6977E';
      ctx.fillRect(-drawW * 0.45, -drawH * 0.35, drawW * 0.9, drawH * 0.7);
      ctx.restore();
      return;
    }

    // Soft warm tension glow behind coiled or enraged hand (zero borders!)
    if (hand.phase === 'coil' || hand.enragedMs > 0) {
      const coilFrac = Math.min(1, hand.coilMs / FRAME_DATA.COIL_MAX_MS);
      const glowR = drawW * (hand.enragedMs > 0 ? 0.68 : 0.52 + coilFrac * 0.16);
      const grad = ctx.createRadialGradient(0, 0, drawW * 0.1, 0, 0, glowR);
      if (hand.enragedMs > 0) {
        grad.addColorStop(0, 'rgba(168, 85, 247, 0.36)');
        grad.addColorStop(0.55, 'rgba(255, 20, 40, 0.18)');
        grad.addColorStop(1, 'rgba(255, 20, 40, 0)');
      } else {
        grad.addColorStop(0, `rgba(255, 235, 160, ${0.18 + coilFrac * 0.25})`);
        grad.addColorStop(1, 'rgba(255, 235, 160, 0)');
      }
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, glowR, 0, Math.PI * 2);
      ctx.fill();
    }

    // Base original pixel-art hand sprite
    ctx.drawImage(img, -drawW * 0.5, -drawH * 0.5, drawW, drawH);

    // Progressive "Red Hands" crimson flush
    if (hand.stingLevel > 0) {
      const stingAlpha = Math.min(0.6, hand.stingLevel * 0.12);
      const tinted = this.getTintedSprite(img, COLORS.posterRed, 1);
      ctx.globalAlpha = stingAlpha;
      ctx.drawImage(tinted, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
      ctx.globalAlpha = 1;
    }

    // Diegetic Defender Calm Tone (directly echoing Unity's 0.7/0.7/0.8 defender tint!)
    if (activeMatch && hand.stanceMix < 0.95 && hand.enragedMs <= 0 && hand.stunMs <= 0 && hand.flinchMs <= 0) {
      const defWeight = 1 - hand.stanceMix;
      const coolAlpha = hand.cooldownMs > 0 ? 0.36 : 0.18 * defWeight;
      const coolTint = this.getTintedSprite(img, hand.cooldownMs > 0 ? '#334155' : '#94A3B8', 1);
      ctx.globalAlpha = coolAlpha;
      ctx.drawImage(coolTint, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
      ctx.globalAlpha = 1;
    }

    // State flashes: Enraged / Coil peak / Flinch / Stun / Ready Glint
    if (hand.enragedMs > 0) {
      const pulse = 0.24 + 0.16 * Math.sin(timeMs * 0.03);
      const tinted = this.getTintedSprite(img, '#FF2E43', 1);
      ctx.globalAlpha = pulse;
      ctx.drawImage(tinted, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
    } else if (hand.phase === 'coil') {
      const coilFrac = Math.min(1, hand.coilMs / FRAME_DATA.COIL_MAX_MS);
      const tinted = this.getTintedSprite(img, '#FFF3B0', 1);
      ctx.globalAlpha = 0.12 + coilFrac * 0.22;
      ctx.drawImage(tinted, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
    } else if (hand.flinchMs > 0) {
      const tinted = this.getTintedSprite(img, COLORS.baited, 1);
      ctx.globalAlpha = 0.4;
      ctx.drawImage(tinted, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
    } else if (hand.stunMs > 0) {
      const tinted = this.getTintedSprite(img, '#FF1744', 1);
      ctx.globalAlpha = 0.46;
      ctx.drawImage(tinted, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
    } else if (hand.readyGlintMs > 0) {
      const tinted = this.getTintedSprite(img, '#FFFFFF', 1);
      ctx.globalAlpha = (hand.readyGlintMs / FRAME_DATA.READY_GLINT_MS) * 0.35;
      ctx.drawImage(tinted, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
    }

    // Layer-2 Real Slap Commitment Tell: crisp white pixel gleam along striking fingertips!
    if (hand.gleamMs > 0) {
      const gAlpha = hand.gleamMs / FRAME_DATA.GLEAM_DURATION_MS;
      const tipX = hand.side === 'left' ? drawW * 0.44 : -drawW * 0.44;
      const px = Math.max(4, Math.round(drawW * 0.03));
      ctx.globalAlpha = Math.min(1, gAlpha * 1.15);
      ctx.fillStyle = hand.isCounterAttack ? COLORS.scoreSlam : '#FFFFFF';
      // Crisp 4-point pixel star glint at the fingertips
      ctx.fillRect(Math.round(tipX - px * 0.5), Math.round(-px * 4.2), px, Math.round(px * 8.4));
      ctx.fillRect(Math.round(tipX - px * 2.4), Math.round(-px * 0.5), Math.round(px * 4.8), px);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(Math.round(tipX - px), Math.round(-px), px * 2, px * 2);
    }

    ctx.restore();
  }

  /**
   * Whisper-thin 3px borderless pixel bar at the very bottom viewport edge:
   * - Shows Coil tension drain when attacker is holding a Coil (amber -> red)
   * - Shows Idle Tension drain after 2.0s of attacker idling
   */
  private drawHorizonTensionBar(
    ctx: CanvasRenderingContext2D,
    layout: ArenaLayout,
    snap: SimulationSnapshot,
  ): void {
    const atk = snap.turn === 'left' ? snap.left : snap.right;
    let frac = 0;
    let color: string = COLORS.scoreSlam;

    if (atk.phase === 'coil') {
      frac = 1 - Math.min(1, atk.coilMs / FRAME_DATA.COIL_MAX_MS);
      color = frac < 0.3 ? COLORS.suddenDeath : COLORS.posterYellow;
    } else if (snap.tensionMs >= FRAME_DATA.TENSION_GRACE_MS) {
      frac =
        1 -
        Math.min(
          1,
          (snap.tensionMs - FRAME_DATA.TENSION_GRACE_MS) /
            (FRAME_DATA.TENSION_TOTAL_MS - FRAME_DATA.TENSION_GRACE_MS),
        );
      color = frac < 0.35 ? COLORS.suddenDeath : 'rgba(255, 255, 255, 0.85)';
    } else {
      return;
    }

    ctx.save();
    ctx.scale(this.dpr, this.dpr);
    const barW = Math.round(layout.stageW * 0.52 * frac);
    const bx = Math.round((layout.width - barW) * 0.5);
    const by = layout.height - 4;
    ctx.fillStyle = color;
    ctx.fillRect(bx, by, barW, 4);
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
