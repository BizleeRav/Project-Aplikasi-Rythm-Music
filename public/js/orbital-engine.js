/**
 * AuraBeat Orbital Engine v4 — Authentic Beatblock-Style 360° Paddle Experience
 * Composes window.OrbitalCore subsystems with:
 *  - 100% pure mouse rotation (zero mandatory clicks), dynamic paddle arc width, Dual/Triple paddles with primary stem
 *  - 6 high-contrast 2-color Beatblock palettes cycling automatically per song section
 *  - Crisp geometric silhouettes: Block [·], Inverse Diamond, Spiral Hold (·), Side I-Beam << [I] >>,
 *    Mine #-grid, Mine Hold ribbon, Triangle Bounce 2x & Pinwheel patterns
 *  - Expressive mouthless Cranky mascot (| |, ^ ^, O O, > <) tracking primary paddle
 *  - Clean physical hit-impact rings, scalloped mine dissolve puffs, concentric polygon beat-rings,
 *    live audio oscilloscope waveforms, smooth camera zoom/pan & minimalist bottom-left combo HUD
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
    getSectionTheme,
    clamp
  } = Core;

  class OrbitalEngine {
    constructor(opts) {
      this.canvas = opts.canvas;
      this.ctx = this.canvas.getContext('2d', { alpha: false, desynchronized: true }) || this.canvas.getContext('2d');
      this.sound = opts.soundEngine;
      this.noFail = Boolean(opts.noFail);
      this.sideMode = ['default', 'lenient', 'automatic'].includes(opts.sideMode) ? opts.sideMode : 'default';
      this.onHudUpdate = opts.onHudUpdate || (() => {});
      this.onFinish = opts.onFinish || (() => {});
      this.onPause = opts.onPause || (() => {});

      this.chart = new OrbitalChartEngine(opts.chart, opts.noteSpeed || 1.0);
      this.paddle = new PaddlePhysics({ paddleArcDeg: this.chart.paddleArcDeg });
      this.judgment = new OrbitalJudgmentEngine({
        ...this.chart.windows,
        noFail: this.noFail
      });
      this.processor = new OrbitalNoteProcessor(this.chart, { sideMode: this.sideMode });
      this.notes = this.chart.cloneForRun();

      this.bpm = this.chart.bpm;
      this.beatOffset = this.chart.beatOffset;
      this.duration = this.chart.duration;
      this.approachSec = this.chart.approachSec;
      this.themeSeed = `${opts.coverUrl || ''}_${this.bpm}_${this.chart.difficulty || ''}`;
      this.currentSectionIdx = 0;
      this.theme = getSectionTheme(this.themeSeed, 0);

      this.mouseX = 640;
      this.mouseY = 200;
      this.catchFlash = 0;
      this.screenShake = 0;
      this.timingErrorAlpha = 0;
      this.lastBeatIndex = -999;

      // Smooth camera zoom/pan state
      this.camZoomCur = 1;
      this.camPanX = 0;
      this.camPanY = 0;

      // Cranky mascot expression state
      this.coreMood = 'idle'; // idle | happy | hurt
      this.coreMoodTimer = 0;
      this.blinkTimer = 2.6;
      this.isBlinking = false;

      // Visual effect pools
      this.keysDown = new Set();
      this.particles = [];
      this.deflectedBlocks = [];
      this.hitRings = [];
      this.minePuffs = [];
      this.polyPulses = [];
      this.popups = [];
      this.milestones = [];
      this.paddleTrail = [];
      this.oscBuf = null;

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
      this.vinylR = 44;
      this.spawnR = 390;

      this._onResize = this._resize.bind(this);
      this._onMouseMove = this._handleMouseMove.bind(this);
      this._onMouseDown = this._handleMouseDown.bind(this);
      this._onKeyDown = this._handleKeyDown.bind(this);
      this._onKeyUp = this._handleKeyUp.bind(this);
      this._onContextMenu = (e) => e.preventDefault();
      this._loop = this._tick.bind(this);
    }

    start() {
      this._resize();
      this.notes = this.chart.cloneForRun();
      this.paddle.reset(-Math.PI * 0.5);
      this.judgment.reset();
      this.currentSectionIdx = 0;
      this.theme = getSectionTheme(this.themeSeed, 0);
      this.camZoomCur = 1;
      this.camPanX = 0;
      this.camPanY = 0;
      this.particles = [];
      this.deflectedBlocks = [];
      this.hitRings = [];
      this.minePuffs = [];
      this.polyPulses = [];
      this.popups = [];
      this.milestones = [];
      this.paddleTrail = [];
      this.coreMood = 'idle';
      this.coreMoodTimer = 0;
      this.lastBeatIndex = -999;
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
      // Verified Beatblock tight proportions: core radius ~5.8% height, outer paddle ~1.8x core
      const minDim = Math.min(this.width, this.height);
      this.vinylR = clamp(minDim * 0.060, 32, 48);
      this.orbitR = clamp(this.vinylR * 1.82, 58, 88);
      this.spawnR = clamp(minDim * 0.56, 260, 470);
    }

    _handleMouseMove(e) {
      const rect = this.canvas.getBoundingClientRect();
      this.mouseX = e.clientX - rect.left;
      this.mouseY = e.clientY - rect.top;
      const dx = this.mouseX - (this.cx + this.camPanX);
      const dy = this.mouseY - (this.cy + this.camPanY);
      if (Math.hypot(dx, dy) > 5) {
        const songTime = this.sound ? this.sound.getSongTime() : 0;
        const dt = this._lastFrameMs ? clamp((performance.now() - this._lastFrameMs) / 1000, 0.004, 0.04) : (1 / 60);
        this.paddle.setAngle(Math.atan2(dy, dx), dt, songTime);
        this.paddleTrail.push({ angle: this.paddle.angle, alpha: 1 });
        if (this.paddleTrail.length > 10) this.paddleTrail.shift();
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
      // 100% pure rotation mode: left-click only checks legacy wave notes silently
      const songTime = this.sound.getSongTime();
      const events = this.processor.handleActionInput(songTime, this.paddle, this.judgment);
      if (events.length > 0) this._processEvents(events);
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
        const songTime = this.sound.getSongTime();
        const events = this.processor.handleActionInput(songTime, this.paddle, this.judgment);
        if (events.length > 0) {
          e.preventDefault();
          this._processEvents(events);
        }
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
        this.screenShake = 6;
        this.polyPulses.push({ r: this.orbitR, sides: 8, rot: 0, alpha: 0.9, color: this.theme.fg });
        this._spawnHitRing(this.cx, this.cy, this.vinylR + 4, this.orbitR + 60, this.theme.fg, 3.5);
        this.milestones.push({
          text: 'OVERDRIVE x2',
          color: this.theme.fg,
          y: this.cy - this.orbitR - 46,
          alpha: 1.3
        });
        this._emitHud();
      }
    }

    _spawnHitRing(x, y, startR, maxR, color, lineWidth = 2.6) {
      if (this.hitRings.length >= 36) this.hitRings.shift();
      this.hitRings.push({ x, y, r: startR, maxR, color, lineWidth, alpha: 1 });
    }

    _spawnMinePuff(x, y) {
      if (this.minePuffs.length >= 24) this.minePuffs.shift();
      this.minePuffs.push({ x, y, r: 9, maxR: 28, alpha: 0.92, color: this.theme.mineStroke });
    }

    _spawnDeflectedBlock(angle, shape = 'square') {
      if (this.deflectedBlocks.length >= 36) this.deflectedBlocks.shift();
      const spread = (Math.random() - 0.5) * 0.55;
      const outAng = angle + spread;
      const spd = 250 + Math.random() * 140;
      this.deflectedBlocks.push({
        x: this.cx + Math.cos(angle) * (this.orbitR + 8),
        y: this.cy + Math.sin(angle) * (this.orbitR + 8),
        vx: Math.cos(outAng) * spd,
        vy: Math.sin(outAng) * spd,
        rot: angle,
        vrot: (Math.random() > 0.5 ? 1 : -1) * (6 + Math.random() * 7),
        size: 15,
        shape,
        alpha: 1.0
      });
    }

    _spawnPixelSparks(x, y, outAngle, count = 5) {
      if (this.particles.length >= 84) return;
      const allow = Math.min(count, 84 - this.particles.length);
      for (let i = 0; i < allow; i++) {
        const ang = outAngle + (Math.random() - 0.5) * 1.6;
        const spd = 110 + Math.random() * 185;
        this.particles.push({
          x,
          y,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd,
          r: 2.2 + Math.random() * 2.2,
          color: this.theme.fg,
          alpha: 1
        });
      }
    }

    _processEvents(events) {
      if (!events || events.length === 0) return;
      let dirty = false;

      for (const ev of events) {
        dirty = true;
        const ang = Number.isFinite(ev.angle) ? ev.angle : this.paddle.angle;
        const hx = this.cx + Math.cos(ang) * this.orbitR;
        const hy = this.cy + Math.sin(ang) * this.orbitR;

        if (ev.kind === 'hold-tick') {
          this.sound.playSfx('sliderTick', 0.65);
          this._spawnPixelSparks(hx, hy, ang, 2);
          continue;
        }

        if (ev.kind === 'mine-dodge') {
          this._spawnMinePuff(hx, hy);
          continue;
        }

        if (ev.kind === 'mine-hit') {
          this.sound.playSfx('miss', 0.9);
          this.coreMood = 'hurt';
          this.coreMoodTimer = 0.55;
          this.screenShake = 8.5;
          this._spawnHitRing(hx, hy, 8, 56, '#f43f5e', 3.4);
          this._spawnPixelSparks(hx, hy, ang, 10);
          this.popups.push({ text: 'BOOM!', color: '#f43f5e', x: hx, y: hy - 14, alpha: 0.95 });
          continue;
        }

        if (ev.kind === 'miss') {
          this.coreMood = 'hurt';
          this.coreMoodTimer = 0.42;
          this.screenShake = Math.max(this.screenShake, 4.0);
          this.popups.push({ text: 'MISS', color: '#f43f5e', x: hx, y: hy - 12, alpha: 0.9 });
          continue;
        }

        // Authentic Beatblock physical hit feedback: crisp hollow impact ring + pixel sparks + spinning deflection
        this.catchFlash = 0.85;
        this.timingErrorAlpha = 0.95;
        this.coreMood = 'happy';
        this.coreMoodTimer = 0.24;

        const isBounceRebound = ev.kind === 'bounce-rebound';
        const isPerf = ev.tier === 'PERFECT' || ev.tier === 'PERFECT+';

        if (ev.noteType === 'wave') {
          this.screenShake = Math.max(this.screenShake, 7);
          this.sound.playSfx(isPerf ? 'fever' : 'hitGood');
          this.polyPulses.push({ r: this.orbitR, sides: 10, rot: 0, alpha: 0.9, color: this.theme.fg });
        } else if (ev.noteType === 'bounce' || ev.noteType === 'inverse' || ev.noteType === 'side') {
          this.sound.playSfx(isPerf ? 'spinTick' : 'hitGood', 0.82);
        } else {
          this.sound.playSfx(isPerf ? 'hitPerfect' : 'hitGood', 0.72);
        }

        this._spawnHitRing(hx, hy, 4, isPerf ? 30 : 22, this.theme.fg, isPerf ? 2.6 : 2.0);
        this._spawnPixelSparks(hx, hy, ang, isPerf ? 5 : 3);

        if (!isBounceRebound) {
          if (ev.noteType === 'block') this._spawnDeflectedBlock(ang, 'square');
          else if (ev.noteType === 'bounce') this._spawnDeflectedBlock(ang, 'triangle');
          else if (ev.noteType === 'inverse') this._spawnDeflectedBlock(ang, 'diamond');
          else if (ev.noteType === 'side') this._spawnDeflectedBlock(ang, 'ibeam');
        }

        if (ev.milestoneLabel) {
          this.sound.playSfx('spinTick', 0.85);
          this.polyPulses.push({ r: this.orbitR, sides: 8, rot: 0.2, alpha: 0.7, color: this.theme.fg });
        }
      }

      if (dirty) {
        this._emitHud();
        if (this.judgment.failed && !this.finished) {
          this._finishSong();
        }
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

    _isTenseUpcoming(songTime) {
      for (let i = 0; i < this.notes.length; i++) {
        const n = this.notes[i];
        if (n.judged) continue;
        if (n.time - songTime > 0.44) break;
        if ((n.type === 'side' || n.type === 'minehold') && n.time - songTime >= -0.05) {
          return true;
        }
      }
      return false;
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
        if (this.paddleTrail.length > 10) this.paddleTrail.shift();
      }
      if (this.keysDown.has('ArrowRight') || this.keysDown.has('KeyD')) {
        this.paddle.applyKeyboardSteer(1, dt, songTime);
        this.paddleTrail.push({ angle: this.paddle.angle, alpha: 0.9 });
        if (this.paddleTrail.length > 10) this.paddleTrail.shift();
      }

      this.paddle.stepRecoil(dt);

      // Section palette switching synchronized with song phrases
      const secIdx = this.chart.getSectionIndexAt(songTime);
      if (secIdx !== this.currentSectionIdx) {
        this.currentSectionIdx = secIdx;
        this.theme = getSectionTheme(this.themeSeed, secIdx);
        this.polyPulses.push({ r: this.orbitR, sides: 10, rot: songTime * 0.2, alpha: 0.65, color: this.theme.fg });
      }

      const odStatus = this.judgment.updateOverdrive(dt);
      if (odStatus === 'auto-activated') {
        this.sound.playSfx('fever');
        this.polyPulses.push({ r: this.orbitR, sides: 8, rot: 0, alpha: 0.85, color: this.theme.fg });
        this.milestones.push({ text: 'OVERDRIVE x2', color: this.theme.fg, y: this.cy - this.orbitR - 46, alpha: 1.3 });
      }
      if ((this.judgment.overdriveActive || this.judgment.overdriveReady) && nowMs - this._lastHudEmitMs > 110) {
        this._emitHud();
      }

      this.blinkTimer -= dt;
      if (this.blinkTimer <= 0) {
        if (!this.isBlinking) {
          this.isBlinking = true;
          this.blinkTimer = 0.10;
        } else {
          this.isBlinking = false;
          this.blinkTimer = 2.4 + Math.random() * 2.5;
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
          this.polyPulses.push({
            r: this.orbitR * 1.15,
            sides: beatIdx % 2 === 0 ? 8 : 10,
            rot: beatIdx * 0.15,
            alpha: this.judgment.overdriveActive ? 0.36 : 0.20,
            color: this.theme.fg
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

      this.catchFlash = Math.max(0, this.catchFlash - dt * 5.0);
      this.screenShake = Math.max(0, this.screenShake - dt * 28);
      this.timingErrorAlpha = Math.max(0, this.timingErrorAlpha - dt * 1.1);

      const spec = this.sound.getEnergySpectrum();
      const beatPhase = Math.max(0, (((songTime - this.beatOffset) * this.bpm) / 60) % 1);
      const pulse = Math.pow(1 - beatPhase, 2.6);

      // Smooth dynamic camera zoom & pan
      const camTarget = this.chart.getCameraAt(songTime);
      const camLerp = clamp(dt * 4.5, 0.04, 1);
      this.camZoomCur += (camTarget.zoom - this.camZoomCur) * camLerp;
      this.camPanX += (camTarget.panX - this.camPanX) * camLerp;
      this.camPanY += (camTarget.panY - this.camPanY) * camLerp;
      const totalZoom = this.camZoomCur + pulse * 0.012 + spec.bass * 0.008;

      ctx.save();
      ctx.scale(this.dpr, this.dpr);

      // Background & static edge oscilloscopes rendered in screen space
      this._renderBackdrop(ctx, w, h, songTime, dt, pulse);

      // Camera-transformed playfield
      ctx.save();
      if (this.screenShake > 0.15) {
        ctx.translate((Math.random() - 0.5) * this.screenShake, (Math.random() - 0.5) * this.screenShake);
      }
      ctx.translate(this.cx + this.camPanX, this.cy + this.camPanY);
      ctx.scale(totalZoom, totalZoom);
      ctx.translate(-this.cx, -this.cy);

      this._renderOrbitGuides(ctx, songTime, pulse);
      this._renderNotes(ctx, songTime);
      this._renderCrankyCore(ctx, songTime, pulse);
      this._renderPaddles(ctx, dt);
      this._renderEffects(ctx, dt);
      ctx.restore();

      // Screen-space minimalist Beatblock HUD overlays
      this._renderOscilloscopes(ctx, w, h);
      this._renderComboAndTiming(ctx, w, h);
      this._renderCustomReticle(ctx);
      this._renderLeadIn(ctx, songTime);

      ctx.restore();
      this.rafId = requestAnimationFrame(this._loop);
    }

    _drawPolygon(ctx, cx, cy, r, sides, rot) {
      ctx.beginPath();
      for (let v = 0; v < sides; v++) {
        const va = rot + (v * Math.PI * 2) / sides;
        const vx = cx + Math.cos(va) * r;
        const vy = cy + Math.sin(va) * r;
        if (v === 0) ctx.moveTo(vx, vy);
        else ctx.lineTo(vx, vy);
      }
      ctx.closePath();
    }

    _renderBackdrop(ctx, w, h, songTime, dt, pulse) {
      ctx.fillStyle = this.theme.bg;
      ctx.fillRect(0, 0, w, h);

      if (this.coverImg) {
        ctx.save();
        ctx.globalAlpha = 0.08;
        const scale = Math.max(w / this.coverImg.width, h / this.coverImg.height);
        const dw = this.coverImg.width * scale;
        const dh = this.coverImg.height * scale;
        ctx.drawImage(this.coverImg, (w - dw) * 0.5, (h - dh) * 0.5, dw, dh);
        ctx.restore();

        const vig = ctx.createRadialGradient(this.cx, this.cy, this.orbitR, this.cx, this.cy, Math.max(w, h) * 0.65);
        vig.addColorStop(0, 'rgba(0, 0, 0, 0.25)');
        vig.addColorStop(1, 'rgba(0, 0, 0, 0.85)');
        ctx.fillStyle = vig;
        ctx.fillRect(0, 0, w, h);
      }

      // Rotating concentric Beatblock octagon & decagon beat-rings
      ctx.save();
      ctx.strokeStyle = this.theme.grid;
      ctx.lineWidth = 1.6;
      const baseRot = songTime * 0.16;
      this._drawPolygon(ctx, this.cx + this.camPanX * 0.4, this.cy + this.camPanY * 0.4, this.orbitR * 2.1 + pulse * 8, 8, baseRot);
      ctx.stroke();
      this._drawPolygon(ctx, this.cx + this.camPanX * 0.25, this.cy + this.camPanY * 0.25, this.orbitR * 3.4 + pulse * 11, 10, -baseRot * 0.7);
      ctx.stroke();

      for (let i = this.polyPulses.length - 1; i >= 0; i--) {
        const pp = this.polyPulses[i];
        pp.r += 235 * dt;
        pp.alpha -= dt * 0.42;
        if (pp.alpha <= 0 || pp.r > Math.max(w, h) * 0.72) {
          this.polyPulses.splice(i, 1);
          continue;
        }
        ctx.globalAlpha = pp.alpha;
        ctx.strokeStyle = pp.color;
        ctx.lineWidth = 1.8;
        this._drawPolygon(ctx, this.cx, this.cy, pp.r, pp.sides, pp.rot);
        ctx.stroke();
      }
      ctx.restore();
    }

    _renderOscilloscopes(ctx, w, h) {
      const analyser = this.sound && this.sound.analyser;
      if (!analyser) return;
      const len = analyser.fftSize || 256;
      if (!this.oscBuf || this.oscBuf.length !== len) {
        this.oscBuf = new Uint8Array(len);
      }
      analyser.getByteTimeDomainData(this.oscBuf);

      ctx.save();
      ctx.strokeStyle = this.theme.fg;
      ctx.globalAlpha = 0.20;
      ctx.lineWidth = 1.6;

      const stepX = w / (len - 1);
      for (const baseY of [28, h - 28]) {
        ctx.beginPath();
        for (let i = 0; i < len; i += 2) {
          const v = (this.oscBuf[i] - 128) / 128;
          const x = i * stepX;
          const y = baseY + v * 16;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      ctx.restore();
    }

    _renderOrbitGuides(ctx, songTime, pulse) {
      // Subtle outer runway progress ring
      const outerR = Math.min(this.spawnR * 0.88, this.orbitR * 3.1);
      ctx.save();
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, outerR, 0, Math.PI * 2);
      ctx.strokeStyle = this.theme.grid;
      ctx.lineWidth = 1.4;
      ctx.stroke();

      if (songTime > 0 && this.duration > 0) {
        const prog = clamp(songTime / this.duration, 0, 1);
        ctx.beginPath();
        ctx.arc(this.cx, this.cy, outerR, -Math.PI * 0.5, -Math.PI * 0.5 + Math.PI * 2 * prog);
        ctx.strokeStyle = this.theme.fg;
        ctx.globalAlpha = 0.30;
        ctx.lineWidth = 2.4;
        ctx.stroke();
      }

      // Faint inner orbit guide
      ctx.globalAlpha = 0.22;
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, this.orbitR + pulse * 1.5, 0, Math.PI * 2);
      ctx.strokeStyle = this.theme.fg;
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.restore();
    }

    _renderCrankyCore(ctx, songTime, pulse) {
      const coreX = this.cx + this.paddle.coreOffsetX;
      const coreY = this.cy + this.paddle.coreOffsetY;
      const coreR = this.vinylR * (1 + pulse * 0.05);

      // Subtle overdrive progress halo hugging Cranky
      if (this.judgment.overdrive > 0) {
        const pct = clamp(this.judgment.overdrive / 100, 0, 1);
        ctx.beginPath();
        ctx.arc(coreX, coreY, coreR + 6, -Math.PI * 0.5, -Math.PI * 0.5 + Math.PI * 2 * pct);
        ctx.strokeStyle = this.theme.accent;
        ctx.globalAlpha = 0.65;
        ctx.lineWidth = 2.6;
        ctx.stroke();
        ctx.globalAlpha = 1;
      }

      // Crisp 2-color Beatblock Cranky body (NO mouth!)
      ctx.save();
      ctx.beginPath();
      ctx.arc(coreX, coreY, coreR, 0, Math.PI * 2);
      ctx.fillStyle = this.coreMood === 'hurt' ? '#fda4af' : this.theme.fg;
      ctx.fill();
      ctx.lineWidth = 3.8;
      ctx.strokeStyle = this.coreMood === 'hurt' ? '#881337' : this.theme.stroke;
      ctx.stroke();

      // Dynamic eye tracking shifted gently toward primary paddle angle
      const lookX = Math.cos(this.paddle.angle) * (coreR * 0.16);
      const lookY = Math.sin(this.paddle.angle) * (coreR * 0.14);
      const ex = coreX + lookX;
      const ey = coreY + lookY;
      const eyeSpread = coreR * 0.25;
      const eyeCol = this.coreMood === 'hurt' ? '#881337' : this.theme.stroke;

      ctx.strokeStyle = eyeCol;
      ctx.fillStyle = eyeCol;
      ctx.lineWidth = 3.2;
      ctx.lineCap = 'square';
      ctx.lineJoin = 'miter';

      const tense = this.coreMood !== 'hurt' && this._isTenseUpcoming(songTime);
      const happy = this.coreMood !== 'hurt' && !tense && (this.judgment.combo >= 25 || this.coreMood === 'happy' || this.judgment.overdriveActive);

      if (this.coreMood === 'hurt') {
        // Hurt wince: > <
        for (const s of [-1, 1]) {
          const cxE = ex + s * eyeSpread;
          ctx.beginPath();
          ctx.moveTo(cxE - s * 5.5, ey - 5.5);
          ctx.lineTo(cxE + s * 3.0, ey);
          ctx.lineTo(cxE - s * 5.5, ey + 5.5);
          ctx.stroke();
        }
      } else if (this.isBlinking) {
        // Blink: - -
        for (const s of [-1, 1]) {
          ctx.beginPath();
          ctx.moveTo(ex + s * eyeSpread - 4.5, ey);
          ctx.lineTo(ex + s * eyeSpread + 4.5, ey);
          ctx.stroke();
        }
      } else if (tense) {
        // Surprised / Tense: O O
        for (const s of [-1, 1]) {
          ctx.beginPath();
          ctx.rect(ex + s * eyeSpread - 4, ey - 6.5, 8, 13);
          ctx.stroke();
        }
      } else if (happy) {
        // Happy high-combo: ^ ^
        for (const s of [-1, 1]) {
          const cxE = ex + s * eyeSpread;
          ctx.beginPath();
          ctx.moveTo(cxE - 5.5, ey + 3.5);
          ctx.lineTo(cxE, ey - 4.5);
          ctx.lineTo(cxE + 5.5, ey + 3.5);
          ctx.stroke();
        }
      } else {
        // Neutral classic Cranky vertical bars: | |
        for (const s of [-1, 1]) {
          ctx.fillRect(ex + s * eyeSpread - 2.3, ey - 7.5, 4.6, 15);
        }
      }
      ctx.restore();
    }

    _renderPaddles(ctx, dt) {
      const halfArc = this.paddle.widthRad * 0.5;
      const renderR = this.orbitR + this.paddle.recoilPos;
      const angles = this.paddle.getPaddleAngles();
      const coreR = this.vinylR;

      // Subtle motion-smear trail on primary paddle
      for (let i = this.paddleTrail.length - 1; i >= 0; i--) {
        const tr = this.paddleTrail[i];
        tr.alpha -= dt * 7.0;
        if (tr.alpha <= 0) {
          this.paddleTrail.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.beginPath();
        ctx.arc(this.cx, this.cy, renderR, tr.angle - halfArc * 0.9, tr.angle + halfArc * 0.9);
        ctx.strokeStyle = this.theme.fg;
        ctx.globalAlpha = tr.alpha * 0.16;
        ctx.lineWidth = 10;
        ctx.lineCap = 'butt';
        ctx.stroke();
        ctx.restore();
      }

      // Draw double-line radial stem ONLY for primary paddle (index 0)
      const pAng = angles[0];
      const perpX = -Math.sin(pAng) * 3.8;
      const perpY = Math.cos(pAng) * 3.8;
      const x0 = this.cx + this.paddle.coreOffsetX + Math.cos(pAng) * (coreR - 1);
      const y0 = this.cy + this.paddle.coreOffsetY + Math.sin(pAng) * (coreR - 1);
      const x1 = this.cx + Math.cos(pAng) * (renderR - 5);
      const y1 = this.cy + Math.sin(pAng) * (renderR - 5);

      ctx.save();
      ctx.strokeStyle = this.theme.fg;
      ctx.lineWidth = 6.5;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();

      ctx.strokeStyle = this.theme.stroke;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(x0 + perpX, y0 + perpY);
      ctx.lineTo(x1 + perpX, y1 + perpY);
      ctx.moveTo(x0 - perpX, y0 - perpY);
      ctx.lineTo(x1 - perpX, y1 - perpY);
      ctx.stroke();
      ctx.restore();

      // Render all active paddles (index 0 primary, index 1/2 floating mirror arcs)
      for (let i = angles.length - 1; i >= 0; i--) {
        this._drawSinglePaddleArc(ctx, angles[i], renderR, halfArc, i === 0);
      }
    }

    _drawSinglePaddleArc(ctx, angle, renderR, halfArc, isPrimary) {
      const startA = angle - halfArc;
      const endA = angle + halfArc;

      ctx.save();
      ctx.lineCap = 'butt';

      // Crisp outer contrast casing
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, renderR, startA - 0.02, endA + 0.02);
      ctx.lineWidth = 17 + this.catchFlash * 2.5;
      ctx.strokeStyle = this.theme.stroke;
      ctx.stroke();

      // Solid high-contrast paddle body
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, renderR, startA, endA);
      ctx.lineWidth = 11.5 + this.catchFlash * 2.2;
      ctx.strokeStyle = isPrimary ? this.theme.fg : this.theme.accent;
      ctx.stroke();

      // Subtle inner edge rim flare on inverse back catch or side sweep
      if (isPrimary && this.paddle.backFlare > 0.08) {
        ctx.beginPath();
        ctx.arc(this.cx, this.cy, Math.max(14, renderR - 7), startA, endA);
        ctx.lineWidth = 3.5;
        ctx.strokeStyle = '#e9d5ff';
        ctx.stroke();
      }
      if (isPrimary && this.paddle.sideFlare > 0.08) {
        for (const edgeAng of [startA, endA]) {
          ctx.fillStyle = '#fde047';
          ctx.beginPath();
          ctx.arc(this.cx + Math.cos(edgeAng) * renderR, this.cy + Math.sin(edgeAng) * renderR, 5, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    }

    _renderNotes(ctx, songTime) {
      for (let i = this.notes.length - 1; i >= 0; i--) {
        const n = this.notes[i];
        if (n.judged) continue;

        if (n.type === 'bounce') {
          if (n.bounceStage > 0 || (n.time - songTime <= this.approachSec)) {
            this._renderBounceTriangle(ctx, n, songTime);
          }
          continue;
        }

        const dt = n.time - songTime;
        if (dt > this.approachSec) continue;

        if (n.type === 'hold') {
          this._renderHoldRibbon(ctx, n, songTime);
          continue;
        }

        if (n.type === 'minehold') {
          this._renderMineHoldRibbon(ctx, n, songTime);
          continue;
        }

        if (n.type === 'wave') {
          const prog = 1 - Math.max(0, dt / this.approachSec);
          const r = this.spawnR - OrbitalMath.approachCurve(1 - prog) * (this.spawnR - this.orbitR);
          ctx.save();
          ctx.globalAlpha = Math.min(1, prog * 2);
          ctx.beginPath();
          ctx.arc(this.cx, this.cy, Math.max(this.orbitR * 0.7, r), 0, Math.PI * 2);
          ctx.strokeStyle = this.theme.accent;
          ctx.lineWidth = 4;
          ctx.stroke();
          ctx.restore();
          continue;
        }

        const u = dt / this.approachSec;
        if (n.type === 'inverse') {
          this._renderInverseDiamond(ctx, n, u);
          continue;
        }

        const curvedU = OrbitalMath.approachCurve(Math.max(-0.08, u));
        const r = this.orbitR + curvedU * (this.spawnR - this.orbitR);
        const x = this.cx + Math.cos(n.angle) * r;
        const y = this.cy + Math.sin(n.angle) * r;
        const fade = clamp((1.05 - u) * 3.2, 0.25, 1);

        if (n.type === 'mine') {
          this._renderMine(ctx, x, y, n.angle, fade, songTime);
        } else if (n.type === 'side') {
          this._renderSideIBeam(ctx, x, y, n, fade);
        } else {
          this._renderStandardBlock(ctx, x, y, n.angle, fade);
        }
      }
    }

    _renderStandardBlock(ctx, x, y, angle, fade) {
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.translate(x, y);
      ctx.rotate(angle);

      // Subtle outer contrast halo so block pops cleanly over rings
      ctx.fillStyle = this.theme.fg;
      ctx.globalAlpha = fade * 0.22;
      ctx.fillRect(-13, -13, 26, 26);

      ctx.globalAlpha = fade;
      ctx.fillStyle = this.theme.fg;
      ctx.strokeStyle = this.theme.stroke;
      ctx.lineWidth = 3.2;
      ctx.fillRect(-10, -10, 20, 20);
      ctx.strokeRect(-10, -10, 20, 20);

      // Signature Beatblock central dot [·]
      ctx.fillStyle = this.theme.stroke;
      ctx.beginPath();
      ctx.arc(0, 0, 2.9, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    _renderInverseDiamond(ctx, n, u) {
      const fade = clamp((1.05 - u) * 3.0, 0.28, 1);
      const sx = this.cx + Math.cos(n.angle) * (this.orbitR * 1.55);
      const sy = this.cy + Math.sin(n.angle) * (this.orbitR * 1.55);
      const ex = this.cx + Math.cos(n.exitAngle) * this.orbitR;
      const ey = this.cy + Math.sin(n.exitAngle) * this.orbitR;

      ctx.save();
      ctx.globalAlpha = fade;

      // Dashed cross-core sightline toward exit side (180°)
      ctx.setLineDash([4, 5]);
      ctx.strokeStyle = this.theme.sub;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      ctx.setLineDash([]);

      // Constant linear radial speed all the way from spawnR -> Cranky (r=0) -> exit orbitR
      const totalDist = this.spawnR + this.orbitR;
      const uCenter = this.orbitR / Math.max(1, totalDist);
      let px;
      let py;
      if (u >= uCenter) {
        const r = ((u - uCenter) / Math.max(0.05, 1 - uCenter)) * this.spawnR;
        px = this.cx + Math.cos(n.angle) * r;
        py = this.cy + Math.sin(n.angle) * r;
      } else {
        const r = ((uCenter - u) / Math.max(0.05, uCenter)) * this.orbitR;
        px = this.cx + Math.cos(n.exitAngle) * r;
        py = this.cy + Math.sin(n.exitAngle) * r;
      }

      // Verified double-bordered Inverse Diamond with central dot
      ctx.translate(px, py);
      ctx.rotate((u >= uCenter ? n.angle : n.exitAngle) + Math.PI * 0.25);

      ctx.fillStyle = this.theme.fg;
      ctx.strokeStyle = this.theme.stroke;
      ctx.lineWidth = 3.0;
      ctx.fillRect(-11, -11, 22, 22);
      ctx.strokeRect(-11, -11, 22, 22);

      ctx.lineWidth = 1.8;
      ctx.strokeRect(-6.5, -6.5, 13, 13);

      ctx.fillStyle = this.theme.stroke;
      ctx.beginPath();
      ctx.arc(0, 0, 2.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    _renderBounceTriangle(ctx, n, songTime) {
      const bounceList = Array.isArray(n.bounces) && n.bounces.length > 0
        ? n.bounces
        : [{ time: n.reboundTime, angle: n.reboundAngle }];
      const stage = n.bounceStage || 0;
      const hasMoreBounces = stage < bounceList.length;

      let x;
      let y;
      let rot;
      let fade = 1;

      const drawPreviewArc = (fromAngle, toAngle, alphaScale = 0.35) => {
        ctx.save();
        ctx.globalAlpha = fade * alphaScale;
        ctx.setLineDash([4, 5]);
        ctx.strokeStyle = this.theme.fg;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        for (let s = 0; s <= 10; s++) {
          const p = s / 10;
          const rp = this.orbitR + Math.sin(p * Math.PI) * (this.orbitR * 1.45);
          const ap = OrbitalMath.lerpAngle(fromAngle, toAngle, p);
          const px = this.cx + Math.cos(ap) * rp;
          const py = this.cy + Math.sin(ap) * rp;
          if (s === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
        ctx.restore();
      };

      if (stage === 0) {
        const u = (n.time - songTime) / this.approachSec;
        const curvedU = OrbitalMath.approachCurve(Math.max(-0.08, u));
        const r = this.orbitR + curvedU * (this.spawnR - this.orbitR);
        x = this.cx + Math.cos(n.angle) * r;
        y = this.cy + Math.sin(n.angle) * r;
        rot = n.angle + Math.PI; // pointing inward toward center
        fade = clamp((1.05 - u) * 3.0, 0.28, 1);

        drawPreviewArc(n.angle, bounceList[0].angle, 0.35);
      } else {
        const fromT = stage === 1 ? n.time : bounceList[stage - 2].time;
        const fromA = stage === 1 ? n.angle : bounceList[stage - 2].angle;
        const toLanding = bounceList[Math.min(stage - 1, bounceList.length - 1)];
        const airDur = Math.max(0.1, toLanding.time - fromT);
        const p = clamp((songTime - fromT) / airDur, 0, 1.05);
        const r = this.orbitR + Math.sin(clamp(p, 0, 1) * Math.PI) * (this.orbitR * 1.45);
        const ang = OrbitalMath.lerpAngle(fromA, toLanding.angle, clamp(p, 0, 1));
        x = this.cx + Math.cos(ang) * r;
        y = this.cy + Math.sin(ang) * r;
        rot = ang + p * Math.PI * 2;

        if (hasMoreBounces) {
          drawPreviewArc(toLanding.angle, bounceList[stage].angle, 0.28);
        }
      }

      // Verified equilateral Triangle: hollow ring when more bounces remain, solid dot on final hit
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.translate(x, y);
      ctx.rotate(rot);

      const drawTri = (rad) => {
        ctx.beginPath();
        ctx.moveTo(rad, 0);
        ctx.lineTo(-rad * 0.72, -rad * 0.88);
        ctx.lineTo(-rad * 0.72, rad * 0.88);
        ctx.closePath();
      };

      ctx.strokeStyle = this.theme.fg;
      ctx.lineWidth = 5;
      ctx.globalAlpha = fade * 0.25;
      drawTri(14);
      ctx.stroke();

      ctx.globalAlpha = fade;
      ctx.fillStyle = this.theme.fg;
      ctx.strokeStyle = this.theme.stroke;
      ctx.lineWidth = 3.0;
      drawTri(13.5);
      ctx.fill();
      ctx.stroke();

      if (hasMoreBounces) {
        ctx.strokeStyle = this.theme.stroke;
        ctx.lineWidth = 2.1;
        ctx.beginPath();
        ctx.arc(-2, 0, 3.6, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.fillStyle = this.theme.stroke;
        ctx.beginPath();
        ctx.arc(-2, 0, 2.9, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    _renderSideIBeam(ctx, x, y, n, fade) {
      // Subtle tangential strike-zone tick on the orbit ring indicating approach side
      if (this.sideMode === 'default') {
        const dir = n.direction >= 0 ? 1 : -1;
        ctx.save();
        ctx.globalAlpha = fade * 0.55;
        ctx.strokeStyle = this.theme.accent;
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.arc(this.cx, this.cy, this.orbitR, n.angle - dir * 0.28, n.angle);
        ctx.stroke();
        ctx.restore();
      }

      ctx.save();
      ctx.globalAlpha = fade;
      ctx.translate(x, y);
      ctx.rotate(n.angle);

      // Radially-oriented flanged I-beam bar [I]
      ctx.fillStyle = this.theme.fg;
      ctx.strokeStyle = this.theme.stroke;
      ctx.lineWidth = 2.8;

      ctx.beginPath();
      ctx.moveTo(-12, -8);
      ctx.lineTo(12, -8);
      ctx.lineTo(12, -4);
      ctx.lineTo(6, -4);
      ctx.lineTo(6, 4);
      ctx.lineTo(12, 4);
      ctx.lineTo(12, 8);
      ctx.lineTo(-12, 8);
      ctx.lineTo(-12, 4);
      ctx.lineTo(-6, 4);
      ctx.lineTo(-6, -4);
      ctx.lineTo(-12, -4);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Central dot
      ctx.fillStyle = this.theme.stroke;
      ctx.beginPath();
      ctx.arc(0, 0, 2.6, 0, Math.PI * 2);
      ctx.fill();

      // Tangential chevron indicators (<< [I] >> in lenient/auto, directional in default)
      const drawChevron = (side, offset) => {
        ctx.strokeStyle = this.theme.fg;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(-3.5, side * (offset - 3.5));
        ctx.lineTo(0, side * offset);
        ctx.lineTo(3.5, side * (offset - 3.5));
        ctx.stroke();
      };

      if (this.sideMode === 'default') {
        const s = n.direction >= 0 ? 1 : -1;
        drawChevron(s, 14);
        drawChevron(s, 19);
      } else {
        drawChevron(1, 14);
        drawChevron(1, 19);
        drawChevron(-1, 14);
        drawChevron(-1, 19);
      }
      ctx.restore();
    }

    _renderMine(ctx, x, y, angle, fade, songTime) {
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.translate(x, y);
      ctx.rotate(angle + songTime * 1.4);

      // Spiky dark square with bright high-contrast outer outline
      const outer = 15.5;
      const inner = 9.5;
      ctx.fillStyle = this.theme.mine;
      ctx.strokeStyle = this.theme.mineStroke;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      for (let k = 0; k < 16; k++) {
        const rr = k % 2 === 0 ? outer : inner;
        const a = (k * Math.PI) / 8;
        if (k === 0) ctx.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
        else ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Signature #-grid crosshatch inside mine
      ctx.strokeStyle = this.theme.mineStroke;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(-5, -3);
      ctx.lineTo(5, -3);
      ctx.moveTo(-5, 3);
      ctx.lineTo(5, 3);
      ctx.moveTo(-3, -5);
      ctx.lineTo(-3, 5);
      ctx.moveTo(3, -5);
      ctx.lineTo(3, 5);
      ctx.stroke();
      ctx.restore();
    }

    _renderHoldRibbon(ctx, n, songTime) {
      const steps = 32;
      const span = Math.max(0.05, n.endTime - n.time);

      const tracePath = () => {
        ctx.beginPath();
        let started = false;
        for (let s = 0; s <= steps; s++) {
          const u = s / steps;
          const sampleT = n.time + span * u;
          if (sampleT < songTime) continue;
          const dt = sampleT - songTime;
          const r = this.orbitR + OrbitalMath.approachCurve(Math.max(0, dt / this.approachSec)) * (this.spawnR - this.orbitR);
          const ang = OrbitalMath.sampleRibbonAngle(n, sampleT);
          const px = this.cx + Math.cos(ang) * r;
          const py = this.cy + Math.sin(ang) * r;
          if (!started) {
            ctx.moveTo(px, py);
            started = true;
          } else {
            ctx.lineTo(px, py);
          }
        }
      };

      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // Outer thick casing
      tracePath();
      ctx.lineWidth = 15;
      ctx.strokeStyle = this.theme.stroke;
      ctx.stroke();

      // Solid inner ribbon body
      tracePath();
      ctx.lineWidth = 9.5;
      ctx.strokeStyle = n.hit ? this.theme.accent : this.theme.fg;
      ctx.stroke();

      // Circular (·) caps on active head, intermediate S-curve pivot joints & tail
      const drawCap = (tSample, rad = 9.5) => {
        const dt = Math.max(0, tSample - songTime);
        const r = this.orbitR + OrbitalMath.approachCurve(dt / this.approachSec) * (this.spawnR - this.orbitR);
        const ang = OrbitalMath.sampleRibbonAngle(n, tSample);
        const cxC = this.cx + Math.cos(ang) * r;
        const cyC = this.cy + Math.sin(ang) * r;
        ctx.beginPath();
        ctx.arc(cxC, cyC, rad, 0, Math.PI * 2);
        ctx.fillStyle = this.theme.fg;
        ctx.fill();
        ctx.lineWidth = 2.6;
        ctx.strokeStyle = this.theme.stroke;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(cxC, cyC, rad * 0.27, 0, Math.PI * 2);
        ctx.fillStyle = this.theme.stroke;
        ctx.fill();
      };

      if (Array.isArray(n.segments) && n.segments.length > 1) {
        for (let s = 0; s < n.segments.length - 1; s++) {
          const jt = n.segments[s].endTime;
          if (jt > songTime && jt - songTime <= this.approachSec * 1.15) {
            drawCap(jt, 7.5);
          }
        }
      }
      drawCap(Math.max(n.time, songTime), 9.5);
      if (n.endTime - songTime <= this.approachSec * 1.15) {
        drawCap(n.endTime, 9.5);
      }
      ctx.restore();
    }

    _renderMineHoldRibbon(ctx, n, songTime) {
      const steps = 32;
      const span = Math.max(0.05, n.endTime - n.time);

      const tracePath = () => {
        ctx.beginPath();
        let started = false;
        for (let s = 0; s <= steps; s++) {
          const u = s / steps;
          const sampleT = n.time + span * u;
          if (sampleT < songTime) continue;
          const dt = sampleT - songTime;
          const r = this.orbitR + OrbitalMath.approachCurve(Math.max(0, dt / this.approachSec)) * (this.spawnR - this.orbitR);
          const ang = OrbitalMath.sampleRibbonAngle(n, sampleT);
          const px = this.cx + Math.cos(ang) * r;
          const py = this.cy + Math.sin(ang) * r;
          if (!started) {
            ctx.moveTo(px, py);
            started = true;
          } else {
            ctx.lineTo(px, py);
          }
        }
      };

      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // High-contrast bright outer hazard casing
      tracePath();
      ctx.lineWidth = 14.5;
      ctx.strokeStyle = this.theme.mineStroke;
      ctx.stroke();

      // Solid dark danger ribbon interior
      tracePath();
      ctx.lineWidth = 9.0;
      ctx.strokeStyle = this.theme.mine;
      ctx.stroke();

      // Thin inner parallel dashed hazard guide
      tracePath();
      ctx.setLineDash([5, 5]);
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = this.theme.mineStroke;
      ctx.stroke();
      ctx.setLineDash([]);

      // Spiky mine caps at active head, intermediate zig-zag bends & tail
      const drawMineCap = (tSample) => {
        const dt = Math.max(0, tSample - songTime);
        const r = this.orbitR + OrbitalMath.approachCurve(dt / this.approachSec) * (this.spawnR - this.orbitR);
        const ang = OrbitalMath.sampleRibbonAngle(n, tSample);
        this._renderMine(ctx, this.cx + Math.cos(ang) * r, this.cy + Math.sin(ang) * r, ang, 1, songTime);
      };

      if (Array.isArray(n.segments) && n.segments.length > 1) {
        for (let s = 0; s < n.segments.length - 1; s++) {
          const jt = n.segments[s].endTime;
          if (jt > songTime && jt - songTime <= this.approachSec * 1.15) {
            drawMineCap(jt);
          }
        }
      }
      drawMineCap(Math.max(n.time, songTime));
      if (n.endTime - songTime <= this.approachSec * 1.15) {
        drawMineCap(n.endTime);
      }
      ctx.restore();
    }

    _renderEffects(ctx, dt) {
      // Crisp expanding hollow Hit-Impact Rings right at paddle contact point
      for (let i = this.hitRings.length - 1; i >= 0; i--) {
        const hr = this.hitRings[i];
        hr.r += (hr.maxR - hr.r) * 0.24;
        hr.alpha -= dt * 3.8;
        if (hr.alpha <= 0) {
          this.hitRings.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.globalAlpha = hr.alpha;
        ctx.strokeStyle = hr.color;
        ctx.lineWidth = hr.lineWidth;
        ctx.beginPath();
        ctx.arc(hr.x, hr.y, hr.r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Scalloped hollow dissolve puffs when mines pass safely
      for (let i = this.minePuffs.length - 1; i >= 0; i--) {
        const mp = this.minePuffs[i];
        mp.r += (mp.maxR - mp.r) * 0.22;
        mp.alpha -= dt * 3.2;
        if (mp.alpha <= 0) {
          this.minePuffs.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.globalAlpha = mp.alpha;
        ctx.strokeStyle = mp.color;
        ctx.lineWidth = 2.0;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.arc(mp.x, mp.y, mp.r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Spinning deflected note silhouettes flying outward away from Cranky
      for (let i = this.deflectedBlocks.length - 1; i >= 0; i--) {
        const db = this.deflectedBlocks[i];
        db.x += db.vx * dt;
        db.y += db.vy * dt;
        db.vx *= Math.exp(-2.6 * dt);
        db.vy *= Math.exp(-2.6 * dt);
        db.rot += db.vrot * dt;
        db.alpha -= dt * 2.9;
        if (db.alpha <= 0) {
          this.deflectedBlocks.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.globalAlpha = db.alpha * 0.85;
        ctx.translate(db.x, db.y);
        ctx.rotate(db.rot + (db.shape === 'diamond' ? Math.PI * 0.25 : 0));
        ctx.fillStyle = this.theme.fg;
        ctx.strokeStyle = this.theme.stroke;
        ctx.lineWidth = 2.2;
        const s = db.size * clamp(db.alpha, 0.35, 1);
        if (db.shape === 'triangle') {
          ctx.beginPath();
          ctx.moveTo(s * 0.7, 0);
          ctx.lineTo(-s * 0.5, -s * 0.6);
          ctx.lineTo(-s * 0.5, s * 0.6);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        } else if (db.shape === 'ibeam') {
          ctx.fillRect(-s * 0.65, -s * 0.3, s * 1.3, s * 0.6);
          ctx.strokeRect(-s * 0.65, -s * 0.3, s * 1.3, s * 0.6);
        } else {
          ctx.fillRect(-s * 0.5, -s * 0.5, s, s);
          ctx.strokeRect(-s * 0.5, -s * 0.5, s, s);
        }
        ctx.restore();
      }

      // Square pixel debris sparks
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.alpha -= dt * 3.0;
        if (p.alpha <= 0) {
          this.particles.splice(i, 1);
          continue;
        }
        ctx.globalAlpha = p.alpha;
        ctx.fillStyle = p.color;
        ctx.fillRect(p.x - p.r, p.y - p.r, p.r * 2, p.r * 2);
      }
      ctx.globalAlpha = 1;

      // Minimal error-only text cues (NO judgment spam on clean hits!)
      for (let i = this.popups.length - 1; i >= 0; i--) {
        const pop = this.popups[i];
        pop.y -= 20 * dt;
        pop.alpha -= dt * 2.5;
        if (pop.alpha <= 0) {
          this.popups.splice(i, 1);
          continue;
        }
        ctx.globalAlpha = clamp(pop.alpha, 0, 1);
        ctx.font = '800 12px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.fillStyle = pop.color;
        ctx.fillText(pop.text, pop.x, pop.y);
        ctx.globalAlpha = 1;
      }

      for (let i = this.milestones.length - 1; i >= 0; i--) {
        const m = this.milestones[i];
        m.y -= 12 * dt;
        m.alpha -= dt * 0.8;
        if (m.alpha <= 0) {
          this.milestones.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.globalAlpha = Math.min(1, m.alpha);
        ctx.font = '800 16px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.fillStyle = m.color;
        ctx.fillText(m.text, this.cx, m.y);
        ctx.restore();
      }
    }

    _renderComboAndTiming(ctx, w, h) {
      // Minimalist Beatblock bottom-left combo counter ("XXX combo!")
      ctx.save();
      ctx.font = '800 22px "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      ctx.fillStyle = this.theme.fg;
      ctx.globalAlpha = this.judgment.combo > 0 ? 0.94 : 0.45;
      ctx.fillText(`${this.judgment.combo} combo!`, 22, h - 22);

      // Compact multi-paddle badge if active
      if (this.paddle.paddleCount >= 2) {
        ctx.textAlign = 'center';
        ctx.font = '800 11px "JetBrains Mono", monospace';
        ctx.globalAlpha = 0.82;
        ctx.fillStyle = this.theme.accent;
        ctx.fillText(this.paddle.paddleCount === 3 ? 'TRIPLE PADDLE' : 'DUAL PADDLE', w * 0.5, h - 38);
      }

      if (this.judgment.overdriveReady && !this.judgment.overdriveActive) {
        ctx.textAlign = 'right';
        ctx.font = '700 11px "JetBrains Mono", monospace';
        ctx.globalAlpha = 0.88;
        ctx.fillStyle = this.theme.accent;
        ctx.fillText('OVERDRIVE READY [RMB / SHIFT]', w - 22, h - 22);
      }
      ctx.restore();

      // Subtle bottom-center timing tick bar
      const mw = 136;
      const mx = w * 0.5;
      const my = h - 22;
      ctx.fillStyle = this.theme.grid;
      ctx.fillRect(mx - mw * 0.5, my, mw, 2.5);
      ctx.fillStyle = this.theme.fg;
      ctx.fillRect(mx - 1, my - 3.5, 2, 9.5);

      if (this.judgment.lastTimingErrorMs !== null && this.timingErrorAlpha > 0) {
        const norm = clamp(this.judgment.lastTimingErrorMs / this.chart.windows.goodMs, -1, 1);
        const px = mx + norm * (mw * 0.48);
        ctx.globalAlpha = this.timingErrorAlpha;
        ctx.fillStyle = this.theme.fg;
        ctx.beginPath();
        ctx.arc(px, my + 1.2, 4.0, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    }

    _renderCustomReticle(ctx) {
      ctx.save();
      ctx.translate(this.mouseX, this.mouseY);
      ctx.strokeStyle = this.theme.fg;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, 8, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = this.theme.fg;
      ctx.beginPath();
      ctx.arc(0, 0, 2.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    _renderLeadIn(ctx, songTime) {
      if (songTime >= 0) return;
      const secLeft = Math.ceil(-songTime);
      ctx.save();
      ctx.font = '800 38px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = this.theme.fg;
      ctx.fillText(secLeft > 0 ? String(secLeft) : 'GO!', this.cx, this.cy - this.orbitR - 44);
      ctx.font = '600 12px "Plus Jakarta Sans", sans-serif';
      ctx.fillStyle = this.theme.sub;
      ctx.fillText('100% Rotasi Mouse • Blok [·] Depan • Diamond Inverse Belakang • I-Beam Sapu Samping • Hindari Ranjau', this.cx, this.cy + this.orbitR + 46);
      ctx.restore();
    }
  }

  global.OrbitalEngine = OrbitalEngine;
})(window);
