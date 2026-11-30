/**
 * AuraBeat Orbital Engine v2 — Authentic Beatblock-Style 360° Paddle Engine
 * Composes window.OrbitalCore subsystems with:
 *  - Living "Aura-Core" mascot inside spinning vinyl center (eye-tracking, beat bounce, moods)
 *  - 360° Physical Shield Paddle with spring recoil, violet back-rim (Inverse) & amber side flanks (Side)
 *  - Full Beatblock note suite: Block, Hold, Inverse (180° through-center), Side Slam, Mine Hazard, Wave
 *  - Custom neon orbital reticle, dynamic stage spotlight beams, manual Right-Click/Shift Overdrive & HP bar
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

      this.mouseX = 640;
      this.mouseY = 200;
      this.slashFlash = 0;
      this.catchFlash = 0;
      this.screenShake = 0;
      this.vinylRotation = 0;
      this.timingErrorAlpha = 0;
      this.lastBeatIndex = -999;

      // Aura-Core Mascot state
      this.coreMood = 'idle'; // idle | happy | hurt | overdrive
      this.coreMoodTimer = 0;
      this.blinkTimer = 2.6;
      this.isBlinking = false;

      this.keysDown = new Set();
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
      this.cx = 640;
      this.cy = 374;
      this.orbitR = 208;
      this.vinylR = 112;
      this.spawnR = 530;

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
          size: 1.0 + Math.random() * 2.1,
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
      this.orbitR = Math.max(108, Math.min(this.width, this.height) * 0.295);
      this.vinylR = this.orbitR * 0.48;
      this.spawnR = this.orbitR * 2.55;
    }

    _handleMouseMove(e) {
      const rect = this.canvas.getBoundingClientRect();
      this.mouseX = e.clientX - rect.left;
      this.mouseY = e.clientY - rect.top;
      const dx = this.mouseX - this.cx;
      const dy = this.mouseY - this.cy;
      if (Math.hypot(dx, dy) > 8) {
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
        this.shockwaves.push({ r: this.vinylR, maxR: this.spawnR, color: '#05d594', alpha: 1 });
        this._spawnRingBurst('#ffd166', 28);
        this.milestones.push({
          text: 'AURORA OVERDRIVE x2!',
          color: '#ffd166',
          y: this.cy - this.orbitR - 42,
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

    _processEvents(events) {
      if (!events || events.length === 0) return;
      let dirty = false;

      for (const ev of events) {
        dirty = true;
        const hx = this.cx + Math.cos(ev.angle || 0) * this.orbitR;
        const hy = this.cy + Math.sin(ev.angle || 0) * this.orbitR;

        if (ev.kind === 'hold-tick') {
          this.sound.playSfx('sliderTick', 0.72);
          this._spawnParticles(hx, hy, this.judgment.overdriveActive ? '#ffd166' : '#38bdf8', 3);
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

        // Hit event
        this.catchFlash = 0.9;
        this.timingErrorAlpha = 0.95;
        this.coreMood = 'happy';
        this.coreMoodTimer = 0.28;

        const isPerfPlus = ev.tier === 'PERFECT+';
        const isPerf = ev.tier === 'PERFECT' || isPerfPlus;
        let color = isPerfPlus || this.judgment.overdriveActive ? '#ffd166' : (isPerf ? '#05d594' : '#38bdf8');
        if (ev.noteType === 'inverse') color = '#c084fc';
        else if (ev.noteType === 'side') color = '#fb923c';

        if (ev.noteType === 'wave') {
          this.screenShake = Math.max(this.screenShake, 8);
          this.sound.playSfx(isPerf ? 'fever' : 'hitGood');
          this.shockwaves.push({ r: this.orbitR, maxR: this.spawnR, color: '#ffd166', alpha: 1 });
          this._spawnRingBurst('#ffd166', 28);
        } else if (ev.noteType === 'inverse' || ev.noteType === 'side') {
          this.sound.playSfx(isPerf ? 'spinTick' : 'hitGood', 0.85);
        } else {
          this.sound.playSfx(isPerf ? 'hitPerfect' : 'hitGood', 0.74);
        }

        this.shockwaves.push({ r: this.orbitR, maxR: this.orbitR + 42, color, alpha: 0.72 });
        this._spawnParticles(hx, hy, color, isPerf ? 13 : 8, ev.noteType === 'block' || ev.noteType === 'inverse');
        this.popups.push({ text: ev.tier, sub: ev.subTag || '', color, x: hx, y: hy - 16, alpha: 1 });

        if (ev.justReadyOd) {
          this.sound.playSfx('spinTick', 0.95);
          this.milestones.push({
            text: 'OVERDRIVE SIAP! (KLIK KANAN / SHIFT)',
            color: '#ffd166',
            y: this.cy - this.orbitR - 42,
            alpha: 1.6
          });
        } else if (ev.milestoneLabel) {
          this.sound.playSfx('spinTick', 0.9);
          this._spawnRingBurst('#38bdf8', 18);
          this.milestones.push({
            text: ev.milestoneLabel,
            color: '#38bdf8',
            y: this.cy - this.orbitR - 42,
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

      // Keyboard steering support alongside mouse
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
        this.shockwaves.push({ r: this.vinylR, maxR: this.spawnR, color: '#05d594', alpha: 1 });
        this._spawnRingBurst('#ffd166', 24);
        this.milestones.push({ text: 'AURORA OVERDRIVE x2!', color: '#ffd166', y: this.cy - this.orbitR - 42, alpha: 1.5 });
      }
      if ((this.judgment.overdriveActive || this.judgment.overdriveReady) && nowMs - this._lastHudEmitMs > 110) {
        this._emitHud();
      }

      // Aura-Core blink & mood decay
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

      // Beat radar pulse
      if (songTime >= 0) {
        const beatIdx = Math.floor(((songTime - this.beatOffset) * this.bpm) / 60);
        if (beatIdx > this.lastBeatIndex) {
          this.lastBeatIndex = beatIdx;
          this.radarPulses.push({
            r: this.vinylR,
            alpha: this.judgment.overdriveActive ? 0.34 : 0.18,
            color: this.judgment.overdriveActive ? '#ffd166' : '#38bdf8'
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
      ctx.fillStyle = '#06090e';
      ctx.fillRect(-30, -30, w + 60, h + 60);

      if (this.coverImg) {
        ctx.save();
        ctx.globalAlpha = this.judgment.overdriveActive ? 0.22 : 0.15;
        const scale = Math.max(w / this.coverImg.width, h / this.coverImg.height);
        const dw = this.coverImg.width * scale;
        const dh = this.coverImg.height * scale;
        ctx.drawImage(this.coverImg, (w - dw) * 0.5, (h - dh) * 0.5, dw, dh);
        ctx.restore();

        const dark = ctx.createRadialGradient(this.cx, this.cy, this.vinylR, this.cx, this.cy, Math.max(w, h) * 0.65);
        dark.addColorStop(0, 'rgba(6, 9, 14, 0.44)');
        dark.addColorStop(1, 'rgba(6, 9, 14, 0.94)');
        ctx.fillStyle = dark;
        ctx.fillRect(-30, -30, w + 60, h + 60);
      }

      // Dynamic Chorus / Overdrive spotlight beams
      if (this.judgment.overdriveActive || spec.bass > 0.52) {
        const beamCount = 6;
        const beamAlpha = this.judgment.overdriveActive ? 0.08 : clamp((spec.bass - 0.50) * 0.14, 0, 0.07);
        ctx.save();
        ctx.globalAlpha = beamAlpha;
        ctx.fillStyle = this.judgment.overdriveActive ? '#ffd166' : '#38bdf8';
        for (let b = 0; b < beamCount; b++) {
          const a = songTime * 0.45 + (b * Math.PI * 2) / beamCount;
          ctx.beginPath();
          ctx.moveTo(this.cx, this.cy);
          ctx.arc(this.cx, this.cy, this.spawnR * 1.15, a - 0.08, a + 0.08);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
      }

      const glow = ctx.createRadialGradient(this.cx, this.cy, this.vinylR * 0.45, this.cx, this.cy, this.orbitR * 2.25);
      if (this.judgment.overdriveActive) {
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

      const maxStarR = Math.max(w, h) * 0.68;
      const spdMult = (this.judgment.overdriveActive ? 2.4 : 1.0) * (1 + spec.bass * 1.4);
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
        ctx.globalAlpha = Math.min(0.65, s.dist * 0.75) * (this.judgment.overdriveActive ? 1.0 : 0.6);
        ctx.fillStyle = starCols[s.hueIdx];
        ctx.beginPath();
        ctx.arc(sx, sy, s.size * (0.6 + s.dist * 0.6), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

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

      ctx.beginPath();
      ctx.arc(this.cx, this.cy, outerR, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.04)';
      ctx.lineWidth = 2;
      ctx.stroke();

      if (songTime > 0 && this.duration > 0) {
        const songProg = clamp(songTime / this.duration, 0, 1);
        ctx.beginPath();
        ctx.arc(this.cx, this.cy, outerR, -Math.PI * 0.5, -Math.PI * 0.5 + Math.PI * 2 * songProg);
        ctx.strokeStyle = this.judgment.overdriveActive ? 'rgba(255, 209, 102, 0.35)' : 'rgba(5, 213, 148, 0.25)';
        ctx.lineWidth = 2.5;
        ctx.stroke();
      }

      ctx.beginPath();
      ctx.arc(this.cx, this.cy, this.orbitR + pulse * 3, 0, Math.PI * 2);
      ctx.strokeStyle = this.judgment.overdriveActive
        ? `rgba(255, 209, 102, ${0.32 + pulse * 0.22})`
        : `rgba(255, 255, 255, ${0.18 + pulse * 0.16})`;
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }

    _renderAimLockGlint(ctx, songTime) {
      let nextNote = null;
      for (const n of this.notes) {
        if (n.judged || n.type === 'wave' || n.type === 'hold' || n.type === 'mine') continue;
        const dt = n.time - songTime;
        if (dt > 0.34) break;
        if (dt >= -0.04) {
          nextNote = n;
          break;
        }
      }
      if (!nextNote) return;

      const targetAng = nextNote.type === 'inverse' ? nextNote.exitAngle : nextNote.angle;
      const aligned = OrbitalMath.angleDiff(this.paddle.angle, targetAng) <= (this.paddle.widthRad * 0.58);
      if (!aligned) return;

      ctx.save();
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, this.orbitR, targetAng - 0.16, targetAng + 0.16);
      ctx.strokeStyle = nextNote.type === 'inverse'
        ? 'rgba(192, 132, 252, 0.72)'
        : (nextNote.type === 'side' ? 'rgba(251, 146, 60, 0.72)' : 'rgba(5, 213, 148, 0.55)');
      ctx.lineWidth = 18;
      ctx.lineCap = 'round';
      ctx.stroke();
      ctx.restore();
    }

    _renderAuraCoreCenter(ctx, spec, pulse) {
      // 64-bar radial Aurora EQ visualizer
      if (spec.bins) {
        const bars = 64;
        for (let i = 0; i < bars; i++) {
          const ang = (Math.PI * 2 * i) / bars - Math.PI * 0.5;
          const v = (spec.bins[i % spec.bins.length] || 0) / 255;
          const len = 4 + v * (this.orbitR - this.vinylR) * 0.58;
          const r0 = this.vinylR + 10;
          const r1 = r0 + len;
          ctx.strokeStyle = this.judgment.overdriveActive
            ? (i % 2 === 0 ? 'rgba(255, 209, 102, 0.65)' : 'rgba(5, 213, 148, 0.65)')
            : (i % 2 === 0 ? 'rgba(5, 213, 148, 0.52)' : 'rgba(56, 189, 248, 0.52)');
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

      if (this.judgment.overdrive > 0) {
        const pct = clamp(this.judgment.overdrive / 100, 0, 1);
        ctx.beginPath();
        ctx.arc(this.cx, this.cy, this.vinylR + 6, -Math.PI * 0.5, -Math.PI * 0.5 + Math.PI * 2 * pct);
        ctx.strokeStyle = (this.judgment.overdriveActive || this.judgment.overdriveReady) ? '#ffd166' : '#05d594';
        ctx.lineWidth = 4;
        ctx.lineCap = 'round';
        ctx.stroke();
      }

      // Rotating vinyl album art + Expressive Beatblock "Aura-Core" character overlay
      const coreR = this.vinylR * (1 + pulse * 0.055);
      ctx.save();
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, coreR, 0, Math.PI * 2);
      ctx.clip();

      ctx.save();
      ctx.translate(this.cx, this.cy);
      ctx.rotate(this.vinylRotation);
      if (this.coverImg) {
        const s = (coreR * 2) / Math.min(this.coverImg.width, this.coverImg.height);
        ctx.globalAlpha = 0.42;
        ctx.drawImage(this.coverImg, -this.coverImg.width * s * 0.5, -this.coverImg.height * s * 0.5, this.coverImg.width * s, this.coverImg.height * s);
      }
      ctx.restore();

      const gFace = ctx.createRadialGradient(this.cx, this.cy, coreR * 0.1, this.cx, this.cy, coreR);
      gFace.addColorStop(0, this.coreMood === 'hurt' ? 'rgba(127, 29, 29, 0.72)' : 'rgba(13, 24, 42, 0.65)');
      gFace.addColorStop(1, 'rgba(6, 9, 14, 0.88)');
      ctx.fillStyle = gFace;
      ctx.fillRect(this.cx - coreR, this.cy - coreR, coreR * 2, coreR * 2);
      ctx.restore();

      // Core Rim
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, coreR, 0, Math.PI * 2);
      ctx.strokeStyle = this.coreMood === 'hurt'
        ? '#f43f5e'
        : (this.judgment.overdriveActive ? '#ffd166' : 'rgba(56, 189, 248, 0.65)');
      ctx.lineWidth = 2.8;
      ctx.stroke();

      // Expressive Beatblock Eyes looking toward paddle angle!
      const lookX = Math.cos(this.paddle.angle) * (coreR * 0.10);
      const lookY = Math.sin(this.paddle.angle) * (coreR * 0.08);
      const ex = this.cx + lookX;
      const ey = this.cy + lookY;
      const eyeSpread = coreR * 0.28;
      const eyeColor = this.coreMood === 'hurt'
        ? '#fda4af'
        : (this.judgment.overdriveActive ? '#ffd166' : '#e0f2fe');

      ctx.save();
      ctx.strokeStyle = eyeColor;
      ctx.fillStyle = eyeColor;
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      if (this.coreMood === 'hurt') {
        // Shocked > < eyes
        for (const s of [-1, 1]) {
          const cxE = ex + s * eyeSpread;
          ctx.beginPath();
          ctx.moveTo(cxE - s * 7, ey - 7);
          ctx.lineTo(cxE + s * 4, ey - 1);
          ctx.lineTo(cxE - s * 7, ey + 5);
          ctx.stroke();
        }
      } else if (this.isBlinking) {
        for (const s of [-1, 1]) {
          ctx.beginPath();
          ctx.moveTo(ex + s * eyeSpread - 7, ey - 2);
          ctx.lineTo(ex + s * eyeSpread + 7, ey - 2);
          ctx.stroke();
        }
      } else if (this.coreMood === 'happy' || this.judgment.overdriveActive) {
        // Cheerful ^ ^ eyes
        for (const s of [-1, 1]) {
          ctx.beginPath();
          ctx.arc(ex + s * eyeSpread, ey + 2, 7.5, Math.PI * 1.12, Math.PI * 1.88);
          ctx.stroke();
        }
      } else {
        // Crisp glowing arcade eyes
        for (const s of [-1, 1]) {
          ctx.beginPath();
          ctx.roundRect(ex + s * eyeSpread - 4.5, ey - 9, 9, 15, 4.5);
          ctx.fill();
        }
      }

      // Subtle small mouth
      ctx.beginPath();
      if (this.coreMood === 'hurt') {
        ctx.arc(ex, ey + 15, 4.5, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.arc(ex, ey + 11, 5.5, 0.15 * Math.PI, 0.85 * Math.PI);
        ctx.stroke();
      }
      ctx.restore();
    }

    _renderIncomingNotes(ctx, songTime) {
      // 1. Subtle sequence guide thread between upcoming blocks
      const upcoming = [];
      for (const n of this.notes) {
        if (n.judged || n.type === 'wave' || n.type === 'mine' || n.type === 'inverse') continue;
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
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.13)';
          ctx.beginPath();
          ctx.moveTo(this.cx + Math.cos(angA) * ra, this.cy + Math.sin(angA) * ra);
          ctx.lineTo(this.cx + Math.cos(b.angle) * rb, this.cy + Math.sin(b.angle) * rb);
          ctx.stroke();
        }
        ctx.restore();
      }

      // 2. Render each active note in deterministic visual layers
      for (let i = this.notes.length - 1; i >= 0; i--) {
        const n = this.notes[i];
        if (n.judged) continue;
        const dt = n.time - songTime;
        if (dt > this.approachSec) continue;

        if (n.type === 'wave') {
          const prog = 1 - Math.max(0, dt / this.approachSec);
          const r = this.spawnR - OrbitalMath.approachCurve(1 - prog) * (this.spawnR - this.orbitR);
          ctx.save();
          ctx.globalAlpha = Math.min(1, prog * 2);
          ctx.beginPath();
          ctx.arc(this.cx, this.cy, Math.max(this.orbitR * 0.6, r), 0, Math.PI * 2);
          ctx.strokeStyle = '#ffd166';
          ctx.lineWidth = 5;
          ctx.stroke();

          ctx.font = '800 13px "Plus Jakarta Sans", sans-serif';
          ctx.textAlign = 'center';
          ctx.fillStyle = '#ffd166';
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
          this._renderMine(ctx, x, y, n.angle, fade, u, songTime);
          continue;
        }

        ctx.save();
        ctx.globalAlpha = fade;

        if (n.type === 'side') {
          // Amber directional chevron + curved flick arrow on orbit ring
          const arrowR = this.orbitR + 18;
          const sweepSpan = 0.24 * (n.direction || 1);
          ctx.strokeStyle = 'rgba(251, 146, 60, 0.65)';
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
          ctx.moveTo(15, 0);
          ctx.lineTo(-9, -11);
          ctx.lineTo(-4, 0);
          ctx.lineTo(-9, 11);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          ctx.restore();
          continue;
        }

        // Standard Beatblock rounded Square Block + radial guide streak
        const tailR = r + 26;
        ctx.strokeStyle = this.judgment.overdriveActive
          ? 'rgba(255, 209, 102, 0.48)'
          : (n.band === 'low' ? 'rgba(5, 213, 148, 0.42)' : 'rgba(56, 189, 248, 0.42)');
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(this.cx + Math.cos(n.angle) * tailR, this.cy + Math.sin(n.angle) * tailR);
        ctx.lineTo(x, y);
        ctx.stroke();

        const col = this.judgment.overdriveActive ? '#ffd166' : (n.band === 'low' ? '#05d594' : '#38bdf8');
        ctx.translate(x, y);
        ctx.rotate(n.angle);
        ctx.fillStyle = col;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.roundRect(-12, -12, 24, 24, 5);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(-4, -4, 8, 8);
        ctx.restore();
      }
    }

    _renderInverse(ctx, n, u) {
      // Piece-wise trajectory: +spawnR along n.angle (u=1..0.28) -> through center (0,0) -> +orbitR along exitAngle (u=0.28..0)
      const fade = clamp((1.05 - u) * 3.0, 0.25, 1);
      const sx = this.cx + Math.cos(n.angle) * (this.orbitR * 1.35);
      const sy = this.cy + Math.sin(n.angle) * (this.orbitR * 1.35);
      const ex = this.cx + Math.cos(n.exitAngle) * this.orbitR;
      const ey = this.cy + Math.sin(n.exitAngle) * this.orbitR;

      ctx.save();
      ctx.globalAlpha = fade;

      // Dashed violet through-center guide line
      ctx.setLineDash([5, 5]);
      ctx.strokeStyle = 'rgba(192, 132, 252, 0.55)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      ctx.setLineDash([]);

      // Target hollow diamond marker on opposite orbit rim
      ctx.save();
      ctx.translate(ex, ey);
      ctx.rotate(n.exitAngle + Math.PI * 0.25);
      ctx.strokeStyle = 'rgba(192, 132, 252, 0.72)';
      ctx.lineWidth = 2;
      ctx.strokeRect(-9, -9, 18, 18);
      ctx.restore();

      // Moving hollow diamond position
      let px;
      let py;
      if (u >= 0.28) {
        const t1 = (u - 0.28) / 0.72;
        const r = t1 * this.spawnR;
        px = this.cx + Math.cos(n.angle) * r;
        py = this.cy + Math.sin(n.angle) * r;
      } else {
        const t2 = (0.28 - u) / 0.28;
        const r = t2 * this.orbitR;
        px = this.cx + Math.cos(n.exitAngle) * r;
        py = this.cy + Math.sin(n.exitAngle) * r;
      }

      ctx.translate(px, py);
      ctx.rotate((u >= 0.28 ? n.angle : n.exitAngle) + Math.PI * 0.25);
      ctx.fillStyle = '#2e1065';
      ctx.strokeStyle = '#c084fc';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.roundRect(-13, -13, 26, 26, 4);
      ctx.fill();
      ctx.stroke();

      ctx.strokeStyle = '#f5f3ff';
      ctx.lineWidth = 2;
      ctx.strokeRect(-5.5, -5.5, 11, 11);
      ctx.restore();
    }

    _renderMine(ctx, x, y, angle, fade, u, songTime) {
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.translate(x, y);
      ctx.rotate(songTime * 4.5 + angle);

      // 8-spike crimson hazard silhouette
      const outer = 16;
      const inner = 10;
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
      ctx.arc(0, 0, 8.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.rotate(-(songTime * 4.5 + angle));
      ctx.font = '800 11px "Plus Jakarta Sans", sans-serif';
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
      ctx.lineWidth = 11;
      ctx.strokeStyle = n.hit ? 'rgba(5, 213, 148, 0.85)' : 'rgba(56, 189, 248, 0.62)';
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

      ctx.beginPath();
      ctx.arc(hx, hy, 11.5, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.restore();
    }

    _renderPaddle(ctx, dt) {
      const halfArc = this.paddle.widthRad * 0.5;
      const startA = this.paddle.angle - halfArc;
      const endA = this.paddle.angle + halfArc;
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
        ctx.strokeStyle = this.judgment.overdriveActive
          ? `rgba(255, 209, 102, ${tr.alpha * 0.28})`
          : `rgba(56, 189, 248, ${tr.alpha * 0.24})`;
        ctx.lineWidth = 9;
        ctx.lineCap = 'round';
        ctx.stroke();
      }

      ctx.save();
      // Subtle radial aim guide line
      ctx.beginPath();
      ctx.moveTo(this.cx + Math.cos(this.paddle.angle) * (this.vinylR + 8), this.cy + Math.sin(this.paddle.angle) * (this.vinylR + 8));
      ctx.lineTo(this.cx + Math.cos(this.paddle.angle) * (renderR - 8), this.cy + Math.sin(this.paddle.angle) * (renderR - 8));
      ctx.strokeStyle = this.judgment.overdriveActive ? 'rgba(255, 209, 102, 0.22)' : 'rgba(56, 189, 248, 0.16)';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      if (this.slashFlash > 0.05) {
        const flareR = renderR + (1 - this.slashFlash) * 42;
        ctx.globalAlpha = this.slashFlash;
        ctx.beginPath();
        ctx.arc(this.cx, this.cy, flareR, startA - 0.18, endA + 0.18);
        ctx.strokeStyle = '#ffd166';
        ctx.lineWidth = 6 * this.slashFlash;
        ctx.lineCap = 'round';
        ctx.stroke();
        ctx.globalAlpha = 1;
      }

      // 1. Inner Violet Inverse-Catch Back Rim
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, Math.max(20, renderR - 6), startA + 0.04, endA - 0.04);
      ctx.lineCap = 'round';
      ctx.lineWidth = 4 + this.paddle.backFlare * 4;
      ctx.strokeStyle = this.paddle.backFlare > 0.1 ? '#e9d5ff' : 'rgba(168, 85, 247, 0.72)';
      ctx.stroke();

      // 2. Main Front Shield Body
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, renderR, startA, endA);
      ctx.lineCap = 'round';
      ctx.lineWidth = 11 + this.catchFlash * 4 + this.slashFlash * 5;
      ctx.strokeStyle = this.slashFlash > 0.15
        ? '#ffd166'
        : (this.judgment.overdriveActive ? '#ffd166' : '#05d594');
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(this.cx, this.cy, renderR, startA, endA);
      ctx.lineCap = 'round';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();

      // 3. Amber Side-Edge Flank Tips (Side Note Strike Zones)
      const tipCol = this.paddle.sideFlare > 0.1 ? '#fef08a' : '#fb923c';
      for (const edgeAng of [startA, endA]) {
        ctx.fillStyle = tipCol;
        ctx.beginPath();
        ctx.arc(this.cx + Math.cos(edgeAng) * renderR, this.cy + Math.sin(edgeAng) * renderR, 4.8 + this.paddle.sideFlare * 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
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

      if (this.judgment.lastTimingErrorMs !== null && this.timingErrorAlpha > 0) {
        const norm = clamp(this.judgment.lastTimingErrorMs / this.chart.windows.goodMs, -1, 1);
        const px = mx + norm * (mw * 0.48);
        ctx.globalAlpha = this.timingErrorAlpha;
        ctx.fillStyle = Math.abs(this.judgment.lastTimingErrorMs) <= this.chart.windows.perfectMs ? '#05d594' : '#38bdf8';
        ctx.beginPath();
        ctx.arc(px, my + 1.5, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }

      // Live FC & Overdrive Ready pill
      ctx.save();
      ctx.font = '800 11px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillStyle = this.judgment.isFullCombo ? '#ffd166' : 'rgba(148, 163, 184, 0.55)';
      ctx.fillText(this.judgment.isFullCombo ? '★ FC PACE' : 'ACTIVE', 16, h - 14);

      if (this.judgment.overdriveReady && !this.judgment.overdriveActive) {
        ctx.textAlign = 'right';
        ctx.fillStyle = '#ffd166';
        ctx.fillText('OVERDRIVE SIAP! [KLIK KANAN / SHIFT]', w - 16, h - 14);
      }
      ctx.restore();
    }

    _renderCustomReticle(ctx) {
      ctx.save();
      ctx.translate(this.mouseX, this.mouseY);
      const r = 9 + this.slashFlash * 6;
      ctx.strokeStyle = this.judgment.overdriveActive ? '#ffd166' : '#05d594';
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
      ctx.fillText(secLeft > 0 ? String(secLeft) : 'GO!', this.cx, this.cy - this.orbitR - 36);
      ctx.font = '600 12.5px "Plus Jakarta Sans", sans-serif';
      ctx.fillStyle = '#cbd5e1';
      ctx.fillText('Blok: Tangkis Depan • Ungu Inverse: Tangkap Sisi Belakang • Ranjau Merah: Hindari! • Oranye Side: Sapu Samping', this.cx, this.cy + this.orbitR + 40);
      ctx.restore();
    }
  }

  global.OrbitalEngine = OrbitalEngine;
})(window);
