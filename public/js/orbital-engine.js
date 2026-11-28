/**
 * AuraBeat 360° Orbital Vinyl Deflector Engine (Unique Laptop Mouse Gameplay)
 * Controls:
 *  - Rotate Mouse 360° around the center vinyl to catch incoming Beat Orbs & follow Spiral Ribbons
 *  - Left/Right Click (or Space / Z / X) to slash Gold Accent Diamonds & 360° Bass Waves on beat
 *  - Escape = Pause / Resume
 */
(function (global) {
  'use strict';

  function normalizeAngle(a) {
    let x = a % (Math.PI * 2);
    if (x < 0) x += Math.PI * 2;
    return x;
  }

  function angleDiff(a, b) {
    const d = Math.abs(normalizeAngle(a) - normalizeAngle(b));
    return d > Math.PI ? (Math.PI * 2 - d) : d;
  }

  function lerpAngle(a, b, t) {
    let diff = b - a;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    return a + diff * t;
  }

  class OrbitalEngine {
    constructor(opts) {
      this.canvas = opts.canvas;
      this.ctx = this.canvas.getContext('2d');
      this.sound = opts.soundEngine;
      this.chart = opts.chart;
      this.noteSpeed = opts.noteSpeed || 1.0;
      this.onHudUpdate = opts.onHudUpdate || (() => {});
      this.onFinish = opts.onFinish || (() => {});
      this.onPause = opts.onPause || (() => {});

      this.notes = (this.chart.notes || []).map(n => ({
        ...n,
        hit: false,
        judged: false,
        tracking: false,
        lastTickTime: -1
      }));

      this.bpm = this.chart.bpm || 120;
      this.beatOffset = this.chart.beatOffset || 0;
      this.duration = this.chart.duration || 120;
      this.paddleArcRad = ((this.chart.paddleArcDeg || 50) * Math.PI) / 180;
      this.approachSec = (this.chart.approachSec || 1.05) / Math.max(0.75, Math.min(1.5, this.noteSpeed));
      this.perfectSec = (this.chart.perfectMs || 55) / 1000;
      this.goodSec = (this.chart.goodMs || 110) / 1000;
      this.missSec = Math.max(0.145, this.goodSec + 0.035);

      this.score = 0;
      this.combo = 0;
      this.maxCombo = 0;
      this.perfect = 0;
      this.good = 0;
      this.miss = 0;

      this.paddleAngle = -Math.PI * 0.5;
      this.mouseX = 640;
      this.mouseY = 200;
      this.slashFlash = 0;
      this.lastSlashAt = -10;
      this.catchFlash = 0;
      this.vinylRotation = 0;
      this.lastTimingErrorMs = null;
      this.timingErrorAlpha = 0;

      this.particles = [];
      this.shockwaves = [];
      this.popups = [];
      this.paddleTrail = [];

      this.coverImg = null;
      if (opts.coverUrl) {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => { this.coverImg = img; };
        img.src = opts.coverUrl;
      }

      this.running = false;
      this.paused = false;
      this.finished = false;
      this.rafId = null;
      this.dpr = Math.min(2, window.devicePixelRatio || 1);
      this.width = 1280;
      this.height = 720;

      this._onResize = this._resize.bind(this);
      this._onMouseMove = this._handleMouseMove.bind(this);
      this._onMouseDown = this._handleMouseDown.bind(this);
      this._onKeyDown = this._handleKeyDown.bind(this);
      this._onContextMenu = (e) => e.preventDefault();
      this._loop = this._tick.bind(this);
    }

    start() {
      this._resize();
      this.canvas.style.cursor = 'crosshair';

      window.addEventListener('resize', this._onResize);
      window.addEventListener('mousemove', this._onMouseMove);
      this.canvas.addEventListener('mousedown', this._onMouseDown);
      this.canvas.addEventListener('contextmenu', this._onContextMenu);
      window.addEventListener('keydown', this._onKeyDown);

      this.running = true;
      this.paused = false;
      this.finished = false;
      this.sound.startSong(this.sound.currentBuffer, 2.0);
      this.rafId = requestAnimationFrame(this._loop);
    }

    pause() {
      if (!this.running || this.paused) return;
      this.paused = true;
      this.canvas.style.cursor = 'default';
      this.sound.pauseSong();
    }

    resume() {
      if (!this.running || !this.paused) return;
      this.paused = false;
      this.canvas.style.cursor = 'crosshair';
      this.sound.resumeSong();
      this.rafId = requestAnimationFrame(this._loop);
    }

    destroy() {
      this.running = false;
      this.canvas.style.cursor = 'default';
      if (this.rafId) cancelAnimationFrame(this.rafId);
      window.removeEventListener('resize', this._onResize);
      window.removeEventListener('mousemove', this._onMouseMove);
      this.canvas.removeEventListener('mousedown', this._onMouseDown);
      this.canvas.removeEventListener('contextmenu', this._onContextMenu);
      window.removeEventListener('keydown', this._onKeyDown);
      this.sound.stopSong();
    }

    _resize() {
      const rect = this.canvas.getBoundingClientRect();
      this.dpr = Math.min(2, window.devicePixelRatio || 1);
      this.width = Math.max(320, rect.width || window.innerWidth);
      this.height = Math.max(240, rect.height || window.innerHeight);
      this.canvas.width = Math.floor(this.width * this.dpr);
      this.canvas.height = Math.floor(this.height * this.dpr);

      this.cx = this.width * 0.5;
      this.cy = this.height * 0.52;
      this.orbitR = Math.max(105, Math.min(this.width, this.height) * 0.29);
      this.vinylR = this.orbitR * 0.56;
      this.spawnR = this.orbitR * 2.55;
    }

    _handleMouseMove(e) {
      const rect = this.canvas.getBoundingClientRect();
      this.mouseX = e.clientX - rect.left;
      this.mouseY = e.clientY - rect.top;
      const dx = this.mouseX - this.cx;
      const dy = this.mouseY - this.cy;
      if (Math.hypot(dx, dy) > 8) {
        this.paddleAngle = Math.atan2(dy, dx);
        this.paddleTrail.push({ angle: this.paddleAngle, alpha: 1 });
        if (this.paddleTrail.length > 14) this.paddleTrail.shift();
      }
    }

    _handleMouseDown(e) {
      if (!this.running || this.paused || this.finished) return;
      this._handleMouseMove(e);
      this._triggerSlash();
    }

    _handleKeyDown(e) {
      if (e.repeat) return;
      if (e.code === 'Escape') {
        e.preventDefault();
        this.onPause();
        return;
      }
      if (!this.running || this.paused || this.finished) return;
      if (e.code === 'Space' || e.code === 'KeyZ' || e.code === 'KeyX') {
        e.preventDefault();
        this._triggerSlash();
      }
    }

    _triggerSlash() {
      const songTime = this.sound.getSongTime();
      this.slashFlash = 1.0;
      this.lastSlashAt = songTime;

      // 1. Check 360° Bass Wave first
      let waveHit = null;
      let waveAbs = this.missSec;
      for (const n of this.notes) {
        if (n.judged || n.type !== 'wave') continue;
        const delta = n.time - songTime;
        if (delta < -this.missSec) continue;
        if (delta > this.missSec) break;
        if (Math.abs(delta) < waveAbs) {
          waveAbs = Math.abs(delta);
          waveHit = n;
        }
      }

      if (waveHit) {
        waveHit.judged = true;
        waveHit.hit = true;
        const deltaMs = Math.round((songTime - waveHit.time) * 1000);
        this.lastTimingErrorMs = deltaMs;
        this.timingErrorAlpha = 1;

        const isPerf = waveAbs <= this.perfectSec;
        this.sound.playSfx(isPerf ? 'fever' : 'hitGood');
        this.shockwaves.push({ r: this.orbitR, maxR: this.spawnR, color: '#ffd166', alpha: 1 });
        this._spawnRingBurst('#ffd166', 24);
        this._registerHit(isPerf ? 'PERFECT' : 'GOOD', isPerf ? 600 : 300, this.cx, this.cy - this.orbitR - 22, '#ffd166');
        return;
      }

      // 2. Check Accent Slash ('click') diamond aligned with paddle
      let bestClick = null;
      let bestAbs = this.missSec;
      for (const n of this.notes) {
        if (n.judged || n.type !== 'click') continue;
        const delta = n.time - songTime;
        if (delta < -this.missSec) continue;
        if (delta > this.missSec) break;
        if (angleDiff(this.paddleAngle, n.angle) <= this.paddleArcRad * 0.70 && Math.abs(delta) < bestAbs) {
          bestAbs = Math.abs(delta);
          bestClick = n;
        }
      }

      if (!bestClick) {
        this.sound.playSfx('uiClick', 0.45);
        return;
      }

      bestClick.judged = true;
      bestClick.hit = true;
      const hx = this.cx + Math.cos(bestClick.angle) * this.orbitR;
      const hy = this.cy + Math.sin(bestClick.angle) * this.orbitR;
      this.lastTimingErrorMs = Math.round((songTime - bestClick.time) * 1000);
      this.timingErrorAlpha = 1;

      if (bestAbs <= this.perfectSec) {
        this.sound.playSfx('hitPerfect');
        this._registerHit('PERFECT', 450, hx, hy, '#ffd166');
      } else if (bestAbs <= this.goodSec) {
        this.sound.playSfx('hitGood');
        this._registerHit('GOOD', 220, hx, hy, '#f43f5e');
      } else {
        this._registerMiss(hx, hy);
      }
    }

    _registerHit(label, basePts, x, y, color) {
      this.combo++;
      if (this.combo > this.maxCombo) this.maxCombo = this.combo;
      if (label === 'PERFECT') this.perfect++;
      else this.good++;
      this.catchFlash = 0.85;

      const mult = 1 + Math.min(1.0, Math.floor(this.combo / 14) * 0.1);
      this.score += Math.round(basePts * mult);

      const c = color || (label === 'PERFECT' ? '#05d594' : '#38bdf8');
      this.shockwaves.push({ r: this.orbitR, maxR: this.orbitR + 38, color: c, alpha: 0.7 });
      this._spawnParticles(x, y, c, label === 'PERFECT' ? 12 : 7);
      this.popups.push({ text: label, color: c, x, y: y - 16, alpha: 1 });
      this._emitHud();
    }

    _registerMiss(x, y) {
      this.combo = 0;
      this.miss++;
      this.popups.push({ text: 'MISS', color: '#f43f5e', x, y: y - 16, alpha: 1 });
      this._emitHud();
    }

    _spawnParticles(x, y, color, count) {
      for (let i = 0; i < count; i++) {
        const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.45;
        const spd = 85 + Math.random() * 195;
        this.particles.push({
          x,
          y,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd,
          r: 2.5 + Math.random() * 3.5,
          color,
          alpha: 1
        });
      }
    }

    _spawnRingBurst(color, count) {
      for (let i = 0; i < count; i++) {
        const ang = (Math.PI * 2 * i) / count;
        const x = this.cx + Math.cos(ang) * this.orbitR;
        const y = this.cy + Math.sin(ang) * this.orbitR;
        const spd = 110 + Math.random() * 150;
        this.particles.push({
          x,
          y,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd,
          r: 3 + Math.random() * 3,
          color,
          alpha: 1
        });
      }
    }

    _getAccuracy() {
      const total = this.perfect + this.good + this.miss;
      if (total === 0) return 100;
      return Math.round(((this.perfect + this.good * 0.5) / total) * 1000) / 10;
    }

    _emitHud() {
      this.onHudUpdate({
        score: this.score,
        combo: this.combo,
        maxCombo: this.maxCombo,
        accuracy: this._getAccuracy(),
        perfect: this.perfect,
        good: this.good,
        miss: this.miss
      });
    }

    _tick() {
      if (!this.running || this.paused) return;

      const ctx = this.ctx;
      const w = this.width;
      const h = this.height;
      const songTime = this.sound.getSongTime();
      const dt = 1 / 60;

      // Update judgments
      for (const n of this.notes) {
        if (n.judged) continue;

        if (n.type === 'catch') {
          if (songTime >= n.time - 0.032 && songTime <= n.time + this.goodSec) {
            const diff = angleDiff(this.paddleAngle, n.angle);
            if (diff <= this.paddleArcRad * 0.56) {
              n.judged = true;
              n.hit = true;
              const isPerf = diff <= this.paddleArcRad * 0.36;
              const hx = this.cx + Math.cos(n.angle) * this.orbitR;
              const hy = this.cy + Math.sin(n.angle) * this.orbitR;
              const col = n.band === 'low' ? '#05d594' : '#38bdf8';
              this.lastTimingErrorMs = Math.round((songTime - n.time) * 1000);
              this.timingErrorAlpha = 0.9;
              this.sound.playSfx(isPerf ? 'hitPerfect' : 'hitGood', 0.72);
              this._registerHit(isPerf ? 'PERFECT' : 'GOOD', isPerf ? 300 : 150, hx, hy, col);
              continue;
            }
          }
          if (songTime > n.time + this.goodSec) {
            n.judged = true;
            const mx = this.cx + Math.cos(n.angle) * this.orbitR;
            const my = this.cy + Math.sin(n.angle) * this.orbitR;
            this._registerMiss(mx, my);
          }
          continue;
        }

        if (n.type === 'ribbon') {
          if (songTime >= n.time && songTime <= n.endTime) {
            const prog = Math.max(0, Math.min(1, (songTime - n.time) / Math.max(0.05, n.endTime - n.time)));
            const curAng = lerpAngle(n.angle, n.endAngle, prog);
            const aligned = angleDiff(this.paddleAngle, curAng) <= this.paddleArcRad * 0.65;
            if (aligned) {
              n.hit = true;
              if (songTime - n.lastTickTime >= 0.12) {
                n.lastTickTime = songTime;
                this.combo++;
                if (this.combo > this.maxCombo) this.maxCombo = this.combo;
                this.score += 80;
                this.sound.playSfx('sliderTick', 0.75);
                const sx = this.cx + Math.cos(curAng) * this.orbitR;
                const sy = this.cy + Math.sin(curAng) * this.orbitR;
                this._spawnParticles(sx, sy, '#38bdf8', 3);
                this._emitHud();
              }
            }
          } else if (songTime > n.endTime) {
            n.judged = true;
            const ex = this.cx + Math.cos(n.endAngle) * this.orbitR;
            const ey = this.cy + Math.sin(n.endAngle) * this.orbitR;
            if (n.hit) {
              this.sound.playSfx('hitPerfect', 0.8);
              this._registerHit('PERFECT', 250, ex, ey, '#05d594');
            } else {
              this._registerMiss(ex, ey);
            }
          }
          continue;
        }

        // 'click' or 'wave' missed
        if (songTime > n.time + this.missSec) {
          n.judged = true;
          const mx = n.type === 'wave' ? this.cx : this.cx + Math.cos(n.angle) * this.orbitR;
          const my = n.type === 'wave' ? this.cy - this.orbitR : this.cy + Math.sin(n.angle) * this.orbitR;
          this._registerMiss(mx, my);
        }
      }

      if (!this.finished && songTime > this.duration + 1.0) {
        this.finished = true;
        this.running = false;
        this.canvas.style.cursor = 'default';
        this.sound.stopSong();
        this.onFinish({
          mode: 'orbital',
          score: this.score,
          maxCombo: this.maxCombo,
          accuracy: this._getAccuracy(),
          perfect: this.perfect,
          good: this.good,
          miss: this.miss,
          cleared: true,
          failed: false
        });
        return;
      }

      this.slashFlash = Math.max(0, this.slashFlash - dt * 5.8);
      this.catchFlash = Math.max(0, this.catchFlash - dt * 4.8);
      this.timingErrorAlpha = Math.max(0, this.timingErrorAlpha - dt * 1.1);
      if (songTime >= 0) {
        this.vinylRotation += (this.bpm / 60) * dt * 0.45;
      }

      ctx.save();
      ctx.scale(this.dpr, this.dpr);
      this._renderBackdrop(ctx, w, h, songTime);
      this._renderOrbitRing(ctx, songTime);
      this._renderVinylCenter(ctx, songTime);
      this._renderIncomingNotes(ctx, songTime);
      this._renderPaddle(ctx, dt);
      this._renderEffects(ctx, dt);
      this._renderTimingMeter(ctx, w, h);
      this._renderLeadIn(ctx, w, h, songTime);
      ctx.restore();

      this.rafId = requestAnimationFrame(this._loop);
    }

    _renderBackdrop(ctx, w, h, songTime) {
      ctx.fillStyle = '#06090e';
      ctx.fillRect(0, 0, w, h);

      if (this.coverImg) {
        ctx.save();
        ctx.globalAlpha = 0.16;
        const scale = Math.max(w / this.coverImg.width, h / this.coverImg.height);
        const dw = this.coverImg.width * scale;
        const dh = this.coverImg.height * scale;
        ctx.drawImage(this.coverImg, (w - dw) * 0.5, (h - dh) * 0.5, dw, dh);
        ctx.restore();

        const dark = ctx.createRadialGradient(this.cx, this.cy, this.vinylR, this.cx, this.cy, Math.max(w, h) * 0.65);
        dark.addColorStop(0, 'rgba(6, 9, 14, 0.45)');
        dark.addColorStop(1, 'rgba(6, 9, 14, 0.94)');
        ctx.fillStyle = dark;
        ctx.fillRect(0, 0, w, h);
      }

      const spec = this.sound.getEnergySpectrum();
      const beatPhase = Math.max(0, (((songTime - this.beatOffset) * this.bpm) / 60) % 1);
      const pulse = Math.pow(1 - beatPhase, 2.5);

      const glow = ctx.createRadialGradient(this.cx, this.cy, this.vinylR * 0.5, this.cx, this.cy, this.orbitR * 2.1);
      glow.addColorStop(0, `rgba(5, 213, 148, ${0.08 + pulse * 0.10 + spec.bass * 0.10})`);
      glow.addColorStop(0.55, `rgba(56, 189, 248, ${0.04 + spec.mid * 0.06})`);
      glow.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, w, h);
    }

    _renderOrbitRing(ctx, songTime) {
      const beatPhase = Math.max(0, (((songTime - this.beatOffset) * this.bpm) / 60) % 1);
      const pulse = Math.pow(1 - beatPhase, 3.0);

      // Outer faint guide circle
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, this.orbitR * 1.65, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.035)';
      ctx.lineWidth = 1;
      ctx.stroke();

      // Main judgment orbit ring
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, this.orbitR + pulse * 3, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(255, 255, 255, ${0.18 + pulse * 0.16})`;
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }

    _renderVinylCenter(ctx, songTime) {
      const spec = this.sound.getEnergySpectrum();

      // 64-bar radial Aurora EQ visualizer around the vinyl rim
      if (spec.bins) {
        const bars = 64;
        for (let i = 0; i < bars; i++) {
          const ang = (Math.PI * 2 * i) / bars - Math.PI * 0.5;
          const v = (spec.bins[i % spec.bins.length] || 0) / 255;
          const len = 4 + v * (this.orbitR - this.vinylR) * 0.62;
          const r0 = this.vinylR + 4;
          const r1 = r0 + len;
          ctx.strokeStyle = i % 2 === 0 ? 'rgba(5, 213, 148, 0.55)' : 'rgba(56, 189, 248, 0.55)';
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.moveTo(this.cx + Math.cos(ang) * r0, this.cy + Math.sin(ang) * r0);
          ctx.lineTo(this.cx + Math.cos(ang) * r1, this.cy + Math.sin(ang) * r1);
          ctx.stroke();
        }
      }

      // Rotating vinyl cover disc
      ctx.save();
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, this.vinylR, 0, Math.PI * 2);
      ctx.clip();

      ctx.translate(this.cx, this.cy);
      ctx.rotate(this.vinylRotation);

      if (this.coverImg) {
        const s = (this.vinylR * 2) / Math.min(this.coverImg.width, this.coverImg.height);
        ctx.drawImage(this.coverImg, -this.coverImg.width * s * 0.5, -this.coverImg.height * s * 0.5, this.coverImg.width * s, this.coverImg.height * s);
      } else {
        const g = ctx.createLinearGradient(-this.vinylR, -this.vinylR, this.vinylR, this.vinylR);
        g.addColorStop(0, '#0f172a');
        g.addColorStop(1, '#1e293b');
        ctx.fillStyle = g;
        ctx.fillRect(-this.vinylR, -this.vinylR, this.vinylR * 2, this.vinylR * 2);
      }
      ctx.restore();

      // Vinyl rim & spindle
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, this.vinylR, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
      ctx.lineWidth = 2.5;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(this.cx, this.cy, 12, 0, Math.PI * 2);
      ctx.fillStyle = '#06090e';
      ctx.fill();
      ctx.strokeStyle = 'rgba(5, 213, 148, 0.65)';
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    _renderIncomingNotes(ctx, songTime) {
      // Faint arc guides between next upcoming catch/click notes
      const upcoming = [];
      for (const n of this.notes) {
        if (n.judged || n.type === 'wave') continue;
        const dt = n.time - songTime;
        if (dt > this.approachSec) break;
        if (dt >= -0.05) upcoming.push(n);
      }

      if (upcoming.length >= 2) {
        ctx.save();
        ctx.setLineDash([4, 6]);
        ctx.lineWidth = 1.5;
        for (let i = 0; i < upcoming.length - 1; i++) {
          const a = upcoming[i];
          const b = upcoming[i + 1];
          const ra = this.orbitR + Math.max(0, (a.time - songTime) / this.approachSec) * (this.spawnR - this.orbitR);
          const rb = this.orbitR + Math.max(0, (b.time - songTime) / this.approachSec) * (this.spawnR - this.orbitR);
          const angA = a.type === 'ribbon' ? a.endAngle : a.angle;
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
          ctx.beginPath();
          ctx.moveTo(this.cx + Math.cos(angA) * ra, this.cy + Math.sin(angA) * ra);
          ctx.lineTo(this.cx + Math.cos(b.angle) * rb, this.cy + Math.sin(b.angle) * rb);
          ctx.stroke();
        }
        ctx.restore();
      }

      for (let i = this.notes.length - 1; i >= 0; i--) {
        const n = this.notes[i];
        if (n.judged) continue;
        const dt = n.time - songTime;
        if (dt > this.approachSec) continue;

        if (n.type === 'wave') {
          const prog = 1 - Math.max(0, dt / this.approachSec);
          const r = this.spawnR - prog * (this.spawnR - this.orbitR);
          ctx.save();
          ctx.globalAlpha = Math.min(1, prog * 2);
          ctx.beginPath();
          ctx.arc(this.cx, this.cy, r, 0, Math.PI * 2);
          ctx.strokeStyle = '#ffd166';
          ctx.lineWidth = 5;
          ctx.stroke();

          ctx.font = '800 13px "Plus Jakarta Sans", sans-serif';
          ctx.textAlign = 'center';
          ctx.fillStyle = '#ffd166';
          ctx.fillText('KLIK GELOMBANG!', this.cx, this.cy - r - 10);
          ctx.restore();
          continue;
        }

        if (n.type === 'ribbon') {
          this._renderRibbon(ctx, n, songTime);
          continue;
        }

        const prog = 1 - (dt / this.approachSec);
        const r = this.spawnR - prog * (this.spawnR - this.orbitR);
        const x = this.cx + Math.cos(n.angle) * r;
        const y = this.cy + Math.sin(n.angle) * r;
        const fade = Math.min(1, Math.max(0.2, prog * 2.4));

        ctx.save();
        ctx.globalAlpha = fade;

        // Subtle radial trail
        const tailR = r + 26;
        const tx = this.cx + Math.cos(n.angle) * tailR;
        const ty = this.cy + Math.sin(n.angle) * tailR;
        ctx.strokeStyle = n.type === 'click' ? 'rgba(255, 209, 102, 0.45)' : (n.band === 'low' ? 'rgba(5, 213, 148, 0.4)' : 'rgba(56, 189, 248, 0.4)');
        ctx.lineWidth = n.type === 'click' ? 4 : 3;
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.lineTo(x, y);
        ctx.stroke();

        if (n.type === 'click') {
          // Gold / Rose Accent Slash Diamond
          ctx.translate(x, y);
          ctx.rotate(n.angle + Math.PI * 0.25);
          ctx.fillStyle = '#ffd166';
          ctx.strokeStyle = '#f43f5e';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.roundRect(-14, -14, 28, 28, 5);
          ctx.fill();
          ctx.stroke();

          ctx.rotate(-n.angle - Math.PI * 0.25);
          ctx.font = '800 10px "Plus Jakarta Sans", sans-serif';
          ctx.textAlign = 'center';
          ctx.fillStyle = '#ffd166';
          ctx.fillText('KLIK', 0, -20);
        } else {
          // Catch Orb
          const col = n.band === 'low' ? '#05d594' : '#38bdf8';
          ctx.beginPath();
          ctx.arc(x, y, 13, 0, Math.PI * 2);
          ctx.fillStyle = col;
          ctx.fill();
          ctx.lineWidth = 3;
          ctx.strokeStyle = '#ffffff';
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    _renderRibbon(ctx, n, songTime) {
      const steps = 16;
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineWidth = 10;
      ctx.strokeStyle = n.hit ? 'rgba(5, 213, 148, 0.75)' : 'rgba(56, 189, 248, 0.55)';
      ctx.beginPath();

      for (let s = 0; s <= steps; s++) {
        const u = s / steps;
        const sampleT = n.time + (n.endTime - n.time) * u;
        if (sampleT < songTime) continue;
        const dt = sampleT - songTime;
        const r = this.orbitR + Math.max(0, dt / this.approachSec) * (this.spawnR - this.orbitR);
        const ang = lerpAngle(n.angle, n.endAngle, u);
        const px = this.cx + Math.cos(ang) * r;
        const py = this.cy + Math.sin(ang) * r;
        if (s === 0 || (n.time + (n.endTime - n.time) * ((s - 1) / steps)) < songTime) {
          ctx.moveTo(px, py);
        } else {
          ctx.lineTo(px, py);
        }
      }
      ctx.stroke();

      // Head orb if not yet past start
      const headDt = Math.max(0, n.time - songTime);
      const headR = this.orbitR + (headDt / this.approachSec) * (this.spawnR - this.orbitR);
      const curProg = songTime <= n.time ? 0 : Math.min(1, (songTime - n.time) / Math.max(0.05, n.endTime - n.time));
      const headAng = lerpAngle(n.angle, n.endAngle, curProg);
      const hx = this.cx + Math.cos(headAng) * headR;
      const hy = this.cy + Math.sin(headAng) * headR;

      ctx.beginPath();
      ctx.arc(hx, hy, 12, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.restore();
    }

    _renderPaddle(ctx, dt) {
      // Trail
      for (let i = this.paddleTrail.length - 1; i >= 0; i--) {
        const tr = this.paddleTrail[i];
        tr.alpha -= dt * 5.0;
        if (tr.alpha <= 0) {
          this.paddleTrail.splice(i, 1);
          continue;
        }
        ctx.beginPath();
        ctx.arc(this.cx, this.cy, this.orbitR, tr.angle - this.paddleArcRad * 0.42, tr.angle + this.paddleArcRad * 0.42);
        ctx.strokeStyle = `rgba(56, 189, 248, ${tr.alpha * 0.22})`;
        ctx.lineWidth = 8;
        ctx.lineCap = 'round';
        ctx.stroke();
      }

      const halfArc = this.paddleArcRad * 0.5;
      const startA = this.paddleAngle - halfArc;
      const endA = this.paddleAngle + halfArc;

      // Subtle radial pointer line to mouse
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(this.cx + Math.cos(this.paddleAngle) * (this.orbitR + 8), this.cy + Math.sin(this.paddleAngle) * (this.orbitR + 8));
      ctx.lineTo(this.mouseX, this.mouseY);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Main Orbital Deflector Arc
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, this.orbitR, startA, endA);
      ctx.lineCap = 'round';
      ctx.lineWidth = 11 + this.catchFlash * 5 + this.slashFlash * 6;
      ctx.strokeStyle = this.slashFlash > 0.15 ? '#ffd166' : '#05d594';
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(this.cx, this.cy, this.orbitR, startA, endA);
      ctx.lineCap = 'round';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      ctx.restore();
    }

    _renderEffects(ctx, dt) {
      for (let i = this.shockwaves.length - 1; i >= 0; i--) {
        const sw = this.shockwaves[i];
        sw.r += (sw.maxR - sw.r) * 0.18;
        sw.alpha -= dt * 2.8;
        if (sw.alpha <= 0) {
          this.shockwaves.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.globalAlpha = sw.alpha;
        ctx.beginPath();
        ctx.arc(this.cx, this.cy, sw.r, 0, Math.PI * 2);
        ctx.strokeStyle = sw.color;
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.restore();
      }

      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.alpha -= dt * 2.6;
        if (p.alpha <= 0) {
          this.particles.splice(i, 1);
          continue;
        }
        ctx.globalAlpha = p.alpha;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }

      for (let i = this.popups.length - 1; i >= 0; i--) {
        const pop = this.popups[i];
        pop.y -= 24 * dt;
        pop.alpha -= dt * 2.2;
        if (pop.alpha <= 0) {
          this.popups.splice(i, 1);
          continue;
        }
        ctx.globalAlpha = pop.alpha;
        ctx.font = '700 14px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = pop.color;
        ctx.fillText(pop.text, pop.x, pop.y);
        ctx.globalAlpha = 1;
      }
    }

    _renderTimingMeter(ctx, w, h) {
      const mw = 150;
      const mx = w * 0.5;
      const my = h - 22;
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(mx - mw * 0.5, my, mw, 3);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(mx - 1, my - 4, 2, 11);

      if (this.lastTimingErrorMs !== null && this.timingErrorAlpha > 0) {
        const norm = Math.max(-1, Math.min(1, this.lastTimingErrorMs / (this.goodSec * 1000)));
        const px = mx + norm * (mw * 0.48);
        ctx.globalAlpha = this.timingErrorAlpha;
        ctx.fillStyle = Math.abs(this.lastTimingErrorMs) <= this.perfectSec * 1000 ? '#05d594' : '#38bdf8';
        ctx.beginPath();
        ctx.arc(px, my + 1.5, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    }

    _renderLeadIn(ctx, w, h, songTime) {
      if (songTime >= 0) return;
      const secLeft = Math.ceil(-songTime);
      ctx.save();
      ctx.font = '800 38px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(secLeft > 0 ? String(secLeft) : 'GO!', this.cx, this.cy - this.orbitR - 36);
      ctx.font = '500 13px "Plus Jakarta Sans", sans-serif';
      ctx.fillStyle = '#94a3b8';
      ctx.fillText('Putar mouse mengelilingi piringan • Klik saat Beat Emas & Gelombang', this.cx, this.cy + this.orbitR + 40);
      ctx.restore();
    }
  }

  global.OrbitalEngine = OrbitalEngine;
})(window);

