/**
 * AuraBeat Orbital Engine v3 — True Beatblock-Grade 360° Paddle Experience
 * Composes window.OrbitalCore subsystems with:
 *  - Authentic tight Beatblock center proportions (compact Cranky/Aura-Core + close chunky shield + long runway)
 *  - Per-song Beatblock arcade color theme + rotating geometric beat polygons
 *  - 2-Hit Parabolic Rebound Bounce notes, Dual-Paddle Chorus Mode, Inverse 180°, Side Slam, Mine & Wave
 *  - Physical kinetic block deflection debris + directional spring knockback on Cranky core & shield
 *  - Custom neon orbital reticle, Manual Right-Click/Shift Overdrive & HP/Shield survival
 */
(function (global) {
  'use strict';

  const Core = global.OrbitalCore;
  if (!Core) {
    throw new Error('OrbitalCore must be loaded before orbital-engine.js');
  }

  const {
    OrbitalMath,
    PaddlePhysics,
    OrbitalChartEngine,
    OrbitalJudgmentEngine,
    OrbitalNoteProcessor,
    pickTheme,
    clamp
  } = Core;

  class OrbitalEngine {
    constructor(opts) {
      this.canvas = opts.canvas;
      this.ctx = this.canvas.getContext('2d', { alpha: false, desynchronized: true }) || this.canvas.getContext('2d');
      this.sound = opts.soundEngine;
      this.noFail = Boolean(opts.noFail);
      this.onHudUpdate = opts.onHudUpdate || (() => {});
      this.onFinish = opts.onFinish || (() => {});
      this.onPause = opts.onPause || (() => {});

      this.chart = new OrbitalChartEngine(opts.chart, opts.noteSpeed || 1.0);
      this.paddle = new PaddlePhysics({ paddleArcDeg: this.chart.paddleArcDeg });
      this.judgment = new OrbitalJudgmentEngine({
        ...this.chart.windows,
        noFail: this.noFail
      });
      this.processor = new OrbitalNoteProcessor(this.chart);
      this.notes = this.chart.cloneForRun();

      this.bpm = this.chart.bpm;
      this.beatOffset = this.chart.beatOffset;
      this.duration = this.chart.duration;
      this.approachSec = this.chart.approachSec;
      this.theme = pickTheme(`${opts.coverUrl || ''}_${this.bpm}_${this.chart.difficulty || ''}`);

      this.mouseX = 640;
      this.mouseY = 200;
      this.slashFlash = 0;
      this.catchFlash = 0;
      this.screenShake = 0;
      this.vinylRotation = 0;
      this.timingErrorAlpha = 0;
      this.lastBeatIndex = -999;

      // Cranky / Aura-Core Mascot state
      this.coreMood = 'idle'; // idle | happy | hurt | overdrive
      this.coreMoodTimer = 0;
      this.blinkTimer = 2.6;
      this.isBlinking = false;

      this.keysDown = new Set();
      this.particles = [];
      this.deflectedBlocks = [];
      this.shockwaves = [];
      this.radarPulses = [];
      this.popups = [];
      this.milestones = [];
      this.paddleTrail = [];
      this.stars = this._initRadialStars(64);

      this.coverImg = null;
      if (opts.coverUrl) {
        const img = new Image();
        img.referrerPolicy = 'no-referrer';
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
      this.cx = 640;
      this.cy = 374;
      this.orbitR = 78;
      this.vinylR = 46;
      this.spawnR = 390;

      this._onResize = this._resize.bind(this);
      this._onMouseMove = this._handleMouseMove.bind(this);
      this._onMouseDown = this._handleMouseDown.bind(this);
      this._onKeyDown = this._handleKeyDown.bind(this);
      this._onKeyUp = this._handleKeyUp.bind(this);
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
          size: 1.0 + Math.random() * 2.0,
          hueIdx: i % 3
        });
      }
      return list;
    }

    start() {
      this._resize();
      this.notes = this.chart.cloneForRun();
      this.paddle.reset(-Math.PI * 0.5);
      this.judgment.reset();
      this.particles = [];
      this.deflectedBlocks = [];
      this.shockwaves = [];
      this.radarPulses = [];
      this.popups = [];
      this.milestones = [];
      this.paddleTrail = [];
      this.coreMood = 'idle';
      this.coreMoodTimer = 0;
      this.canvas.style.cursor = 'none';

      window.addEventListener('resize', this._onResize);
      window.addEventListener('mousemove', this._onMouseMove);
      this.canvas.addEventListener('mousedown', this._onMouseDown);
      this.canvas.addEventListener('contextmenu', this._onContextMenu);
      window.addEventListener('keydown', this._onKeyDown);
      window.addEventListener('keyup', this._onKeyUp);

      this.running = true;
      this.paused = false;
      this.finished = false;
      this._lastFrameMs = 0;
      this.sound.startSong(this.sound.currentBuffer, 2.0);
      this._emitHud();
      this.rafId = requestAnimationFrame(this._loop);
    }

    pause() {
      if (!this.running || this.paused) return;
      this.paused = true;
      this._lastFrameMs = 0;
      this.keysDown.clear();
      this.canvas.style.cursor = 'default';
      this.sound.pauseSong();
    }

    resume() {
      if (!this.running || !this.paused) return;
      this.paused = false;
      this._lastFrameMs = 0;
      this.canvas.style.cursor = 'none';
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
      window.removeEventListener('keyup', this._onKeyUp);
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
      // Authentic Beatblock Tight Proportions: compact core + close paddle + wide runway
      const minDim = Math.min(this.width, this.height);
      this.vinylR = clamp(minDim * 0.068, 36, 54);
      this.orbitR = clamp(minDim * 0.118, 66, 94);
      this.spawnR = clamp(minDim * 0.56, 260, 460);
    }

    _handleMouseMove(e) {
      const rect = this.canvas.getBoundingClientRect();
      this.mouseX = e.clientX - rect.left;
      this.mouseY = e.clientY - rect.top;
      const dx = this.mouseX - this.cx;
      const dy = this.mouseY - this.cy;
      if (Math.hypot(dx, dy) > 6) {
        const songTime = this.sound ? this.sound.getSongTime() : 0;
        const dt = this._lastFrameMs ? clamp((performance.now() - this._lastFrameMs) / 1000, 0.004, 0.04) : (1 / 60);
        this.paddle.setAngle(Math.atan2(dy, dx), dt, songTime);
        this.paddleTrail.push({ angle: this.paddle.angle, alpha: 1 });
        if (this.paddleTrail.length > 16) this.paddleTrail.shift();
      }
    }

    _handleMouseDown(e) {
      if (!this.running || this.paused || this.finished) return;
      this._handleMouseMove(e);
      if (e.button === 2) {
        e.preventDefault();
        this._tryActivateOverdrive();
        return;
      }
      this._triggerAction();
    }

    _handleKeyDown(e) {
      if (e.repeat) return;
      if (e.code === 'Escape') {
        e.preventDefault();
        this.onPause();
        return;
      }
      if (!this.running || this.paused || this.finished) return;
      this.keysDown.add(e.code);
      if (e.code === 'Space' || e.code === 'KeyZ' || e.code === 'KeyX') {
        e.preventDefault();
        this._triggerAction();
      } else if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
        e.preventDefault();
        this._tryActivateOverdrive();
      }
    }

    _handleKeyUp(e) {
      this.keysDown.delete(e.code);
    }

    _tryActivateOverdrive() {
      if (this.judgment.activateOverdrive()) {
        this.sound.playSfx('fever');
        this.screenShake = 7;
        this.shockwaves.push({ r: this.vinylR, maxR: this.spawnR, color: this.theme.accent, alpha: 1 });
        this._spawnRingBurst(this.theme.accent, 28);
        this.milestones.push({
          text: 'AURORA OVERDRIVE x2!',
          color: this.theme.accent,
          y: this.cy - this.orbitR - 58,
          alpha: 1.5
        });
        this._emitHud();
      }
    }

    _triggerAction() {
      const songTime = this.sound.getSongTime();
      this.slashFlash = 1.0;
      const events = this.processor.handleActionInput(songTime, this.paddle, this.judgment);
      if (events.length === 0) {
        this.sound.playSfx('uiClick', 0.42);
      } else {
        this._processEvents(events);
      }
    }

    _spawnDeflectedBlock(angle, color, shape = 'square') {
      if (this.deflectedBlocks.length >= 40) this.deflectedBlocks.shift();
      const spread = (Math.random() - 0.5) * 0.65;
      const outAng = angle + spread;
      const spd = 220 + Math.random() * 140;
      this.deflectedBlocks.push({
        x: this.cx + Math.cos(angle) * (this.orbitR + 6),
        y: this.cy + Math.sin(angle) * (this.orbitR + 6),
        vx: Math.cos(outAng) * spd,
        vy: Math.sin(outAng) * spd,
        rot: angle,
        vrot: (Math.random() > 0.5 ? 1 : -1) * (5 + Math.random() * 7),
        size: 15,
        color,
        shape,
        alpha: 1.0
      });
    }

    _processEvents(events) {
      if (!events || events.length === 0) return;
      let dirty = false;

      for (const ev of events) {
        dirty = true;
        const hx = this.cx + Math.cos(ev.angle || 0) * this.orbitR;
        const hy = this.cy + Math.sin(ev.angle || 0) * this.orbitR;

        if (ev.kind === 'hold-tick') {
          this.sound.playSfx('sliderTick', 0.72);
          this._spawnParticles(hx, hy, this.judgment.overdriveActive ? this.theme.accent : this.theme.secondary, 3);
          continue;
        }

        if (ev.kind === 'mine-dodge') {
          this.popups.push({ text: '+50', sub: '', color: '#94a3b8', x: hx, y: hy - 14, alpha: 0.75 });
          continue;
        }

        if (ev.kind === 'mine-hit') {
          this.sound.playSfx('miss', 0.9);
          this.coreMood = 'hurt';
          this.coreMoodTimer = 0.55;
          this.screenShake = 9;
          this.shockwaves.push({ r: this.orbitR, maxR: this.orbitR + 95, color: '#f43f5e', alpha: 1 });
          this._spawnParticles(hx, hy, '#f43f5e', 18);
          this.popups.push({ text: 'BOOM!', sub: 'KENA RANJAU', color: '#f43f5e', x: hx, y: hy - 18, alpha: 1.2 });
          continue;
        }

        if (ev.kind === 'miss') {
          this.coreMood = 'hurt';
          this.coreMoodTimer = 0.42;
          this.screenShake = Math.max(this.screenShake, 4.5);
          this.popups.push({ text: 'MISS', sub: ev.subTag || '', color: '#f43f5e', x: hx, y: hy - 16, alpha: 1 });
          continue;
        }

        // Hit or bounce-rebound event
        this.catchFlash = 0.9;
        this.timingErrorAlpha = 0.95;
        this.coreMood = 'happy';
        this.coreMoodTimer = 0.28;

        const isBounceRebound = ev.kind === 'bounce-rebound';
        const isPerfPlus = ev.tier === 'PERFECT+';
        const isPerf = ev.tier === 'PERFECT' || isPerfPlus;
        let color = isPerfPlus || this.judgment.overdriveActive
          ? this.theme.accent
          : (isPerf ? this.theme.primary : this.theme.secondary);
        if (ev.noteType === 'inverse') color = '#c084fc';
        else if (ev.noteType === 'side') color = '#fb923c';
        else if (ev.noteType === 'bounce') color = this.theme.bounce;

        if (ev.noteType === 'wave') {
          this.screenShake = Math.max(this.screenShake, 8);
          this.sound.playSfx(isPerf ? 'fever' : 'hitGood');
          this.shockwaves.push({ r: this.orbitR, maxR: this.spawnR, color: this.theme.accent, alpha: 1 });
          this._spawnRingBurst(this.theme.accent, 28);
        } else if (ev.noteType === 'bounce' || ev.noteType === 'inverse' || ev.noteType === 'side') {
          this.sound.playSfx(isPerf ? 'spinTick' : 'hitGood', 0.86);
        } else {
          this.sound.playSfx(isPerf ? 'hitPerfect' : 'hitGood', 0.74);
        }

        if (!isBounceRebound && (ev.noteType === 'block' || ev.noteType === 'bounce' || ev.noteType === 'inverse' || ev.noteType === 'side')) {
          this._spawnDeflectedBlock(ev.angle, color, ev.noteType === 'inverse' ? 'diamond' : 'square');
        }

        this.shockwaves.push({ r: this.orbitR, maxR: this.orbitR + 38, color, alpha: 0.75 });
        this._spawnParticles(hx, hy, color, isPerf ? 12 : 8, ev.noteType === 'block' || ev.noteType === 'inverse');
        this.popups.push({ text: ev.tier, sub: ev.subTag || '', color, x: hx, y: hy - 16, alpha: 1 });

        if (ev.justReadyOd) {
          this.sound.playSfx('spinTick', 0.95);
          this.milestones.push({
            text: 'OVERDRIVE SIAP! (KLIK KANAN / SHIFT)',
            color: this.theme.accent,
            y: this.cy - this.orbitR - 58,
            alpha: 1.6
          });
        } else if (ev.milestoneLabel) {
          this.sound.playSfx('spinTick', 0.9);
          this._spawnRingBurst(this.theme.secondary, 18);
          this.milestones.push({
            text: ev.milestoneLabel,
            color: this.theme.secondary,
            y: this.cy - this.orbitR - 58,
            alpha: 1.4
          });
        }
      }

      if (dirty) {
        this._emitHud();
        if (this.judgment.failed && !this.finished) {
          this._finishSong();
        }
      }
    }

    _spawnParticles(x, y, color, count, square = false) {
      if (this.particles.length >= 90) return;
      const allow = Math.min(count, 90 - this.particles.length);
      for (let i = 0; i < allow; i++) {
        const ang = (Math.PI * 2 * i) / allow + (Math.random() - 0.5) * 0.45;
        const spd = 95 + Math.random() * 210;
        this.particles.push({
          x,
          y,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd,
          r: 2.5 + Math.random() * 3.5,
          color,
          square,
          alpha: 1
        });
      }
    }

    _spawnRingBurst(color, count) {
      for (let i = 0; i < count; i++) {
        if (this.particles.length >= 90) break;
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
          square: true,
          alpha: 1
        });
      }
    }

    _emitHud() {
      this._lastHudEmitMs = performance.now();
      this.onHudUpdate({
        score: this.judgment.score,
        combo: this.judgment.combo,
        maxCombo: this.judgment.maxCombo,
        accuracy: this.judgment.getAccuracy(),
        hp: Math.round(this.judgment.hp),
        maxHp: this.judgment.maxHp,
        overdrive: Math.round(this.judgment.overdrive),
        overdriveReady: this.judgment.overdriveReady,
        overdriveActive: this.judgment.overdriveActive,
        isFullCombo: this.judgment.isFullCombo,
        perfect: this.judgment.perfect,
        good: this.judgment.good,
        miss: this.judgment.miss
      });
    }

    _finishSong() {
      if (this.finished) return;
      this.finished = true;
      this.running = false;
      this.canvas.style.cursor = 'default';
      this.sound.stopSong();
      this.onFinish(this.judgment.getResultSummary());
    }

    _tick(nowMs) {
      if (!this.running || this.paused || this.finished) return;

      const ctx = this.ctx;
      const w = this.width;
      const h = this.height;
      const songTime = this.sound.getSongTime();
      const dt = this._lastFrameMs ? clamp((nowMs - this._lastFrameMs) / 1000, 0.001, 0.05) : (1 / 60);
      this._lastFrameMs = nowMs;

      if (this.keysDown.has('ArrowLeft') || this.keysDown.has('KeyA')) {
        this.paddle.applyKeyboardSteer(-1, dt, songTime);
        this.paddleTrail.push({ angle: this.paddle.angle, alpha: 0.9 });
        if (this.paddleTrail.length > 16) this.paddleTrail.shift();
      }
      if (this.keysDown.has('ArrowRight') || this.keysDown.has('KeyD')) {
        this.paddle.applyKeyboardSteer(1, dt, songTime);
        this.paddleTrail.push({ angle: this.paddle.angle, alpha: 0.9 });
        if (this.paddleTrail.length > 16) this.paddleTrail.shift();
      }

      this.paddle.stepRecoil(dt);

      const odStatus = this.judgment.updateOverdrive(dt);
      if (odStatus === 'auto-activated') {
        this.sound.playSfx('fever');
        this.shockwaves.push({ r: this.vinylR, maxR: this.spawnR, color: this.theme.accent, alpha: 1 });
        this._spawnRingBurst(this.theme.accent, 24);
        this.milestones.push({ text: 'AURORA OVERDRIVE x2!', color: this.theme.accent, y: this.cy - this.orbitR - 58, alpha: 1.5 });
      }
      if ((this.judgment.overdriveActive || this.judgment.overdriveReady) && nowMs - this._lastHudEmitMs > 110) {
        this._emitHud();
      }

      this.blinkTimer -= dt;
      if (this.blinkTimer <= 0) {
        if (!this.isBlinking) {
          this.isBlinking = true;
          this.blinkTimer = 0.11;
        } else {
          this.isBlinking = false;
          this.blinkTimer = 2.2 + Math.random() * 2.4;
        }
      }
      if (this.coreMoodTimer > 0) {
        this.coreMoodTimer -= dt;
        if (this.coreMoodTimer <= 0) this.coreMood = 'idle';
      }

      if (songTime >= 0) {
        const beatIdx = Math.floor(((songTime - this.beatOffset) * this.bpm) / 60);
        if (beatIdx > this.lastBeatIndex) {
          this.lastBeatIndex = beatIdx;
          this.radarPulses.push({
            r: this.orbitR,
            alpha: this.judgment.overdriveActive ? 0.36 : 0.18,
            color: this.judgment.overdriveActive ? this.theme.accent : this.theme.secondary
          });
        }
      }

      const events = this.processor.update(this.notes, songTime, dt, this.paddle, this.judgment);
      this._processEvents(events);
      if (this.finished) return;

      if (songTime > this.duration + 1.0) {
        this._finishSong();
        return;
      }

      this.slashFlash = Math.max(0, this.slashFlash - dt * 5.8);
      this.catchFlash = Math.max(0, this.catchFlash - dt * 4.8);
      this.screenShake = Math.max(0, this.screenShake - dt * 28);
      this.timingErrorAlpha = Math.max(0, this.timingErrorAlpha - dt * 1.1);
      if (songTime >= 0) {
        this.vinylRotation += (this.bpm / 60) * dt * (this.judgment.overdriveActive ? 0.85 : 0.45);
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
      this._renderAuraCoreCenter(ctx, spec, pulse);
      this._renderIncomingNotes(ctx, songTime);
      this._renderPaddle(ctx, dt);
      this._renderEffects(ctx, dt);
      this._renderTimingMeter(ctx, w, h);
      this._renderCustomReticle(ctx);
      this._renderLeadIn(ctx, songTime);

      ctx.restore();
      this.rafId = requestAnimationFrame(this._loop);
    }

    _renderBackdrop(ctx, w, h, songTime, dt, spec, pulse) {
      ctx.fillStyle = this.theme.bg;
      ctx.fillRect(-30, -30, w + 60, h + 60);

      if (this.coverImg) {
        ctx.save();
        ctx.globalAlpha = this.judgment.overdriveActive ? 0.20 : 0.13;
        const scale = Math.max(w / this.coverImg.width, h / this.coverImg.height);
        const dw = this.coverImg.width * scale;
        const dh = this.coverImg.height * scale;
        ctx.drawImage(this.coverImg, (w - dw) * 0.5, (h - dh) * 0.5, dw, dh);
        ctx.restore();

        const dark = ctx.createRadialGradient(this.cx, this.cy, this.orbitR, this.cx, this.cy, Math.max(w, h) * 0.65);
        dark.addColorStop(0, 'rgba(5, 8, 15, 0.50)');
        dark.addColorStop(1, 'rgba(5, 8, 15, 0.94)');
        ctx.fillStyle = dark;
        ctx.fillRect(-30, -30, w + 60, h + 60);
      }

      // Rotating geometric Beatblock background octagon rings
      ctx.save();
      ctx.translate(this.cx, this.cy);
      ctx.rotate(songTime * 0.14);
      ctx.strokeStyle = this.theme.grid;
      ctx.lineWidth = 1.5;
      for (const scalePoly of [1.8, 3.1]) {
        const polyR = this.orbitR * scalePoly + pulse * 6;
        ctx.beginPath();
        for (let v = 0; v < 8; v++) {
          const va = (v * Math.PI) / 4;
          const vx = Math.cos(va) * polyR;
          const vy = Math.sin(va) * polyR;
          if (v === 0) ctx.moveTo(vx, vy);
          else ctx.lineTo(vx, vy);
        }
        ctx.closePath();
        ctx.stroke();
      }
      ctx.restore();

      if (this.judgment.overdriveActive || this.paddle.dualActive || spec.bass > 0.52) {
        const beamCount = 6;
        const beamAlpha = this.judgment.overdriveActive ? 0.09 : clamp((spec.bass - 0.50) * 0.14, 0.04, 0.08);
        ctx.save();
        ctx.globalAlpha = beamAlpha;
        ctx.fillStyle = this.judgment.overdriveActive ? this.theme.accent : this.theme.secondary;
        for (let b = 0; b < beamCount; b++) {
          const a = songTime * 0.45 + (b * Math.PI * 2) / beamCount;
          ctx.beginPath();
          ctx.moveTo(this.cx, this.cy);
          ctx.arc(this.cx, this.cy, this.spawnR * 1.25, a - 0.07, a + 0.07);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
      }

      const maxStarR = Math.max(w, h) * 0.68;
      const spdMult = (this.judgment.overdriveActive ? 2.4 : 1.0) * (1 + spec.bass * 1.4);
      const starCols = [this.theme.primary, this.theme.secondary, this.theme.accent];
      for (const s of this.stars) {
        s.dist += s.spd * dt * spdMult;
        if (s.dist > 1.05) {
          s.dist = 0.15;
          s.angle = Math.random() * Math.PI * 2;
        }
        const sr = this.orbitR + s.dist * (maxStarR - this.orbitR);
        const sx = this.cx + Math.cos(s.angle) * sr;
        const sy = this.cy + Math.sin(s.angle) * sr;
        ctx.globalAlpha = Math.min(0.60, s.dist * 0.72) * (this.judgment.overdriveActive ? 1.0 : 0.58);
        ctx.fillStyle = starCols[s.hueIdx];
        ctx.beginPath();
        ctx.arc(sx, sy, s.size * (0.6 + s.dist * 0.6), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      for (let i = this.radarPulses.length - 1; i >= 0; i--) {
        const rp = this.radarPulses[i];
        rp.r += 240 * dt;
        rp.alpha -= dt * 0.36;
        if (rp.alpha <= 0 || rp.r > this.spawnR * 1.15) {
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
      const outerR = Math.min(this.spawnR * 0.85, this.orbitR * 2.8);

      // Clean outer runway perimeter + live song progress ring
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, outerR, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
      ctx.lineWidth = 2;
      ctx.stroke();

      if (songTime > 0 && this.duration > 0) {
        const songProg = clamp(songTime / this.duration, 0, 1);
        ctx.beginPath();
        ctx.arc(this.cx, this.cy, outerR, -Math.PI * 0.5, -Math.PI * 0.5 + Math.PI * 2 * songProg);
        ctx.strokeStyle = this.judgment.overdriveActive ? this.theme.accent : this.theme.primary;
        ctx.globalAlpha = 0.28;
        ctx.lineWidth = 2.5;
        ctx.stroke();
        ctx.globalAlpha = 1;
      }

      // Main judgment orbit ring hugging the paddle
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, this.orbitR + pulse * 2.2, 0, Math.PI * 2);
      ctx.strokeStyle = this.paddle.dualActive
        ? 'rgba(255, 209, 102, 0.45)'
        : (this.judgment.overdriveActive ? 'rgba(255, 209, 102, 0.35)' : 'rgba(255, 255, 255, 0.22)');
      ctx.lineWidth = 2.4;
      ctx.stroke();
    }

    _renderAimLockGlint(ctx, songTime) {
      let nextNote = null;
      for (const n of this.notes) {
        if (n.judged || n.type === 'wave' || n.type === 'hold' || n.type === 'mine') continue;
        const targetT = (n.type === 'bounce' && n.bounceStage === 1) ? n.reboundTime : n.time;
        const dt = targetT - songTime;
        if (dt > 0.34) break;
        if (dt >= -0.04) {
          nextNote = n;
          break;
        }
      }
      if (!nextNote) return;

      const targetAng = nextNote.type === 'inverse'
        ? nextNote.exitAngle
        : ((nextNote.type === 'bounce' && nextNote.bounceStage === 1) ? nextNote.reboundAngle : nextNote.angle);
      const aligned = this.paddle.coversAngle(targetAng, 1.15);
      if (!aligned) return;

      ctx.save();
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, this.orbitR, targetAng - 0.18, targetAng + 0.18);
      ctx.strokeStyle = nextNote.type === 'inverse'
        ? 'rgba(192, 132, 252, 0.72)'
        : (nextNote.type === 'side' ? 'rgba(251, 146, 60, 0.72)' : 'rgba(255, 255, 255, 0.38)');
      ctx.lineWidth = 14;
      ctx.lineCap = 'round';
      ctx.stroke();
      ctx.restore();
    }

    _renderAuraCoreCenter(ctx, spec, pulse) {
      const coreX = this.cx + this.paddle.coreOffsetX;
      const coreY = this.cy + this.paddle.coreOffsetY;

      // Subtle compact radial EQ halo hugging core
      if (spec.bins) {
        const bars = 48;
        for (let i = 0; i < bars; i++) {
          const ang = (Math.PI * 2 * i) / bars - Math.PI * 0.5;
          const v = (spec.bins[i % spec.bins.length] || 0) / 255;
          const len = 3 + v * Math.max(8, (this.orbitR - this.vinylR) * 0.42);
          const r0 = this.vinylR + 5;
          const r1 = r0 + len;
          ctx.strokeStyle = this.judgment.overdriveActive ? this.theme.accent : (i % 2 === 0 ? this.theme.primary : this.theme.secondary);
          ctx.globalAlpha = 0.42;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(coreX + Math.cos(ang) * r0, coreY + Math.sin(ang) * r0);
          ctx.lineTo(coreX + Math.cos(ang) * r1, coreY + Math.sin(ang) * r1);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }

      // Overdrive Charge Arc around core edge
      if (this.judgment.overdrive > 0) {
        const pct = clamp(this.judgment.overdrive / 100, 0, 1);
        ctx.beginPath();
        ctx.arc(coreX, coreY, this.vinylR + 4, -Math.PI * 0.5, -Math.PI * 0.5 + Math.PI * 2 * pct);
        ctx.strokeStyle = (this.judgment.overdriveActive || this.judgment.overdriveReady) ? this.theme.accent : this.theme.primary;
        ctx.lineWidth = 3;
        ctx.lineCap = 'round';
        ctx.stroke();
      }

      const coreR = this.vinylR * (1 + pulse * 0.06);
      ctx.save();
      ctx.beginPath();
      ctx.arc(coreX, coreY, coreR, 0, Math.PI * 2);
      ctx.clip();

      ctx.save();
      ctx.translate(coreX, coreY);
      ctx.rotate(this.vinylRotation);
      if (this.coverImg) {
        const s = (coreR * 2) / Math.min(this.coverImg.width, this.coverImg.height);
        ctx.globalAlpha = 0.45;
        ctx.drawImage(this.coverImg, -this.coverImg.width * s * 0.5, -this.coverImg.height * s * 0.5, this.coverImg.width * s, this.coverImg.height * s);
      }
      ctx.restore();

      const gFace = ctx.createRadialGradient(coreX, coreY, coreR * 0.1, coreX, coreY, coreR);
      gFace.addColorStop(0, this.coreMood === 'hurt' ? 'rgba(127, 29, 29, 0.76)' : 'rgba(13, 24, 42, 0.68)');
      gFace.addColorStop(1, 'rgba(5, 8, 15, 0.90)');
      ctx.fillStyle = gFace;
      ctx.fillRect(coreX - coreR, coreY - coreR, coreR * 2, coreR * 2);
      ctx.restore();

      ctx.beginPath();
      ctx.arc(coreX, coreY, coreR, 0, Math.PI * 2);
      ctx.strokeStyle = this.coreMood === 'hurt'
        ? '#f43f5e'
        : (this.judgment.overdriveActive ? this.theme.accent : '#ffffff');
      ctx.lineWidth = 3;
      ctx.stroke();

      // Cranky-style expressive eyes looking directly toward paddle.angle
      const lookX = Math.cos(this.paddle.angle) * (coreR * 0.12);
      const lookY = Math.sin(this.paddle.angle) * (coreR * 0.10);
      const ex = coreX + lookX;
      const ey = coreY + lookY;
      const eyeSpread = coreR * 0.28;
      const eyeColor = this.coreMood === 'hurt'
        ? '#fda4af'
        : (this.judgment.overdriveActive ? this.theme.accent : '#f8fafc');

      ctx.save();
      ctx.strokeStyle = eyeColor;
      ctx.fillStyle = eyeColor;
      ctx.lineWidth = 2.6;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      if (this.coreMood === 'hurt') {
        for (const s of [-1, 1]) {
          const cxE = ex + s * eyeSpread;
          ctx.beginPath();
          ctx.moveTo(cxE - s * 5, ey - 5);
          ctx.lineTo(cxE + s * 3, ey - 1);
          ctx.lineTo(cxE - s * 5, ey + 4);
          ctx.stroke();
        }
      } else if (this.isBlinking) {
        for (const s of [-1, 1]) {
          ctx.beginPath();
          ctx.moveTo(ex + s * eyeSpread - 5, ey - 2);
          ctx.lineTo(ex + s * eyeSpread + 5, ey - 2);
          ctx.stroke();
        }
      } else if (this.coreMood === 'happy' || this.judgment.overdriveActive) {
        for (const s of [-1, 1]) {
          ctx.beginPath();
          ctx.arc(ex + s * eyeSpread, ey + 1, 5.5, Math.PI * 1.12, Math.PI * 1.88);
          ctx.stroke();
        }
      } else {
        for (const s of [-1, 1]) {
          ctx.beginPath();
          ctx.roundRect(ex + s * eyeSpread - 3.2, ey - 7, 6.4, 11, 3.2);
          ctx.fill();
        }
      }

      ctx.beginPath();
      if (this.coreMood === 'hurt') {
        ctx.arc(ex, ey + 10, 3.5, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.arc(ex, ey + 7, 4.2, 0.15 * Math.PI, 0.85 * Math.PI);
        ctx.stroke();
      }
      ctx.restore();
    }

    _renderIncomingNotes(ctx, songTime) {
      const upcoming = [];
      for (const n of this.notes) {
        if (n.judged || n.type === 'wave' || n.type === 'mine' || n.type === 'inverse' || n.bounceStage === 1) continue;
        const dt = n.time - songTime;
        if (dt > this.approachSec) break;
        if (dt >= -0.05) upcoming.push(n);
      }
      if (upcoming.length >= 2) {
        ctx.save();
        ctx.setLineDash([4, 6]);
        ctx.lineWidth = 1.4;
        for (let i = 0; i < upcoming.length - 1; i++) {
          const a = upcoming[i];
          const b = upcoming[i + 1];
          const ra = this.orbitR + OrbitalMath.approachCurve(Math.max(0, (a.time - songTime) / this.approachSec)) * (this.spawnR - this.orbitR);
          const rb = this.orbitR + OrbitalMath.approachCurve(Math.max(0, (b.time - songTime) / this.approachSec)) * (this.spawnR - this.orbitR);
          const angA = a.type === 'hold' ? a.endAngle : a.angle;
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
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

        if (n.type === 'bounce') {
          if (n.bounceStage === 1 || (n.time - songTime <= this.approachSec)) {
            this._renderBounce(ctx, n, songTime);
          }
          continue;
        }

        const dt = n.time - songTime;
        if (dt > this.approachSec) continue;

        if (n.type === 'wave') {
          const prog = 1 - Math.max(0, dt / this.approachSec);
          const r = this.spawnR - OrbitalMath.approachCurve(1 - prog) * (this.spawnR - this.orbitR);
          ctx.save();
          ctx.globalAlpha = Math.min(1, prog * 2);
          ctx.beginPath();
          ctx.arc(this.cx, this.cy, Math.max(this.orbitR * 0.7, r), 0, Math.PI * 2);
          ctx.strokeStyle = this.theme.accent;
          ctx.lineWidth = 4.5;
          ctx.stroke();

          ctx.font = '800 12.5px "Plus Jakarta Sans", sans-serif';
          ctx.textAlign = 'center';
          ctx.fillStyle = this.theme.accent;
          ctx.fillText('KLIK / SPASI GELOMBANG!', this.cx, this.cy - Math.max(this.orbitR, r) - 10);
          ctx.restore();
          continue;
        }

        if (n.type === 'hold') {
          this._renderHold(ctx, n, songTime);
          continue;
        }

        const u = dt / this.approachSec;

        if (n.type === 'inverse') {
          this._renderInverse(ctx, n, u);
          continue;
        }

        const curvedU = OrbitalMath.approachCurve(Math.max(-0.08, u));
        const r = this.orbitR + curvedU * (this.spawnR - this.orbitR);
        const x = this.cx + Math.cos(n.angle) * r;
        const y = this.cy + Math.sin(n.angle) * r;
        const fade = clamp((1.05 - u) * 3.0, 0.2, 1);

        if (n.type === 'mine') {
          this._renderMine(ctx, x, y, n.angle, fade, songTime);
          continue;
        }

        ctx.save();
        ctx.globalAlpha = fade;

        if (n.type === 'side') {
          const arrowR = this.orbitR + 14;
          const sweepSpan = 0.26 * (n.direction || 1);
          ctx.strokeStyle = 'rgba(251, 146, 60, 0.72)';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(this.cx, this.cy, arrowR, Math.min(n.angle, n.angle + sweepSpan), Math.max(n.angle, n.angle + sweepSpan));
          ctx.stroke();

          ctx.translate(x, y);
          ctx.rotate(n.angle + (n.direction > 0 ? Math.PI * 0.5 : -Math.PI * 0.5));
          ctx.fillStyle = '#fb923c';
          ctx.strokeStyle = '#fef3c7';
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          ctx.moveTo(13, 0);
          ctx.lineTo(-8, -9.5);
          ctx.lineTo(-3.5, 0);
          ctx.lineTo(-8, 9.5);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          ctx.restore();
          continue;
        }

        // Standard Beatblock rounded Block with crisp black arcade rim & white center
        const tailR = r + 24;
        const col = this.judgment.overdriveActive
          ? this.theme.accent
          : (n.band === 'low' ? this.theme.primary : this.theme.secondary);
        ctx.strokeStyle = col;
        ctx.globalAlpha = fade * 0.45;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(this.cx + Math.cos(n.angle) * tailR, this.cy + Math.sin(n.angle) * tailR);
        ctx.lineTo(x, y);
        ctx.stroke();
        ctx.globalAlpha = fade;

        ctx.translate(x, y);
        ctx.rotate(n.angle);
        ctx.fillStyle = col;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.roundRect(-11, -11, 22, 22, 4.5);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(-3.5, -3.5, 7, 7);
        ctx.restore();
      }
    }

    _renderBounce(ctx, n, songTime) {
      let x;
      let y;
      let rot;
      let fade = 1;

      if (n.bounceStage === 0) {
        const u = (n.time - songTime) / this.approachSec;
        const curvedU = OrbitalMath.approachCurve(Math.max(-0.08, u));
        const r = this.orbitR + curvedU * (this.spawnR - this.orbitR);
        x = this.cx + Math.cos(n.angle) * r;
        y = this.cy + Math.sin(n.angle) * r;
        rot = n.angle;
        fade = clamp((1.05 - u) * 3.0, 0.25, 1);

        // Preview parabolic rebound trajectory dot arc
        ctx.save();
        ctx.globalAlpha = fade * 0.45;
        ctx.setLineDash([4, 5]);
        ctx.strokeStyle = this.theme.bounce;
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (let s = 0; s <= 10; s++) {
          const p = s / 10;
          const rp = this.orbitR + Math.sin(p * Math.PI) * (this.orbitR * 1.45);
          const ap = OrbitalMath.lerpAngle(n.angle, n.reboundAngle, p);
          const px = this.cx + Math.cos(ap) * rp;
          const py = this.cy + Math.sin(ap) * rp;
          if (s === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
        ctx.restore();
      } else {
        // Stage 1: Airborne rebounding parabola from orbitR -> peak -> reboundAngle @ reboundTime
        const airDur = Math.max(0.1, n.reboundTime - n.time);
        const p = clamp((songTime - n.time) / airDur, 0, 1.05);
        const r = this.orbitR + Math.sin(clamp(p, 0, 1) * Math.PI) * (this.orbitR * 1.45);
        const ang = OrbitalMath.lerpAngle(n.angle, n.reboundAngle, clamp(p, 0, 1));
        x = this.cx + Math.cos(ang) * r;
        y = this.cy + Math.sin(ang) * r;
        rot = ang + p * Math.PI * 2;
      }

      ctx.save();
      ctx.globalAlpha = fade;
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.fillStyle = this.theme.bounce;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.roundRect(-11.5, -11.5, 23, 23, 6);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#090d16';
      ctx.font = '800 9.5px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('2x', 0, 0.5);
      ctx.restore();
    }

    _renderInverse(ctx, n, u) {
      const fade = clamp((1.05 - u) * 3.0, 0.25, 1);
      const sx = this.cx + Math.cos(n.angle) * (this.orbitR * 1.65);
      const sy = this.cy + Math.sin(n.angle) * (this.orbitR * 1.65);
      const ex = this.cx + Math.cos(n.exitAngle) * this.orbitR;
      const ey = this.cy + Math.sin(n.exitAngle) * this.orbitR;

      ctx.save();
      ctx.globalAlpha = fade;

      ctx.setLineDash([5, 5]);
      ctx.strokeStyle = 'rgba(192, 132, 252, 0.58)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.save();
      ctx.translate(ex, ey);
      ctx.rotate(n.exitAngle + Math.PI * 0.25);
      ctx.strokeStyle = 'rgba(192, 132, 252, 0.78)';
      ctx.lineWidth = 2;
      ctx.strokeRect(-8.5, -8.5, 17, 17);
      ctx.restore();

      let px;
      let py;
      if (u >= 0.24) {
        const t1 = (u - 0.24) / 0.76;
        const r = t1 * this.spawnR;
        px = this.cx + Math.cos(n.angle) * r;
        py = this.cy + Math.sin(n.angle) * r;
      } else {
        const t2 = (0.24 - u) / 0.24;
        const r = t2 * this.orbitR;
        px = this.cx + Math.cos(n.exitAngle) * r;
        py = this.cy + Math.sin(n.exitAngle) * r;
      }

      ctx.translate(px, py);
      ctx.rotate((u >= 0.24 ? n.angle : n.exitAngle) + Math.PI * 0.25);
      ctx.fillStyle = '#2e1065';
      ctx.strokeStyle = '#c084fc';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(-11.5, -11.5, 23, 23, 4);
      ctx.fill();
      ctx.stroke();

      ctx.strokeStyle = '#f5f3ff';
      ctx.lineWidth = 2;
      ctx.strokeRect(-4.5, -4.5, 9, 9);
      ctx.restore();
    }

    _renderMine(ctx, x, y, angle, fade, songTime) {
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.translate(x, y);
      ctx.rotate(songTime * 4.5 + angle);

      const outer = 14.5;
      const inner = 9;
      ctx.fillStyle = '#f43f5e';
      ctx.beginPath();
      for (let k = 0; k < 16; k++) {
        const rr = k % 2 === 0 ? outer : inner;
        const a = (k * Math.PI) / 8;
        if (k === 0) ctx.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
        else ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
      }
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#18080e';
      ctx.beginPath();
      ctx.arc(0, 0, 7.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.rotate(-(songTime * 4.5 + angle));
      ctx.font = '800 10px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#fda4af';
      ctx.fillText('!', 0, 0.5);
      ctx.restore();
    }

    _renderHold(ctx, n, songTime) {
      const steps = 16;
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineWidth = 10;
      ctx.strokeStyle = n.hit ? this.theme.primary : this.theme.secondary;
      ctx.globalAlpha = n.hit ? 0.85 : 0.65;
      ctx.beginPath();

      for (let s = 0; s <= steps; s++) {
        const u = s / steps;
        const sampleT = n.time + (n.endTime - n.time) * u;
        if (sampleT < songTime) continue;
        const dt = sampleT - songTime;
        const r = this.orbitR + OrbitalMath.approachCurve(Math.max(0, dt / this.approachSec)) * (this.spawnR - this.orbitR);
        const ang = OrbitalMath.lerpAngle(n.angle, n.endAngle, u);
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
      const headR = this.orbitR + OrbitalMath.approachCurve(headDt / this.approachSec) * (this.spawnR - this.orbitR);
      const curProg = songTime <= n.time ? 0 : clamp((songTime - n.time) / Math.max(0.05, n.endTime - n.time), 0, 1);
      const headAng = OrbitalMath.lerpAngle(n.angle, n.endAngle, curProg);
      const hx = this.cx + Math.cos(headAng) * headR;
      const hy = this.cy + Math.sin(headAng) * headR;

      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.arc(hx, hy, 10, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.strokeStyle = this.theme.secondary;
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.restore();
    }

    _drawSinglePaddleArc(ctx, angle, renderR, isTwin = false) {
      const halfArc = this.paddle.widthRad * 0.5;
      const startA = angle - halfArc;
      const endA = angle + halfArc;

      // Dark outer Beatblock bumper silhouette outline
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, renderR, startA, endA);
      ctx.lineCap = 'round';
      ctx.lineWidth = 15 + this.catchFlash * 3 + this.slashFlash * 4;
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.72)';
      ctx.stroke();

      // Inner Violet Inverse-Catch Back Rim (primary shield only)
      if (!isTwin) {
        ctx.beginPath();
        ctx.arc(this.cx, this.cy, Math.max(16, renderR - 6), startA + 0.05, endA - 0.05);
        ctx.lineCap = 'round';
        ctx.lineWidth = 3.5 + this.paddle.backFlare * 3.5;
        ctx.strokeStyle = this.paddle.backFlare > 0.1 ? '#e9d5ff' : 'rgba(168, 85, 247, 0.78)';
        ctx.stroke();
      }

      // Main Front Shield Color Body
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, renderR, startA, endA);
      ctx.lineCap = 'round';
      ctx.lineWidth = 10 + this.catchFlash * 3 + this.slashFlash * 4;
      ctx.strokeStyle = this.slashFlash > 0.15
        ? this.theme.accent
        : (isTwin ? this.theme.accent : (this.judgment.overdriveActive ? this.theme.accent : this.theme.primary));
      ctx.stroke();

      // Crisp Inner White Arcade Core
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, renderR, startA, endA);
      ctx.lineCap = 'round';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();

      // Amber Side-Edge Flank Tips
      const tipCol = this.paddle.sideFlare > 0.1 ? '#fef08a' : '#fb923c';
      for (const edgeAng of [startA, endA]) {
        ctx.fillStyle = tipCol;
        ctx.beginPath();
        ctx.arc(this.cx + Math.cos(edgeAng) * renderR, this.cy + Math.sin(edgeAng) * renderR, 4.2 + this.paddle.sideFlare * 2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    _renderPaddle(ctx, dt) {
      const halfArc = this.paddle.widthRad * 0.5;
      const renderR = this.orbitR + this.paddle.recoilPos;

      for (let i = this.paddleTrail.length - 1; i >= 0; i--) {
        const tr = this.paddleTrail[i];
        tr.alpha -= dt * 5.2;
        if (tr.alpha <= 0) {
          this.paddleTrail.splice(i, 1);
          continue;
        }
        ctx.beginPath();
        ctx.arc(this.cx, this.cy, renderR, tr.angle - halfArc * 0.85, tr.angle + halfArc * 0.85);
        ctx.strokeStyle = this.judgment.overdriveActive ? this.theme.accent : this.theme.secondary;
        ctx.globalAlpha = tr.alpha * 0.24;
        ctx.lineWidth = 8;
        ctx.lineCap = 'round';
        ctx.stroke();
        ctx.globalAlpha = 1;
      }

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(this.cx + Math.cos(this.paddle.angle) * (this.vinylR + 4), this.cy + Math.sin(this.paddle.angle) * (this.vinylR + 4));
      ctx.lineTo(this.cx + Math.cos(this.paddle.angle) * (renderR - 6), this.cy + Math.sin(this.paddle.angle) * (renderR - 6));
      ctx.strokeStyle = this.judgment.overdriveActive ? 'rgba(255, 209, 102, 0.25)' : 'rgba(255, 255, 255, 0.16)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      if (this.slashFlash > 0.05) {
        const flareR = renderR + (1 - this.slashFlash) * 34;
        ctx.globalAlpha = this.slashFlash;
        ctx.beginPath();
        ctx.arc(this.cx, this.cy, flareR, this.paddle.angle - halfArc - 0.16, this.paddle.angle + halfArc + 0.16);
        ctx.strokeStyle = this.theme.accent;
        ctx.lineWidth = 5 * this.slashFlash;
        ctx.lineCap = 'round';
        ctx.stroke();
        ctx.globalAlpha = 1;
      }

      this._drawSinglePaddleArc(ctx, this.paddle.angle, renderR, false);
      if (this.paddle.dualActive) {
        this._drawSinglePaddleArc(ctx, OrbitalMath.oppositeAngle(this.paddle.angle), renderR, true);
      }
      ctx.restore();
    }

    _renderEffects(ctx, dt) {
      // Flying deflected Beatblock debris
      for (let i = this.deflectedBlocks.length - 1; i >= 0; i--) {
        const db = this.deflectedBlocks[i];
        db.x += db.vx * dt;
        db.y += db.vy * dt;
        db.vx *= Math.exp(-2.8 * dt);
        db.vy *= Math.exp(-2.8 * dt);
        db.rot += db.vrot * dt;
        db.alpha -= dt * 2.8;
        if (db.alpha <= 0) {
          this.deflectedBlocks.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.globalAlpha = db.alpha * 0.75;
        ctx.translate(db.x, db.y);
        ctx.rotate(db.rot + (db.shape === 'diamond' ? Math.PI * 0.25 : 0));
        ctx.strokeStyle = '#ffffff';
        ctx.fillStyle = db.color;
        ctx.lineWidth = 2;
        const s = db.size * clamp(db.alpha, 0.3, 1);
        ctx.beginPath();
        ctx.roundRect(-s * 0.5, -s * 0.5, s, s, 3);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }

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
        if (p.square) {
          ctx.fillRect(p.x - p.r, p.y - p.r, p.r * 2, p.r * 2);
        } else {
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;

      for (let i = this.popups.length - 1; i >= 0; i--) {
        const pop = this.popups[i];
        pop.y -= 24 * dt;
        pop.alpha -= dt * 2.2;
        if (pop.alpha <= 0) {
          this.popups.splice(i, 1);
          continue;
        }
        ctx.globalAlpha = clamp(pop.alpha, 0, 1);
        ctx.font = '700 13.5px "Plus Jakarta Sans", sans-serif';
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

      if (this.judgment.lastTimingErrorMs !== null && this.timingErrorAlpha > 0) {
        const norm = clamp(this.judgment.lastTimingErrorMs / this.chart.windows.goodMs, -1, 1);
        const px = mx + norm * (mw * 0.48);
        ctx.globalAlpha = this.timingErrorAlpha;
        ctx.fillStyle = Math.abs(this.judgment.lastTimingErrorMs) <= this.chart.windows.perfectMs ? this.theme.primary : this.theme.secondary;
        ctx.beginPath();
        ctx.arc(px, my + 1.5, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }

      ctx.save();
      ctx.font = '800 11px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillStyle = this.judgment.isFullCombo ? this.theme.accent : 'rgba(148, 163, 184, 0.55)';
      ctx.fillText(this.judgment.isFullCombo ? '★ FC PACE' : 'ACTIVE', 16, h - 14);

      if (this.paddle.dualActive) {
        ctx.textAlign = 'center';
        ctx.fillStyle = this.theme.accent;
        ctx.fillText('◆ DUAL PADDLE ACTIVE! ◆', w * 0.5, h - 36);
      }

      if (this.judgment.overdriveReady && !this.judgment.overdriveActive) {
        ctx.textAlign = 'right';
        ctx.fillStyle = this.theme.accent;
        ctx.fillText('OVERDRIVE SIAP! [KLIK KANAN / SHIFT]', w - 16, h - 14);
      }
      ctx.restore();
    }

    _renderCustomReticle(ctx) {
      ctx.save();
      ctx.translate(this.mouseX, this.mouseY);
      const r = 9 + this.slashFlash * 6;
      ctx.strokeStyle = this.judgment.overdriveActive ? this.theme.accent : this.theme.primary;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(0, 0, 2.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    _renderLeadIn(ctx, songTime) {
      if (songTime >= 0) return;
      const secLeft = Math.ceil(-songTime);
      ctx.save();
      ctx.font = '800 38px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(secLeft > 0 ? String(secLeft) : 'GO!', this.cx, this.cy - this.orbitR - 46);
      ctx.font = '600 12.5px "Plus Jakarta Sans", sans-serif';
      ctx.fillStyle = '#cbd5e1';
      ctx.fillText('Blok & Bounce 2x: Tangkis Depan • Ungu Inverse: Tangkap Belakang • Hindari Ranjau Merah • Oranye: Sapu Samping', this.cx, this.cy + this.orbitR + 48);
      ctx.restore();
    }
  }

  global.OrbitalEngine = OrbitalEngine;
})(window);
