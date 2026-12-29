import { COLORS } from '../engine/constants';
import type { Side } from '../engine/types';

interface PixelParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  life: number;
  maxLife: number;
  gravity: number;
  drag: number;
}

interface ShockRing {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  color: string;
  lineWidth: number;
  life: number;
  maxLife: number;
}

export interface Afterimage {
  side: Side;
  x: number;
  y: number;
  rotationRad: number;
  scaleX: number;
  scaleY: number;
  tint: string;
  life: number;
  maxLife: number;
}

/**
 * Authentic pixel-art VFX & non-canceling game-feel juice manager.
 * Zero cartoon outlines or comic bubbles — pure crisp square pixel particles,
 * borderless shockwaves, hitstop, camera shake, screen flash, and punch-zoom.
 */
export class VfxSystem {
  public shakeTimeMs = 0;
  public shakeDurationMs = 1;
  public shakeMagnitude = 0;

  public flashColor = '#ffffff';
  public flashAlpha = 0;
  public flashTimeMs = 0;
  public flashDurationMs = 1;
  public flashPeakAlpha = 0;

  public hitStopMs = 0;
  public zoomBoost = 0;

  public pixels: PixelParticle[] = [];
  public rings: ShockRing[] = [];
  public afterimages: Afterimage[] = [];

  public update(dtMs: number): void {
    if (this.hitStopMs > 0) {
      this.hitStopMs = Math.max(0, this.hitStopMs - dtMs);
    }

    if (this.shakeTimeMs > 0) {
      this.shakeTimeMs = Math.max(0, this.shakeTimeMs - dtMs);
    }

    if (this.flashTimeMs > 0) {
      this.flashTimeMs = Math.max(0, this.flashTimeMs - dtMs);
      const t = 1 - this.flashTimeMs / this.flashDurationMs;
      this.flashAlpha = this.flashPeakAlpha * (1 - t);
    } else {
      this.flashAlpha = 0;
    }

    if (this.zoomBoost > 0) {
      this.zoomBoost = Math.max(0, this.zoomBoost - dtMs * 0.00038);
    }

    const dt = dtMs / 1000;

    for (let i = this.pixels.length - 1; i >= 0; i--) {
      const p = this.pixels[i];
      p.life += dtMs;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += p.gravity * dt;
      p.vx *= p.drag;
      p.vy *= p.drag;
      if (p.life >= p.maxLife) this.pixels.splice(i, 1);
    }

    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.life += dtMs;
      const prog = Math.min(1, r.life / r.maxLife);
      const eased = 1 - Math.pow(1 - prog, 3);
      r.radius = r.maxRadius * eased;
      if (r.life >= r.maxLife) this.rings.splice(i, 1);
    }

    for (let i = this.afterimages.length - 1; i >= 0; i--) {
      const a = this.afterimages[i];
      a.life += dtMs;
      if (a.life >= a.maxLife) this.afterimages.splice(i, 1);
    }
  }

  public getShakeOffset(): { x: number; y: number } {
    if (this.shakeTimeMs <= 0) return { x: 0, y: 0 };
    const decay = this.shakeTimeMs / this.shakeDurationMs;
    const amp = this.shakeMagnitude * decay;
    return {
      x: (Math.random() * 2 - 1) * amp,
      y: (Math.random() * 2 - 1) * amp,
    };
  }

  public clear(): void {
    this.shakeTimeMs = 0;
    this.flashTimeMs = 0;
    this.flashAlpha = 0;
    this.hitStopMs = 0;
    this.zoomBoost = 0;
    this.pixels = [];
    this.rings = [];
    this.afterimages = [];
  }

  public triggerHitImpact(
    x: number,
    y: number,
    attacker: Side,
    isCounter: boolean,
    isKO: boolean,
  ): void {
    const sideCol = attacker === 'left' ? COLORS.leftHitFlash : COLORS.rightHitFlash;
    this.shakeDurationMs = isKO ? 310 : isCounter ? 235 : 165;
    this.shakeTimeMs = this.shakeDurationMs;
    this.shakeMagnitude = isKO ? 20 : isCounter ? 15 : 11;

    this.flashColor = isCounter ? COLORS.counterSmack : sideCol;
    this.flashDurationMs = isKO ? 250 : 170;
    this.flashTimeMs = this.flashDurationMs;
    this.flashPeakAlpha = isKO ? 0.5 : isCounter ? 0.42 : 0.3;

    this.hitStopMs = isKO ? 120 : isCounter ? 105 : 70;
    this.zoomBoost = isKO ? 0.08 : isCounter ? 0.062 : 0.038;

    // Clean borderless impact shockwave
    this.rings.push({
      x,
      y,
      radius: 10,
      maxRadius: isCounter ? 185 : 135,
      color: isCounter ? COLORS.counterSmack : '#FFFFFF',
      lineWidth: isCounter ? 7 : 5,
      life: 0,
      maxLife: isCounter ? 330 : 250,
    });

    if (isCounter) {
      this.rings.push({
        x,
        y,
        radius: 6,
        maxRadius: 230,
        color: COLORS.scoreSlam,
        lineWidth: 4,
        life: 0,
        maxLife: 400,
      });
    }

    // Crisp Unity-style square pixel burst (matching pixel-art hands)
    const count = isCounter ? 34 : 24;
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = (isCounter ? 220 : 150) + Math.random() * (isCounter ? 440 : 320);
      const sz = (isCounter ? 7 : 5) + Math.floor(Math.random() * 6);
      const palette = isCounter
        ? ['#FFFFFF', COLORS.counterSmack, COLORS.scoreSlam, sideCol]
        : ['#FFFFFF', sideCol, '#FFE8D6'];
      this.pixels.push({
        x: x + (Math.random() - 0.5) * 14,
        y: y + (Math.random() - 0.5) * 14,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 50,
        size: sz,
        color: palette[i % palette.length],
        life: 0,
        maxLife: 260 + Math.random() * 240,
        gravity: 540,
        drag: 0.96,
      });
    }
  }

  public triggerPerfectDodge(x: number, y: number): void {
    this.hitStopMs = 85;
    this.zoomBoost = 0.045;
    this.flashColor = COLORS.perfectDodge;
    this.flashDurationMs = 180;
    this.flashTimeMs = 180;
    this.flashPeakAlpha = 0.28;

    this.rings.push({
      x,
      y,
      radius: 10,
      maxRadius: 165,
      color: COLORS.perfectDodge,
      lineWidth: 6,
      life: 0,
      maxLife: 320,
    });

    for (let i = 0; i < 18; i++) {
      const ang = (Math.PI * 2 * i) / 18 + (Math.random() - 0.5) * 0.2;
      const spd = 190 + Math.random() * 210;
      this.pixels.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        size: 5 + Math.floor(Math.random() * 5),
        color: i % 2 === 0 ? COLORS.perfectDodge : '#FFFFFF',
        life: 0,
        maxLife: 240 + Math.random() * 140,
        gravity: 120,
        drag: 0.94,
      });
    }
  }

  public triggerDodgeDust(x: number, y: number, dirX: number): void {
    for (let i = 0; i < 9; i++) {
      this.pixels.push({
        x: x + (Math.random() - 0.5) * 26,
        y: y + (Math.random() - 0.5) * 26,
        vx: -dirX * (70 + Math.random() * 110) + (Math.random() - 0.5) * 45,
        vy: -25 + (Math.random() - 0.5) * 70,
        size: 5 + Math.floor(Math.random() * 5),
        color: 'rgba(255, 255, 255, 0.85)',
        life: 0,
        maxLife: 220 + Math.random() * 130,
        gravity: -25,
        drag: 0.94,
      });
    }
  }

  public triggerBait(x: number, y: number): void {
    // Crisp pixel sweat droplets spraying off the baited wrist
    for (let i = 0; i < 12; i++) {
      const ang = -Math.PI * 0.82 + (i / 11) * Math.PI * 0.64;
      const spd = 140 + Math.random() * 140;
      this.pixels.push({
        x: x + (Math.random() - 0.5) * 22,
        y: y - 26,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 35,
        size: 5 + Math.floor(Math.random() * 4),
        color: i % 3 === 0 ? '#FFFFFF' : COLORS.baited,
        life: 0,
        maxLife: 340 + Math.random() * 180,
        gravity: 480,
        drag: 0.97,
      });
    }
  }

  public spawnStingSteam(x: number, y: number, intensity: number): void {
    if (Math.random() > 0.12 * intensity) return;
    this.pixels.push({
      x: x + (Math.random() - 0.5) * 52,
      y: y + (Math.random() - 0.5) * 26,
      vx: (Math.random() - 0.5) * 22,
      vy: -45 - Math.random() * 35,
      size: 4 + Math.floor(Math.random() * 4),
      color: `rgba(255, 70, 70, ${Math.min(0.65, 0.22 + intensity * 0.09)})`,
      life: 0,
      maxLife: 380 + Math.random() * 180,
      gravity: -22,
      drag: 0.98,
    });
  }

  public spawnEnrageEmber(x: number, y: number): void {
    if (Math.random() > 0.35) return;
    this.pixels.push({
      x: x + (Math.random() - 0.5) * 68,
      y: y + (Math.random() - 0.5) * 44,
      vx: (Math.random() - 0.5) * 34,
      vy: -70 - Math.random() * 55,
      size: 4 + Math.floor(Math.random() * 4),
      color: Math.random() < 0.5 ? COLORS.scoreSlam : COLORS.counterSmack,
      life: 0,
      maxLife: 300 + Math.random() * 180,
      gravity: -40,
      drag: 0.97,
    });
  }

  public pushAfterimage(img: Omit<Afterimage, 'life'>): void {
    this.afterimages.push({ ...img, life: 0 });
    if (this.afterimages.length > 16) this.afterimages.shift();
  }

  public draw(ctx: CanvasRenderingContext2D): void {
    // 1. Borderless shockwave rings
    for (const r of this.rings) {
      const alpha = Math.max(0, 1 - r.life / r.maxLife);
      ctx.save();
      ctx.globalAlpha = alpha * 0.85;
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.radius, 0, Math.PI * 2);
      ctx.lineWidth = r.lineWidth * (0.4 + 0.6 * alpha);
      ctx.strokeStyle = r.color;
      ctx.stroke();
      ctx.restore();
    }

    // 2. Crisp pixel-art square particles
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    for (const p of this.pixels) {
      const alpha = Math.max(0, 1 - p.life / p.maxLife);
      const sz = Math.max(2, Math.round(p.size * (0.45 + 0.55 * alpha)));
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      ctx.fillRect(Math.round(p.x - sz * 0.5), Math.round(p.y - sz * 0.5), sz, sz);
    }
    ctx.restore();
  }
}
