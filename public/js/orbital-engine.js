/**
 * AuraBeat 360° Orbital Vinyl Deflector Engine v1.3.0
 * Features:
 *  - 360° Mouse Deflector Arc + Click Crescent Slash
 *  - Aurora Overdrive (Fever x2) with vinyl progress ring & radial starfield warp
 *  - Aim-Lock Sector Glint, Beat Radar Pulses, Micro Beat-Zoom & Screen Shake
 *  - Combo Milestones (25, 50, 100, 150...) & Outer Perimeter Song Progress Arc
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
      this.ctx = this.canvas.getContext('2d', { alpha: false, desynchronized: true }) || this.canvas.getContext('2d');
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
        lastTickTime: -1,
        expectedTicks: n.type === 'ribbon' ? Math.max(1, Math.floor((n.endTime - n.time) / 0.115)) : 0,
        hitTicks: 0
      }));

      this.bpm = this.chart.bpm || 120;
      this.beatOffset = this.chart.beatOffset || 0;
      this.duration = this.chart.duration || 120;
      this.paddleArcRad = ((this.chart.paddleArcDeg || 50) * Math.PI) / 180;
      this.approachSec = (this.chart.approachSec || 1.05) / Math.max(0.75, Math.min(1.5, this.noteSpeed));
      this.perfectPlusSec = (this.chart.perfectPlusMs || 40) / 1000;
      this.perfectSec = (this.chart.perfectMs || 55) / 1000;
      this.goodSec = (this.chart.goodMs || 110) / 1000;
      this.missSec = Math.max(0.145, this.goodSec + 0.035);

      this.score = 0;
      this.combo = 0;
      this.maxCombo = 0;
      this.perfect = 0;
      this.good = 0;
      this.miss = 0;

      // Aurora Overdrive (Fever x2)
      this.overdrive = 0;
      this.overdriveActive = false;
      this.overdriveTimeLeft = 0;
      this.lastMilestone = 0;

      this.paddleAngle = -Math.PI * 0.5;
      this.mouseX = 640;
      this.mouseY = 200;
      this.slashFlash = 0;
      this.catchFlash = 0;
      this.screenShake = 0;
      this.vinylRotation = 0;
      this.lastTimingErrorMs = null;
      this.timingErrorAlpha = 0;
      this.lastBeatIndex = -999;

      this.particles = [];
      this.shockwaves = [];
      this.radarPulses = [];
      this.popups = [];
      this.milestones = [];
      this.paddleTrail = [];
      this.stars = this._initRadialStars(64);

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
      this._lastFrameMs = 0;
      this._lastHudEmitMs = 0;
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

    _initRadialStars(count) {
      const list = [];
      for (let i = 0; i < count; i++) {
        list.push({
          angle: Math.random() * Math.PI * 2,
          dist: 0.15 + Math.random() * 0.95,
          spd: 0.08 + Math.random() * 0.24,
          size: 1.0 + Math.random() * 2.1,
          hueIdx: i % 3
        });
      }
      return list;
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
      this._lastFrameMs = 0;
      this.sound.startSong(this.sound.currentBuffer, 2.0);
      this.rafId = requestAnimationFrame(this._loop);
    }

    pause() {
      if (!this.running || this.paused) return;
      this.paused = true;
      this._lastFrameMs = 0;
      this.canvas.style.cursor = 'default';
      this.sound.pauseSong();
    }

    resume() {
      if (!this.running || !this.paused) return;
      this.paused = false;
      this._lastFrameMs = 0;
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
      this.vinylR = this.orbitR * 0.54;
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
        if (this.paddleTrail.length > 16) this.paddleTrail.shift();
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

      // 1. Check 360° Bass Wave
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
        this.lastTimingErrorMs = Math.round((songTime - waveHit.time) * 1000);
        this.timingErrorAlpha = 1;
        this.screenShake = 8;

        const isPerfPlus = waveAbs <= this.perfectPlusSec;
        const isPerf = waveAbs <= this.perfectSec;
        const timingTag = (waveHit.time - songTime) > 0 ? 'EARLY' : 'LATE';
        this.sound.playSfx(isPerf ? 'fever' : 'hitGood');
        this.shockwaves.push({ r: this.orbitR, maxR: this.spawnR, color: '#ffd166', alpha: 1 });
        this._spawnRingBurst('#ffd166', 28);
        if (isPerfPlus) this._registerHit('PERFECT+', 640, this.cx, this.cy - this.orbitR - 22, '#ffd166', '');
        else if (isPerf) this._registerHit('PERFECT', 600, this.cx, this.cy - this.orbitR - 22, '#05d594', '');
        else this._registerHit('GOOD', 300, this.cx, this.cy - this.orbitR - 22, '#38bdf8', timingTag);
        return;
      }

      // 2. Check Accent Slash ('click') diamond
      let bestClick = null;
      let bestAbs = this.missSec;
      for (const n of this.notes) {
        if (n.judged || n.type !== 'click') continue;
        const delta = n.time - songTime;
        if (delta < -this.missSec) continue;
        if (delta > this.missSec) break;
        if (angleDiff(this.paddleAngle, n.angle) <= this.paddleArcRad * 0.72 && Math.abs(delta) < bestAbs) {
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
      this.screenShake = 4.5;
      const clickTag = (bestClick.time - songTime) > 0 ? 'EARLY' : 'LATE';

      if (bestAbs <= this.perfectPlusSec) {
        this.sound.playSfx('hitPerfect');
        this._registerHit('PERFECT+', 480, hx, hy, '#ffd166', '');
      } else if (bestAbs <= this.perfectSec) {
        this.sound.playSfx('hitPerfect');
        this._registerHit('PERFECT', 450, hx, hy, '#05d594', '');
      } else if (bestAbs <= this.goodSec) {
        this.sound.playSfx('hitGood');
        this._registerHit('GOOD', 220, hx, hy, '#f43f5e', clickTag);
      } else {
        this._registerMiss(hx, hy);
      }
    }

    _addOverdrive(amount) {
      if (this.overdriveActive) return;
      this.overdrive = Math.min(100, this.overdrive + amount);
      if (this.overdrive >= 100) {
        this.overdriveActive = true;
        this.overdriveTimeLeft = 8.0;
        this.sound.playSfx('fever');
        this.screenShake = 6;
        this.shockwaves.push({ r: this.vinylR, maxR: this.spawnR, color: '#05d594', alpha: 1 });
        this._spawnRingBurst('#05d594', 24);
        this.milestones.push({
          text: 'AURORA OVERDRIVE x2!',
          color: '#ffd166',
          y: this.cy - this.orbitR - 42,
          alpha: 1.5
        });
      }
    }

    _checkMilestone() {
      if (this.combo > 0 && this.combo !== this.lastMilestone &&
          (this.combo === 25 || this.combo === 50 || this.combo % 50 === 0)) {
        this.lastMilestone = this.combo;
        const label = this.combo >= 100
          ? `${this.combo} COMBO • AURORA MASTER!`
          : `${this.combo} COMBO • IN THE FLOW!`;
        this.sound.playSfx('spinTick', 0.9);
        this._spawnRingBurst('#38bdf8', 18);
        this.milestones.push({
          text: label,
          color: '#38bdf8',
          y: this.cy - this.orbitR - 42,
          alpha: 1.4
        });
      }
    }

    _registerHit(label, basePts, x, y, color, subTag = '') {
      this.combo++;
      if (this.combo > this.maxCombo) this.maxCombo = this.combo;
      if (label === 'PERFECT' || label === 'PERFECT+') {
        this.perfect++;
        this._addOverdrive(4.5);
      } else {
        this.good++;
        this._addOverdrive(2.2);
      }
      this.catchFlash = 0.9;

      const overMult = this.overdriveActive ? 2 : 1;
      const comboMult = 1 + Math.min(1.0, Math.floor(this.combo / 14) * 0.1);
      this.score += Math.round(basePts * comboMult * overMult);

      const c = color || (label === 'PERFECT+' || this.overdriveActive ? '#ffd166' : (label === 'PERFECT' ? '#05d594' : '#38bdf8'));
      this.shockwaves.push({ r: this.orbitR, maxR: this.orbitR + 42, color: c, alpha: 0.72 });
      this._spawnParticles(x, y, c, label.startsWith('PERFECT') ? 14 : 8);
      this.popups.push({ text: label, sub: subTag, color: c, x, y: y - 16, alpha: 1 });
      this._checkMilestone();
      this._emitHud();
    }

    _registerMiss(x, y) {
      this.combo = 0;
      this.lastMilestone = 0;
      this.miss++;
      this.screenShake = 4;
      this.popups.push({ text: 'MISS', color: '#f43f5e', x, y: y - 16, alpha: 1 });
      this._emitHud();
    }

    _spawnParticles(x, y, color, count) {
      for (let i = 0; i < count; i++) {
        const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.45;
        const spd = 95 + Math.random() * 210;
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
        const spd = 120 + Math.random() * 170;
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
      this._lastHudEmitMs = performance.now();
      this.onHudUpdate({
        score: this.score,
        combo: this.combo,
        maxCombo: this.maxCombo,
        accuracy: this._getAccuracy(),
        overdrive: Math.round(this.overdrive),
        overdriveActive: this.overdriveActive,
        perfect: this.perfect,
        good: this.good,
        miss: this.miss
      });
    }

    _tick(nowMs) {
      if (!this.running || this.paused) return;

      const ctx = this.ctx;
      const w = this.width;
      const h = this.height;
      const songTime = this.sound.getSongTime();
      const dt = this._lastFrameMs ? Math.min(0.05, Math.max(0.001, (nowMs - this._lastFrameMs) / 1000)) : (1 / 60);
      this._lastFrameMs = nowMs;

      // Overdrive timer (throttled HUD emit to keep 120-144Hz butter-smooth)
      if (this.overdriveActive) {
        this.overdriveTimeLeft -= dt;
        this.overdrive = Math.max(0, (this.overdriveTimeLeft / 8.0) * 100);
        if (this.overdriveTimeLeft <= 0) {
          this.overdriveActive = false;
          this.overdrive = 0;
        }
        if (nowMs - this._lastHudEmitMs > 110) this._emitHud();
      }

      // Quarter-beat radar pulse spawn
      if (songTime >= 0) {
        const beatIdx = Math.floor(((songTime - this.beatOffset) * this.bpm) / 60);
        if (beatIdx > this.lastBeatIndex) {
          this.lastBeatIndex = beatIdx;
          this.radarPulses.push({
            r: this.vinylR,
            alpha: this.overdriveActive ? 0.34 : 0.18,
            color: this.overdriveActive ? '#ffd166' : '#38bdf8'
          });
        }
      }

      // Judgments
      for (const n of this.notes) {
        if (n.judged) continue;

        if (n.type === 'catch') {
          // Exact 0ms catch window so hitsounds land dead-on the musical beat
          if (songTime >= n.time - 0.004 && songTime <= n.time + this.goodSec) {
            const diff = angleDiff(this.paddleAngle, n.angle);
            if (diff <= this.paddleArcRad * 0.56) {
              n.judged = true;
              n.hit = true;
              const errSec = songTime - n.time;
              const isPerfPlus = diff <= this.paddleArcRad * 0.25 && Math.abs(errSec) <= this.perfectPlusSec;
              const isPerf = diff <= this.paddleArcRad * 0.40 && Math.abs(errSec) <= this.perfectSec;
              const hx = this.cx + Math.cos(n.angle) * this.orbitR;
              const hy = this.cy + Math.sin(n.angle) * this.orbitR;
              const col = isPerfPlus || this.overdriveActive ? '#ffd166' : (n.band === 'low' ? '#05d594' : '#38bdf8');
              this.lastTimingErrorMs = Math.round(errSec * 1000);
              this.timingErrorAlpha = 0.9;
              this.sound.playSfx(isPerf ? 'hitPerfect' : 'hitGood', 0.72);
              if (isPerfPlus) this._registerHit('PERFECT+', 320, hx, hy, '#ffd166', '');
              else if (isPerf) this._registerHit('PERFECT', 300, hx, hy, col, '');
              else this._registerHit('GOOD', 150, hx, hy, '#38bdf8', errSec < 0 ? 'EARLY' : 'LATE');
              continue;
            }
          }
          if (songTime > n.time + this.goodSec) {
            n.judged = true;
            this._registerMiss(this.cx + Math.cos(n.angle) * this.orbitR, this.cy + Math.sin(n.angle) * this.orbitR);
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
              if (songTime - n.lastTickTime >= 0.115) {
                n.lastTickTime = songTime;
                n.hitTicks++;
                this.combo++;
                if (this.combo > this.maxCombo) this.maxCombo = this.combo;
                this._addOverdrive(1.2);
                this.score += this.overdriveActive ? 160 : 80;
                this.sound.playSfx('sliderTick', 0.75);
                const sx = this.cx + Math.cos(curAng) * this.orbitR;
                const sy = this.cy + Math.sin(curAng) * this.orbitR;
                this._spawnParticles(sx, sy, this.overdriveActive ? '#ffd166' : '#38bdf8', 3);
                this._checkMilestone();
                this._emitHud();
              }
            }
          } else if (songTime > n.endTime) {
            n.judged = true;
            const ex = this.cx + Math.cos(n.endAngle) * this.orbitR;
            const ey = this.cy + Math.sin(n.endAngle) * this.orbitR;
            const ratio = n.hitTicks / Math.max(1, n.expectedTicks);
            if (ratio >= 0.85) {
              this.sound.playSfx('hitPerfect', 0.8);
              this._registerHit('PERFECT+', 280, ex, ey, '#ffd166', '');
            } else if (ratio >= 0.70) {
              this.sound.playSfx('hitPerfect', 0.8);
              this._registerHit('PERFECT', 250, ex, ey, '#05d594', '');
            } else if (ratio >= 0.35) {
              this.sound.playSfx('hitGood', 0.75);
              this._registerHit('GOOD', 140, ex, ey, '#38bdf8', '');
            } else {
              this._registerMiss(ex, ey);
            }
          }
          continue;
        }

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
      this.screenShake = Math.max(0, this.screenShake - dt * 28);
      this.timingErrorAlpha = Math.max(0, this.timingErrorAlpha - dt * 1.1);
      if (songTime >= 0) {
        this.vinylRotation += (this.bpm / 60) * dt * (this.overdriveActive ? 0.85 : 0.45);
      }

      const spec = this.sound.getEnergySpectrum();
      const beatPhase = Math.max(0, (((songTime - this.beatOffset) * this.bpm) / 60) % 1);
      const pulse = Math.pow(1 - beatPhase, 2.5);
      const camZoom = 1 + pulse * 0.011 + spec.bass * 0.012 + this.catchFlash * 0.008;

      ctx.save();
      ctx.scale(this.dpr, this.dpr);
      if (this.screenShake > 0.15) {
        ctx.translate((Math.random() - 0.5) * this.screenShake, (Math.random() - 0.5) * this.screenShake);
      }
      ctx.translate(this.cx, this.cy);
      ctx.scale(camZoom, camZoom);
      ctx.translate(-this.cx, -this.cy);

      this._renderBackdrop(ctx, w, h, songTime, dt, spec, pulse);
      this._renderOrbitRing(ctx, songTime, pulse);
      this._renderAimLockGlint(ctx, songTime);
      this._renderVinylCenter(ctx, spec);
      this._renderIncomingNotes(ctx, songTime);
      this._renderPaddle(ctx, dt);
      this._renderEffects(ctx, dt);
      this._renderTimingMeter(ctx, w, h);
      this._renderLeadIn(ctx, songTime);

      ctx.restore();
      this.rafId = requestAnimationFrame(this._loop);
    }

    _renderBackdrop(ctx, w, h, songTime, dt, spec, pulse) {
      ctx.fillStyle = '#06090e';
      ctx.fillRect(-30, -30, w + 60, h + 60);

      if (this.coverImg) {
        ctx.save();
        ctx.globalAlpha = this.overdriveActive ? 0.22 : 0.16;
        const scale = Math.max(w / this.coverImg.width, h / this.coverImg.height);
        const dw = this.coverImg.width * scale;
        const dh = this.coverImg.height * scale;
        ctx.drawImage(this.coverImg, (w - dw) * 0.5, (h - dh) * 0.5, dw, dh);
        ctx.restore();

        const dark = ctx.createRadialGradient(this.cx, this.cy, this.vinylR, this.cx, this.cy, Math.max(w, h) * 0.65);
        dark.addColorStop(0, 'rgba(6, 9, 14, 0.42)');
        dark.addColorStop(1, 'rgba(6, 9, 14, 0.94)');
        ctx.fillStyle = dark;
        ctx.fillRect(-30, -30, w + 60, h + 60);
      }

      const glow = ctx.createRadialGradient(this.cx, this.cy, this.vinylR * 0.45, this.cx, this.cy, this.orbitR * 2.25);
      if (this.overdriveActive) {
        glow.addColorStop(0, `rgba(255, 209, 102, ${0.14 + pulse * 0.14 + spec.bass * 0.14})`);
        glow.addColorStop(0.5, `rgba(5, 213, 148, ${0.10 + spec.mid * 0.10})`);
        glow.addColorStop(1, 'rgba(0,0,0,0)');
      } else {
        glow.addColorStop(0, `rgba(5, 213, 148, ${0.08 + pulse * 0.10 + spec.bass * 0.10})`);
        glow.addColorStop(0.55, `rgba(56, 189, 248, ${0.04 + spec.mid * 0.06})`);
        glow.addColorStop(1, 'rgba(0,0,0,0)');
      }
      ctx.fillStyle = glow;
      ctx.fillRect(-30, -30, w + 60, h + 60);

      // Radial starfield radiating outward from center vinyl
      const maxStarR = Math.max(w, h) * 0.68;
      const spdMult = (this.overdriveActive ? 2.4 : 1.0) * (1 + spec.bass * 1.4);
      const starCols = ['#05d594', '#38bdf8', '#ffd166'];
      for (const s of this.stars) {
        s.dist += s.spd * dt * spdMult;
        if (s.dist > 1.05) {
          s.dist = 0.15;
          s.angle = Math.random() * Math.PI * 2;
        }
        const sr = this.vinylR + s.dist * (maxStarR - this.vinylR);
        const sx = this.cx + Math.cos(s.angle) * sr;
        const sy = this.cy + Math.sin(s.angle) * sr;
        ctx.globalAlpha = Math.min(0.65, s.dist * 0.75) * (this.overdriveActive ? 1.0 : 0.6);
        ctx.fillStyle = starCols[s.hueIdx];
        ctx.beginPath();
        ctx.arc(sx, sy, s.size * (0.6 + s.dist * 0.6), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // Quarter-beat radar pulses
      for (let i = this.radarPulses.length - 1; i >= 0; i--) {
        const rp = this.radarPulses[i];
        rp.r += 240 * dt;
        rp.alpha -= dt * 0.34;
        if (rp.alpha <= 0 || rp.r > this.spawnR * 1.1) {
          this.radarPulses.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.globalAlpha = rp.alpha;
        ctx.beginPath();
        ctx.arc(this.cx, this.cy, rp.r, 0, Math.PI * 2);
        ctx.strokeStyle = rp.color;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.restore();
      }
    }

    _renderOrbitRing(ctx, songTime, pulse) {
      const outerR = this.orbitR * 1.65;

      // Outer perimeter guide + live Song Progress Arc
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, outerR, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.04)';
      ctx.lineWidth = 2;
      ctx.stroke();

      if (songTime > 0 && this.duration > 0) {
        const songProg = Math.max(0, Math.min(1, songTime / this.duration));
        ctx.beginPath();
        ctx.arc(this.cx, this.cy, outerR, -Math.PI * 0.5, -Math.PI * 0.5 + Math.PI * 2 * songProg);
        ctx.strokeStyle = this.overdriveActive ? 'rgba(255, 209, 102, 0.35)' : 'rgba(5, 213, 148, 0.25)';
        ctx.lineWidth = 2.5;
        ctx.stroke();
      }

      // Main judgment orbit ring
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, this.orbitR + pulse * 3, 0, Math.PI * 2);
      ctx.strokeStyle = this.overdriveActive
        ? `rgba(255, 209, 102, ${0.32 + pulse * 0.22})`
        : `rgba(255, 255, 255, ${0.18 + pulse * 0.16})`;
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }

    _renderAimLockGlint(ctx, songTime) {
      let nextNote = null;
      for (const n of this.notes) {
        if (n.judged || n.type === 'wave' || n.type === 'ribbon') continue;
        const dt = n.time - songTime;
        if (dt > 0.34) break;
        if (dt >= -0.04) {
          nextNote = n;
          break;
        }
      }
      if (!nextNote) return;

      const aligned = angleDiff(this.paddleAngle, nextNote.angle) <= this.paddleArcRad * 0.58;
      if (!aligned) return;

      ctx.save();
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, this.orbitR, nextNote.angle - 0.16, nextNote.angle + 0.16);
      ctx.strokeStyle = nextNote.type === 'click' ? 'rgba(255, 209, 102, 0.65)' : 'rgba(5, 213, 148, 0.55)';
      ctx.lineWidth = 18;
      ctx.lineCap = 'round';
      ctx.stroke();
      ctx.restore();
    }

    _renderVinylCenter(ctx, spec) {
      // 64-bar radial Aurora EQ visualizer
      if (spec.bins) {
        const bars = 64;
        for (let i = 0; i < bars; i++) {
          const ang = (Math.PI * 2 * i) / bars - Math.PI * 0.5;
          const v = (spec.bins[i % spec.bins.length] || 0) / 255;
          const len = 4 + v * (this.orbitR - this.vinylR) * 0.64;
          const r0 = this.vinylR + 12;
          const r1 = r0 + len;
          ctx.strokeStyle = this.overdriveActive
            ? (i % 2 === 0 ? 'rgba(255, 209, 102, 0.65)' : 'rgba(5, 213, 148, 0.65)')
            : (i % 2 === 0 ? 'rgba(5, 213, 148, 0.55)' : 'rgba(56, 189, 248, 0.55)');
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.moveTo(this.cx + Math.cos(ang) * r0, this.cy + Math.sin(ang) * r0);
          ctx.lineTo(this.cx + Math.cos(ang) * r1, this.cy + Math.sin(ang) * r1);
          ctx.stroke();
        }
      }

      // Overdrive Charge Progress Arc around vinyl edge
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, this.vinylR + 6, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
      ctx.lineWidth = 3.5;
      ctx.stroke();

      if (this.overdrive > 0) {
        const pct = Math.min(1, this.overdrive / 100);
        ctx.beginPath();
        ctx.arc(this.cx, this.cy, this.vinylR + 6, -Math.PI * 0.5, -Math.PI * 0.5 + Math.PI * 2 * pct);
        ctx.strokeStyle = this.overdriveActive ? '#ffd166' : '#05d594';
        ctx.lineWidth = 4;
        ctx.lineCap = 'round';
        ctx.stroke();
      }

      // Rotating vinyl disc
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

      ctx.beginPath();
      ctx.arc(this.cx, this.cy, this.vinylR, 0, Math.PI * 2);
      ctx.strokeStyle = this.overdriveActive ? '#ffd166' : 'rgba(255, 255, 255, 0.3)';
      ctx.lineWidth = 2.5;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(this.cx, this.cy, 12, 0, Math.PI * 2);
      ctx.fillStyle = '#06090e';
      ctx.fill();
      ctx.strokeStyle = this.overdriveActive ? '#ffd166' : 'rgba(5, 213, 148, 0.7)';
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    _renderIncomingNotes(ctx, songTime) {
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

        const tailR = r + 28;
        const tx = this.cx + Math.cos(n.angle) * tailR;
        const ty = this.cy + Math.sin(n.angle) * tailR;
        ctx.strokeStyle = n.type === 'click'
          ? 'rgba(255, 209, 102, 0.55)'
          : (this.overdriveActive ? 'rgba(255, 209, 102, 0.45)' : (n.band === 'low' ? 'rgba(5, 213, 148, 0.45)' : 'rgba(56, 189, 248, 0.45)'));
        ctx.lineWidth = n.type === 'click' ? 4.5 : 3;
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.lineTo(x, y);
        ctx.stroke();

        if (n.type === 'click') {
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
          ctx.fillText('KLIK', 0, -21);
        } else {
          const col = this.overdriveActive ? '#ffd166' : (n.band === 'low' ? '#05d594' : '#38bdf8');
          ctx.beginPath();
          ctx.arc(x, y, 13.5, 0, Math.PI * 2);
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
      ctx.lineWidth = 11;
      ctx.strokeStyle = n.hit ? 'rgba(5, 213, 148, 0.8)' : 'rgba(56, 189, 248, 0.58)';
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
      for (let i = this.paddleTrail.length - 1; i >= 0; i--) {
        const tr = this.paddleTrail[i];
        tr.alpha -= dt * 5.2;
        if (tr.alpha <= 0) {
          this.paddleTrail.splice(i, 1);
          continue;
        }
        ctx.beginPath();
        ctx.arc(this.cx, this.cy, this.orbitR, tr.angle - this.paddleArcRad * 0.42, tr.angle + this.paddleArcRad * 0.42);
        ctx.strokeStyle = this.overdriveActive
          ? `rgba(255, 209, 102, ${tr.alpha * 0.28})`
          : `rgba(56, 189, 248, ${tr.alpha * 0.24})`;
        ctx.lineWidth = 9;
        ctx.lineCap = 'round';
        ctx.stroke();
      }

      const halfArc = this.paddleArcRad * 0.5;
      const startA = this.paddleAngle - halfArc;
      const endA = this.paddleAngle + halfArc;

      ctx.save();
      // Subtle radial laser aim-line from vinyl center through deflector arc
      ctx.beginPath();
      ctx.moveTo(this.cx + Math.cos(this.paddleAngle) * (this.vinylR + 4), this.cy + Math.sin(this.paddleAngle) * (this.vinylR + 4));
      ctx.lineTo(this.cx + Math.cos(this.paddleAngle) * (this.orbitR - 6), this.cy + Math.sin(this.paddleAngle) * (this.orbitR - 6));
      ctx.strokeStyle = this.overdriveActive ? 'rgba(255, 209, 102, 0.22)' : 'rgba(56, 189, 248, 0.16)';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(this.cx + Math.cos(this.paddleAngle) * (this.orbitR + 8), this.cy + Math.sin(this.paddleAngle) * (this.orbitR + 8));
      ctx.lineTo(this.mouseX, this.mouseY);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Glowing Crescent Slash Flare when clicking
      if (this.slashFlash > 0.05) {
        const flareR = this.orbitR + (1 - this.slashFlash) * 42;
        ctx.globalAlpha = this.slashFlash;
        ctx.beginPath();
        ctx.arc(this.cx, this.cy, flareR, startA - 0.18, endA + 0.18);
        ctx.strokeStyle = '#ffd166';
        ctx.lineWidth = 6 * this.slashFlash;
        ctx.lineCap = 'round';
        ctx.stroke();
        ctx.globalAlpha = 1;
      }

      // Main Orbital Deflector Arc
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, this.orbitR, startA, endA);
      ctx.lineCap = 'round';
      ctx.lineWidth = 11 + this.catchFlash * 5 + this.slashFlash * 6;
      ctx.strokeStyle = this.slashFlash > 0.15 ? '#ffd166' : (this.overdriveActive ? '#ffd166' : '#05d594');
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
        sw.alpha -= dt * 2.7;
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
        p.alpha -= dt * 2.5;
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
        if (pop.sub) {
          ctx.font = '700 10px "Plus Jakarta Sans", sans-serif';
          ctx.fillStyle = '#e2e8f0';
          ctx.fillText(pop.sub, pop.x, pop.y + 12);
        }
        ctx.globalAlpha = 1;
      }

      for (let i = this.milestones.length - 1; i >= 0; i--) {
        const m = this.milestones[i];
        m.y -= 14 * dt;
        m.alpha -= dt * 0.75;
        if (m.alpha <= 0) {
          this.milestones.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.globalAlpha = Math.min(1, m.alpha);
        ctx.font = '800 18px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = m.color;
        ctx.fillText(m.text, this.cx, m.y);
        ctx.restore();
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

    _renderLeadIn(ctx, songTime) {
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
