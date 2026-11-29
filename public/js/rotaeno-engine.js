/**
 * AuraBeat Rotaeno Engine v3 (Authentic 1:1 Left/Right Active Fan Zones & OEM-Invariant Gravity Lock)
 * - Left (9 o'clock, PI) & Right (3 o'clock, 0) Active Fan Zones + white Catch Lines + inward arrows ▶ / ◀
 * - Single unified 360 rotating space tunnel: every note transforms via scrAng = n.angle - this.stageAngle
 * - OEM- & orientation-invariant 2D gravity cross/dot roll fused with rotationRate.gamma at natural 1.0x gain
 * - Pinhole 3D perspective depth, Ruby-Red Catch Trails (0ms auto-catch), Dual-Thumb Chords, Slide holds, Flicks & Rotate slams
 */
(function (global) {
  'use strict';

  function wrapPi(a) {
    let x = a;
    while (x > Math.PI) x -= Math.PI * 2;
    while (x < -Math.PI) x += Math.PI * 2;
    return x;
  }

  function angleDiff(a, b) {
    return Math.abs(wrapPi(a - b));
  }

  function lerpAngle(a, b, t) {
    return a + wrapPi(b - a) * t;
  }

  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  class RotaenoEngine {
    constructor(opts) {
      this.canvas = opts.canvas;
      this.ctx = this.canvas.getContext('2d', { alpha: false, desynchronized: true }) || this.canvas.getContext('2d');
      this.sound = opts.soundEngine;
      this.chart = opts.chart;
      this.noteSpeed = opts.noteSpeed || 1.0;
      this.gyroSensitivity = Number(opts.gyroSensitivity) || 1.0;
      this.noFail = Boolean(opts.noFail);
      this.onHudUpdate = opts.onHudUpdate || (() => {});
      this.onFinish = opts.onFinish || (() => {});
      this.onPause = opts.onPause || (() => {});

      this.notes = (this.chart.notes || []).map(n => ({
        ...n,
        hit: false,
        judged: false,
        holding: false,
        releaseGrace: 0,
        lastTickTime: -1
      }));

      this.bpm = this.chart.bpm || 120;
      this.duration = this.chart.duration || 120;
      this.approachSec = (this.chart.approachSec || 1.05) / Math.max(0.75, Math.min(1.5, this.noteSpeed));
      this.catchHalfArc = (((this.chart.catchZoneDeg || 46) * Math.PI) / 180) * 0.5;
      this.perfectPlusSec = (this.chart.perfectPlusMs || 40) / 1000;
      this.perfectSec = (this.chart.perfectMs || 80) / 1000;
      this.goodSec = (this.chart.goodMs || 120) / 1000;
      this.missSec = Math.max(0.155, this.goodSec + 0.035);

      this.score = 0;
      this.combo = 0;
      this.maxCombo = 0;
      this.perfect = 0;
      this.good = 0;
      this.miss = 0;

      this.maxHp = 250;
      this.hp = 250;
      this.fever = 0;
      this.feverActive = false;
      this.feverTimeLeft = 0;
      this.lastMilestone = 0;

      // Single unified world rotation (0 = level horizontal: 0 rad on Right, PI rad on Left)
      this.stageAngle = 0;
      this.targetStageAngle = 0;
      this.steerVel = 0;
      this.gyroActive = false;
      this.fusedRoll = 0;
      this.baseGx = null;
      this.baseGy = null;
      this.calibSumX = 0;
      this.calibSumY = 0;
      this.calibCount = 0;
      this.lastMotionMs = 0;
      this.gyroOffsetAngle = 0;
      this.touchSteerOffset = 0;

      this.runnerMood = 'idle';
      this.moodTimer = 0;
      this.sideFlash = [0, 0];
      this.activeSideHold = [0, 0];
      this.ringZoomPulse = 0;
      this.screenShake = 0;
      this.activeTouches = new Map();
      this.keysDown = new Set();

      this.particles = [];
      this.ringFlares = [];
      this.popups = [];
      this.milestones = [];
      this.stars = this._initStars(56);

      this._bgGrad = null;
      this._bgFeverGrad = null;
      this._lastFrameMs = 0;
      this._lastHudEmitMs = 0;
      this.cx = 480;
      this.cy = 270;
      this.ringR = 200;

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
      this.dpr = Math.min(1.75, window.devicePixelRatio || 1);
      this.width = 960;
      this.height = 540;

      this._onResize = this._resize.bind(this);
      this._onDeviceMotion = this._handleMotion.bind(this);
      this._onTouchStart = this._handleTouchStart.bind(this);
      this._onTouchMove = this._handleTouchMove.bind(this);
      this._onTouchEnd = this._handleTouchEnd.bind(this);
      this._onMouseDown = this._handleMouseDown.bind(this);
      this._onMouseUp = this._handleMouseUp.bind(this);
      this._onKeyDown = this._handleKeyDown.bind(this);
      this._onKeyUp = this._handleKeyUp.bind(this);
      this._loop = this._tick.bind(this);
    }

    _initStars(count) {
      const arr = [];
      for (let i = 0; i < count; i++) {
        arr.push({
          angle: Math.random() * Math.PI * 2,
          dist: 0.08 + Math.random() * 0.92,
          spd: 0.25 + Math.random() * 0.55,
          size: 1.2 + Math.random() * 2.2
        });
      }
      return arr;
    }

    start() {
      this._resize();
      this._lastFrameMs = 0;

      window.addEventListener('resize', this._onResize);
      window.addEventListener('devicemotion', this._onDeviceMotion);
      this.canvas.addEventListener('touchstart', this._onTouchStart, { passive: false });
      this.canvas.addEventListener('touchmove', this._onTouchMove, { passive: false });
      this.canvas.addEventListener('touchend', this._onTouchEnd, { passive: false });
      this.canvas.addEventListener('touchcancel', this._onTouchEnd, { passive: false });
      this.canvas.addEventListener('mousedown', this._onMouseDown);
      window.addEventListener('mouseup', this._onMouseUp);
      window.addEventListener('keydown', this._onKeyDown);
      window.addEventListener('keyup', this._onKeyUp);

      this.running = true;
      this.paused = false;
      this.finished = false;
      this.sound.startSong(this.sound.currentBuffer, 2.0);
      this.rafId = requestAnimationFrame(this._loop);
    }

    pause() {
      if (!this.running || this.paused) return;
      this.paused = true;
      this._lastFrameMs = 0;
      this.lastMotionMs = 0;
      this.activeTouches.clear();
      this.activeSideHold = [0, 0];
      this.sound.pauseSong();
    }

    resume() {
      if (!this.running || !this.paused) return;
      this.paused = false;
      this._lastFrameMs = 0;
      this.lastMotionMs = 0;
      this.sound.resumeSong();
      this.rafId = requestAnimationFrame(this._loop);
    }

    destroy() {
      this.running = false;
      if (this.rafId) cancelAnimationFrame(this.rafId);
      window.removeEventListener('resize', this._onResize);
      window.removeEventListener('devicemotion', this._onDeviceMotion);
      this.canvas.removeEventListener('touchstart', this._onTouchStart);
      this.canvas.removeEventListener('touchmove', this._onTouchMove);
      this.canvas.removeEventListener('touchend', this._onTouchEnd);
      this.canvas.removeEventListener('touchcancel', this._onTouchEnd);
      this.canvas.removeEventListener('mousedown', this._onMouseDown);
      window.removeEventListener('mouseup', this._onMouseUp);
      window.removeEventListener('keydown', this._onKeyDown);
      window.removeEventListener('keyup', this._onKeyUp);
      this.sound.stopSong();
    }

    _resize() {
      const rect = this.canvas.getBoundingClientRect();
      this.dpr = Math.min(1.75, window.devicePixelRatio || 1);
      this.width = Math.max(320, rect.width || window.innerWidth);
      this.height = Math.max(240, rect.height || window.innerHeight);
      this.canvas.width = Math.floor(this.width * this.dpr);
      this.canvas.height = Math.floor(this.height * this.dpr);

      this.cx = this.width * 0.5;
      this.cy = this.height * 0.52;
      this.ringR = Math.min(this.width * 0.43, this.height * 0.45);

      const gNorm = this.ctx.createRadialGradient(this.cx, this.cy, 20, this.cx, this.cy, Math.max(this.width, this.height) * 0.72);
      gNorm.addColorStop(0, 'rgba(20, 34, 58, 0.72)');
      gNorm.addColorStop(1, 'rgba(6, 9, 14, 0.96)');
      this._bgGrad = gNorm;

      const gFev = this.ctx.createRadialGradient(this.cx, this.cy, 20, this.cx, this.cy, Math.max(this.width, this.height) * 0.72);
      gFev.addColorStop(0, 'rgba(5, 213, 148, 0.25)');
      gFev.addColorStop(0.55, 'rgba(56, 189, 248, 0.16)');
      gFev.addColorStop(1, 'rgba(6, 9, 14, 0.94)');
      this._bgFeverGrad = gFev;
    }

    recalibrateGyro() {
      this.fusedRoll = 0;
      this.baseGx = null;
      this.baseGy = null;
      this.calibSumX = 0;
      this.calibSumY = 0;
      this.calibCount = 0;
      this.gyroOffsetAngle = 0;
      this.touchSteerOffset = 0;
      this.targetStageAngle = 0;
      this.popups.push({ text: 'GYRO RESET!', sub: '', color: '#38bdf8', x: this.cx, y: this.cy - 48, alpha: 1.1 });
    }

    /**
     * OEM- & Orientation-Invariant 2D Gravity Cross/Dot Roll + Gyro Complementary Fusion
     * Computes exact signed angular displacement from player's initial resting gravity vector
     * so 90/-90 landscape, pitch tilt, and OEM axis quirks never cause gimbal lock or jumps.
     */
    _handleMotion(e) {
      try {
        if (!this.running || this.paused) return;
        const acc = e.accelerationIncludingGravity;
        const rr = e.rotationRate;
        if (!acc && !rr) return;

        const nowMs = performance.now();
        const dtS = this.lastMotionMs ? clamp((nowMs - this.lastMotionMs) / 1000, 0.002, 0.05) : 0.016;
        this.lastMotionMs = nowMs;

        const ax = acc && Number.isFinite(acc.x) ? acc.x : 0;
        const ay = acc && Number.isFinite(acc.y) ? acc.y : 0;
        const magXY = Math.hypot(ax, ay);

        if (this.baseGx === null) {
          if (magXY > 2.4) {
            this.calibSumX += ax;
            this.calibSumY += ay;
            this.calibCount++;
            if (this.calibCount >= 4) {
              this.baseGx = this.calibSumX / this.calibCount;
              this.baseGy = this.calibSumY / this.calibCount;
              this.fusedRoll = 0;
            }
          }
          return;
        }

        const hasRate = rr && Number.isFinite(rr.gamma);
        if (hasRate) {
          const gyroRateRad = -rr.gamma * (Math.PI / 180);
          this.fusedRoll = wrapPi(this.fusedRoll + gyroRateRad * dtS);
        }

        if (magXY > 2.4) {
          // Signed angle from baseline (baseGx, baseGy) to current (ax, ay)
          const cross = this.baseGx * ay - this.baseGy * ax;
          const dot = this.baseGx * ax + this.baseGy * ay;
          const gravDelta = Math.atan2(cross, dot);
          const gain = hasRate ? 0.14 : 0.28;
          this.fusedRoll = wrapPi(this.fusedRoll + wrapPi(gravDelta - this.fusedRoll) * gain);
        }

        this.gyroActive = true;
        this.gyroOffsetAngle = clamp(this.fusedRoll, -1.35, 1.35) * 1.05 * this.gyroSensitivity;
        this.targetStageAngle = clamp(this.touchSteerOffset + this.gyroOffsetAngle, -1.65, 1.65);
      } catch (err) {}
    }

    _projectRadius(u) {
      const clampedU = Math.max(-0.22, u);
      const rawZ = 1 / (1 + clampedU * 2.8);
      const minZ = 1 / 3.8;
      const norm = (rawZ - minZ) / (1 - minZ);
      return this.ringR * (0.08 + 0.92 * norm);
    }

    _noteSideOnScreen(note) {
      const scrAng = wrapPi(note.angle - this.stageAngle);
      return Math.cos(scrAng) <= 0 ? 0 : 1; // 0 = Left hemisphere, 1 = Right hemisphere
    }

    _findThumbCandidate(sideIdx) {
      const songTime = this.sound.getSongTime();
      const maxSearch = this.goodSec + 0.025;
      let best = null;
      let bestAbs = maxSearch;
      for (const n of this.notes) {
        if (n.judged || n.holding || n.type === 'catch' || n.type === 'rotate') continue;
        const scrAng = wrapPi(n.angle - this.stageAngle);
        const onLeft = Math.cos(scrAng) <= 0.18;
        const onRight = Math.cos(scrAng) >= -0.18;
        if ((sideIdx === 0 && !onLeft) || (sideIdx === 1 && !onRight)) continue;

        const delta = n.time - songTime;
        if (delta < -this.missSec) continue;
        if (delta > maxSearch) break;
        const absD = Math.abs(delta);
        if (absD < bestAbs) {
          bestAbs = absD;
          best = n;
        }
      }
      return best;
    }

    _handleTouchStart(e) {
      e.preventDefault();
      if (!this.running || this.paused || this.finished) return;
      const rect = this.canvas.getBoundingClientRect();
      for (const t of e.changedTouches) {
        const lx = t.clientX - rect.left;
        const ly = t.clientY - rect.top;
        if (lx > this.width - 134 && ly > 44 && ly < 84) {
          this.recalibrateGyro();
          continue;
        }
        const sideIdx = lx < this.width * 0.5 ? 0 : 1;
        this.sideFlash[sideIdx] = 1;
        this.activeSideHold[sideIdx]++;

        const cand = this._findThumbCandidate(sideIdx);
        const st = {
          sideIdx,
          startX: t.clientX,
          startY: t.clientY,
          lastX: t.clientX,
          armedFlick: (cand && cand.type === 'flick') ? cand : null
        };
        this.activeTouches.set(t.identifier, st);

        if (cand && cand.type !== 'flick') {
          this._scoreThumbNote(cand, false);
        }
      }
    }

    _handleTouchMove(e) {
      e.preventDefault();
      if (!this.running || this.paused || this.finished) return;
      for (const t of e.changedTouches) {
        const st = this.activeTouches.get(t.identifier);
        if (!st) continue;
        const dx = t.clientX - st.lastX;
        st.lastX = t.clientX;

        if (Math.abs(t.clientX - st.startX) > 10) {
          this.touchSteerOffset = clamp(
            this.touchSteerOffset + (dx / Math.max(200, this.width * 0.42)) * Math.PI * 1.15,
            -1.45,
            1.45
          );
          this.targetStageAngle = clamp(this.touchSteerOffset + this.gyroOffsetAngle, -1.65, 1.65);
        }

        if (st.armedFlick && !st.armedFlick.judged && Math.hypot(t.clientX - st.startX, t.clientY - st.startY) >= 10) {
          this._scoreThumbNote(st.armedFlick, true);
          st.armedFlick = null;
        }

        if (Math.abs(dx) > 9) {
          this._tryRotateByGesture(dx > 0 ? 1 : -1);
        }
      }
    }

    _handleTouchEnd(e) {
      e.preventDefault();
      for (const t of e.changedTouches) {
        const st = this.activeTouches.get(t.identifier);
        if (st) {
          if (st.armedFlick && !st.armedFlick.judged) {
            this._scoreThumbNote(st.armedFlick, false);
          }
          this.activeSideHold[st.sideIdx] = Math.max(0, this.activeSideHold[st.sideIdx] - 1);
          this.activeTouches.delete(t.identifier);
        }
      }
    }

    _handleMouseDown(e) {
      if (!this.running || this.paused || this.finished) return;
      const rect = this.canvas.getBoundingClientRect();
      const lx = e.clientX - rect.left;
      const ly = e.clientY - rect.top;
      if (lx > this.width - 134 && ly > 44 && ly < 84) {
        this.recalibrateGyro();
        return;
      }
      const sideIdx = lx < this.width * 0.5 ? 0 : 1;
      this._mouseSide = sideIdx;
      this.sideFlash[sideIdx] = 1;
      this.activeSideHold[sideIdx]++;
      const cand = this._findThumbCandidate(sideIdx);
      if (cand) this._scoreThumbNote(cand, cand.type === 'flick');
    }

    _handleMouseUp() {
      if (this._mouseSide !== undefined && this._mouseSide !== null) {
        this.activeSideHold[this._mouseSide] = Math.max(0, this.activeSideHold[this._mouseSide] - 1);
        this._mouseSide = null;
      }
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
      if (e.code === 'KeyF' || e.code === 'KeyD') {
        this.sideFlash[0] = 1;
        this.activeSideHold[0]++;
        const cand = this._findThumbCandidate(0);
        if (cand) this._scoreThumbNote(cand, cand.type === 'flick');
      } else if (e.code === 'KeyJ' || e.code === 'KeyK') {
        this.sideFlash[1] = 1;
        this.activeSideHold[1]++;
        const cand = this._findThumbCandidate(1);
        if (cand) this._scoreThumbNote(cand, cand.type === 'flick');
      }
    }

    _handleKeyUp(e) {
      if (!this.keysDown.has(e.code)) return;
      this.keysDown.delete(e.code);
      if (e.code === 'KeyF' || e.code === 'KeyD') this.activeSideHold[0] = Math.max(0, this.activeSideHold[0] - 1);
      else if (e.code === 'KeyJ' || e.code === 'KeyK') this.activeSideHold[1] = Math.max(0, this.activeSideHold[1] - 1);
    }

    _tryRotateByGesture(dir) {
      const songTime = this.sound.getSongTime();
      for (const n of this.notes) {
        if (n.judged || n.type !== 'rotate') continue;
        if (Math.abs(n.time - songTime) <= this.goodSec && n.dir === dir) {
          n.judged = true;
          n.hit = true;
          this.ringZoomPulse = 0.035;
          this.sound.playSfx('spinTick', 0.92);
          this._registerHit('PERFECT+', 360, this.cx, this.cy - this.ringR * 0.55, '#ffd166', 'ROTATE!', 0);
          return true;
        }
      }
      return false;
    }

    _scoreThumbNote(note, didFlick) {
      const songTime = this.sound.getSongTime();
      const delta = note.time - songTime;
      const absD = Math.abs(delta);
      const timingTag = delta > 0 ? 'EARLY' : 'LATE';
      const scrAng = wrapPi(note.angle - this.stageAngle);
      const hx = this.cx + Math.cos(scrAng) * this.ringR;
      const hy = this.cy + Math.sin(scrAng) * this.ringR;

      if (global.AuraBeatAndroid && typeof global.AuraBeatAndroid.vibrate === 'function') {
        global.AuraBeatAndroid.vibrate(11);
      }

      if (note.type === 'hold') {
        note.holding = true;
        note.hit = true;
        note.releaseGrace = 0;
        this.sound.playSfx('hitPerfect', 0.72);
        if (absD <= this.perfectPlusSec) this._registerHit('PERFECT+', 320, hx, hy, '#ffd166', '', scrAng);
        else if (absD <= this.perfectSec) this._registerHit('PERFECT', 300, hx, hy, '#05d594', '', scrAng);
        else this._registerHit('GOOD', 160, hx, hy, '#38bdf8', timingTag, scrAng);
        return;
      }

      note.judged = true;
      note.hit = true;

      if (note.type === 'flick') {
        this.sound.playSfx('spinTick', 0.88);
        if ((didFlick || Math.abs(this.steerVel) > 1.0) && absD <= this.perfectPlusSec) {
          this._registerHit('PERFECT+', 350, hx, hy, '#ffd166', '', scrAng);
        } else if (didFlick || Math.abs(this.steerVel) > 1.0 || absD <= this.perfectSec) {
          this._registerHit('PERFECT', 320, hx, hy, '#05d594', '', scrAng);
        } else {
          this._registerHit('GOOD', 180, hx, hy, '#38bdf8', timingTag, scrAng);
        }
        return;
      }

      this.sound.playSfx(absD <= this.perfectSec ? 'dashAir' : 'hitGood', 0.8);
      if (absD <= this.perfectPlusSec) this._registerHit('PERFECT+', 320, hx, hy, '#ffd166', '', scrAng);
      else if (absD <= this.perfectSec) this._registerHit('PERFECT', 300, hx, hy, '#05d594', '', scrAng);
      else if (absD <= this.goodSec) this._registerHit('GOOD', 160, hx, hy, '#38bdf8', timingTag, scrAng);
      else this._registerMiss(hx, hy);
    }

    _registerHit(label, basePts, x, y, color, subTag = '', flareAngle = 0) {
      this.combo++;
      if (this.combo > this.maxCombo) this.maxCombo = this.combo;
      if (label === 'PERFECT' || label === 'PERFECT+') this.perfect++;
      else this.good++;

      this.runnerMood = 'happy';
      this.moodTimer = 0.28;

      if (this.ringFlares.length < 12) {
        this.ringFlares.push({ angle: flareAngle, color, alpha: 1 });
      }

      const feverMult = this.feverActive ? 2 : 1;
      const comboMult = 1 + Math.min(0.8, Math.floor(this.combo / 15) * 0.1);
      this.score += Math.round(basePts * comboMult * feverMult);

      if (!this.feverActive) {
        this.fever = Math.min(100, this.fever + (label.startsWith('PERFECT') ? 4.2 : 2.3));
        if (this.fever >= 100) {
          this.feverActive = true;
          this.feverTimeLeft = 7.5;
          this.hp = Math.min(this.maxHp, this.hp + 15);
          this.sound.playSfx('fever');
          this.popups.push({ text: 'STAR WARP x2!', sub: '', color: '#ffd166', x: this.cx, y: this.cy - 24, alpha: 1.3 });
        }
      }

      this._spawnParticles(x, y, color, label.startsWith('PERFECT') ? 10 : 6);
      this.popups.push({ text: label, sub: subTag, color, x, y: y - 24, alpha: 1 });
      if (this.combo > 0 && this.combo !== this.lastMilestone &&
          (this.combo === 25 || this.combo === 50 || this.combo % 50 === 0)) {
        this.lastMilestone = this.combo;
        this.sound.playSfx('spinTick', 0.85);
        this.milestones.push({
          text: `${this.combo} COMBO!`,
          color: this.combo >= 50 ? '#ffd166' : '#05d594',
          y: this.cy - 54,
          alpha: 1.4
        });
      }
      this._emitHud();
    }

    _registerMiss(x, y, label = 'MISS') {
      this.combo = 0;
      this.lastMilestone = 0;
      this.miss++;
      this.hp = Math.max(0, this.hp - 18);
      this.runnerMood = 'miss';
      this.moodTimer = 0.36;
      this.screenShake = 5;
      this.popups.push({ text: label, sub: '', color: '#f43f5e', x, y: y - 22, alpha: 1 });
      this._emitHud();

      if (this.hp <= 0 && !this.noFail && !this.finished) {
        this.finished = true;
        this.running = false;
        this.sound.stopSong();
        this.onFinish({
          mode: 'rotaeno',
          score: this.score,
          maxCombo: this.maxCombo,
          accuracy: this._getAccuracy(),
          perfect: this.perfect,
          good: this.good,
          miss: this.miss,
          hp: 0,
          cleared: false,
          failed: true
        });
      }
    }

    _spawnParticles(x, y, color, count) {
      if (this.particles.length >= 80) return;
      const allowance = Math.min(count, 80 - this.particles.length);
      for (let i = 0; i < allowance; i++) {
        const ang = (Math.PI * 2 * i) / allowance + (Math.random() - 0.5) * 0.5;
        const spd = 120 + Math.random() * 220;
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
        hp: Math.round(this.hp),
        maxHp: this.maxHp,
        fever: Math.round(this.fever),
        feverActive: this.feverActive,
        perfect: this.perfect,
        good: this.good,
        miss: this.miss
      });
    }

    _tick(nowMs) {
      if (!this.running || this.paused) return;

      const dt = this._lastFrameMs ? Math.min(0.05, Math.max(0.001, (nowMs - this._lastFrameMs) / 1000)) : (1 / 60);
      this._lastFrameMs = nowMs;

      const songTime = this.sound.getSongTime();

      if (this.keysDown.has('ArrowLeft') || this.keysDown.has('KeyA')) {
        this.touchSteerOffset = clamp(this.touchSteerOffset - dt * 2.6, -1.45, 1.45);
        this.targetStageAngle = clamp(this.touchSteerOffset + this.gyroOffsetAngle, -1.65, 1.65);
      }
      if (this.keysDown.has('ArrowRight') || this.keysDown.has('KeyD')) {
        this.touchSteerOffset = clamp(this.touchSteerOffset + dt * 2.6, -1.45, 1.45);
        this.targetStageAngle = clamp(this.touchSteerOffset + this.gyroOffsetAngle, -1.65, 1.65);
      }

      const prevStage = this.stageAngle;
      const damp = 1 - Math.exp(-24 * dt);
      this.stageAngle += (this.targetStageAngle - this.stageAngle) * damp;
      this.steerVel = (this.stageAngle - prevStage) / dt;

      if (this.moodTimer > 0) {
        this.moodTimer -= dt;
        if (this.moodTimer <= 0) this.runnerMood = 'idle';
      }

      if (this.feverActive) {
        this.feverTimeLeft -= dt;
        this.fever = Math.max(0, (this.feverTimeLeft / 7.5) * 100);
        if (this.feverTimeLeft <= 0) {
          this.feverActive = false;
          this.fever = 0;
        }
        if (nowMs - this._lastHudEmitMs > 120) this._emitHud();
      }

      for (const n of this.notes) {
        if (n.judged) continue;

        if (n.type === 'catch') {
          const scrAng = wrapPi(n.angle - this.stageAngle);
          const inLeftZone = angleDiff(scrAng, Math.PI) <= this.catchHalfArc;
          const inRightZone = angleDiff(scrAng, 0) <= this.catchHalfArc;
          if (songTime >= n.time - 0.004 && songTime <= n.time + this.goodSec && (inLeftZone || inRightZone)) {
            n.judged = true;
            n.hit = true;
            const zoneAng = inLeftZone ? Math.PI : 0;
            const cxPos = this.cx + Math.cos(zoneAng) * this.ringR;
            const cyPos = this.cy + Math.sin(zoneAng) * this.ringR;
            this.sideFlash[inLeftZone ? 0 : 1] = 1;
            this.sound.playSfx('sliderTick', 0.8);
            this._registerHit('PERFECT+', 300, cxPos, cyPos, '#ff4757', 'CATCH', zoneAng);
            continue;
          }
          if (songTime > n.time + this.goodSec) {
            n.judged = true;
            const mx = this.cx + Math.cos(scrAng) * this.ringR;
            const my = this.cy + Math.sin(scrAng) * this.ringR;
            this._registerMiss(mx, my);
          }
          continue;
        }

        if (n.type === 'rotate') {
          if (songTime >= n.time - 0.05 && songTime <= n.time + this.goodSec) {
            if (this.steerVel * n.dir > 0.95) {
              n.judged = true;
              n.hit = true;
              this.ringZoomPulse = 0.035;
              this.sound.playSfx('spinTick', 0.92);
              this._registerHit('PERFECT+', 360, this.cx, this.cy - this.ringR * 0.55, '#ffd166', 'ROTATE!', 0);
              continue;
            }
          }
          if (songTime > n.time + this.missSec) {
            n.judged = true;
            this._registerMiss(this.cx, this.cy - this.ringR * 0.55);
          }
          continue;
        }

        if (n.type === 'hold') {
          if (songTime >= n.time && songTime <= n.endTime) {
            if (n.holding) {
              const prog = Math.max(0, Math.min(1, (songTime - n.time) / Math.max(0.05, n.endTime - n.time)));
              const curAng = wrapPi(lerpAngle(n.angle, n.endAngle, prog) - this.stageAngle);
              const sideIdx = Math.cos(curAng) <= 0 ? 0 : 1;
              const hx = this.cx + Math.cos(curAng) * this.ringR;
              const hy = this.cy + Math.sin(curAng) * this.ringR;

              if (this.activeSideHold[0] <= 0 && this.activeSideHold[1] <= 0) {
                n.releaseGrace += dt;
                if (n.releaseGrace > 0.12) {
                  n.holding = false;
                  n.judged = true;
                  this._registerMiss(hx, hy, 'LEPAS');
                }
              } else {
                n.releaseGrace = 0;
                this.sideFlash[sideIdx] = Math.max(this.sideFlash[sideIdx], 0.55);
                if (songTime - n.lastTickTime >= 0.12) {
                  n.lastTickTime = songTime;
                  this.combo++;
                  if (this.combo > this.maxCombo) this.maxCombo = this.combo;
                  this.score += this.feverActive ? 170 : 85;
                  this.sound.playSfx('sliderTick', 0.65);
                  this._spawnParticles(hx, hy, '#38bdf8', 3);
                  this._emitHud();
                }
              }
            } else if (songTime - n.time > this.missSec) {
              n.judged = true;
              const scrAng = wrapPi(n.angle - this.stageAngle);
              this._registerMiss(this.cx + Math.cos(scrAng) * this.ringR, this.cy + Math.sin(scrAng) * this.ringR);
            }
          } else if (songTime > n.endTime) {
            n.judged = true;
            const scrEnd = wrapPi(n.endAngle - this.stageAngle);
            const ex = this.cx + Math.cos(scrEnd) * this.ringR;
            const ey = this.cy + Math.sin(scrEnd) * this.ringR;
            if (n.holding || n.hit) {
              n.holding = false;
              this.sound.playSfx('hitPerfect', 0.75);
              this._registerHit('PERFECT+', 240, ex, ey, '#ffd166', '', scrEnd);
            } else {
              this._registerMiss(ex, ey);
            }
          }
          continue;
        }

        if (songTime > n.time + this.missSec) {
          n.judged = true;
          const scrAng = wrapPi(n.angle - this.stageAngle);
          this._registerMiss(this.cx + Math.cos(scrAng) * this.ringR, this.cy + Math.sin(scrAng) * this.ringR);
        }
      }

      if (!this.finished && songTime > this.duration + 1.0) {
        this.finished = true;
        this.running = false;
        this.sound.stopSong();
        this.onFinish({
          mode: 'rotaeno',
          score: this.score,
          maxCombo: this.maxCombo,
          accuracy: this._getAccuracy(),
          perfect: this.perfect,
          good: this.good,
          miss: this.miss,
          hp: Math.round(this.hp),
          cleared: true,
          failed: false
        });
        return;
      }

      this.sideFlash[0] = Math.max(0, this.sideFlash[0] - dt * 5.2);
      this.sideFlash[1] = Math.max(0, this.sideFlash[1] - dt * 5.2);
      this.ringZoomPulse *= Math.exp(-12 * dt);
      this.screenShake = Math.max(0, this.screenShake - dt * 26);

      const ctx = this.ctx;
      const spec = this.sound.getEnergySpectrum();
      ctx.save();
      ctx.scale(this.dpr, this.dpr);
      if (this.screenShake > 0.2) {
        ctx.translate((Math.random() - 0.5) * this.screenShake, (Math.random() - 0.5) * this.screenShake);
      }
      if (this.ringZoomPulse > 0.001) {
        ctx.translate(this.cx, this.cy);
        ctx.scale(1 + this.ringZoomPulse, 1 + this.ringZoomPulse);
        ctx.translate(-this.cx, -this.cy);
      }

      this._renderBackdrop(ctx, this.width, this.height, songTime, dt, spec);
      this._renderStarRing(ctx, songTime, spec);
      this._renderNotes(ctx, songTime);
      this._renderCenterMascot(ctx, songTime, spec);
      this._renderEffects(ctx, dt);
      this._renderHudHints(ctx, this.width, this.height, songTime);

      ctx.restore();
      this.rafId = requestAnimationFrame(this._loop);
    }

    _renderBackdrop(ctx, w, h, songTime, dt, spec) {
      ctx.fillStyle = '#06090e';
      ctx.fillRect(0, 0, w, h);

      if (this.coverImg) {
        ctx.save();
        ctx.globalAlpha = 0.14;
        const scale = Math.max(w / this.coverImg.width, h / this.coverImg.height);
        const dw = this.coverImg.width * scale;
        const dh = this.coverImg.height * scale;
        ctx.drawImage(this.coverImg, (w - dw) * 0.5, (h - dh) * 0.5, dw, dh);
        ctx.restore();
      }

      ctx.fillStyle = this.feverActive ? this._bgFeverGrad : this._bgGrad;
      ctx.fillRect(0, 0, w, h);

      // 3D Starfield rotates directly with single unified world stageAngle
      const maxDist = Math.max(w, h) * 0.65;
      const warpMult = (this.feverActive ? 2.4 : 1.0) + spec.bass * 0.9;
      for (const s of this.stars) {
        s.dist += s.spd * dt * warpMult;
        if (s.dist > 1) s.dist = 0.06;
        const ang = s.angle - this.stageAngle;
        const r = Math.pow(s.dist, 1.7) * maxDist;
        const sx = this.cx + Math.cos(ang) * r;
        const sy = this.cy + Math.sin(ang) * r;
        ctx.fillStyle = `rgba(224, 242, 254, ${Math.min(0.85, s.dist * 0.75)})`;
        ctx.beginPath();
        ctx.arc(sx, sy, s.size * (0.5 + s.dist), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    _drawCatchArrows(ctx, outerR, centerAng, pointInwardDir) {
      const rTip = outerR + 10;
      const rBase = outerR + 22;
      const perp = centerAng + Math.PI * 0.5;
      for (const sideOff of [-0.09, 0.09]) {
        const a = centerAng + sideOff;
        const tx = this.cx + Math.cos(a) * rTip;
        const ty = this.cy + Math.sin(a) * rTip;
        const bx = this.cx + Math.cos(a) * rBase;
        const by = this.cy + Math.sin(a) * rBase;
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.lineTo(bx + Math.cos(perp) * 6 * pointInwardDir, by + Math.sin(perp) * 6 * pointInwardDir);
        ctx.lineTo(bx - Math.cos(perp) * 6 * pointInwardDir, by - Math.sin(perp) * 6 * pointInwardDir);
        ctx.closePath();
        ctx.fill();
      }
    }

    _renderStarRing(ctx, songTime, spec) {
      const beatFrac = Math.max(0, ((songTime * this.bpm) / 60) % 1);
      const beatPulse = Math.pow(1 - beatFrac, 2.5);
      const outerR = this.ringR + beatPulse * 3.5;

      // Concentric beat-synced 3D depth rings
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.08)';
      ctx.lineWidth = 1.2;
      for (let i = 0; i < 4; i++) {
        const uRing = (i * 0.25 + (1 - beatFrac) * 0.25) % 1;
        const rRing = this._projectRadius(uRing);
        ctx.beginPath();
        ctx.arc(this.cx, this.cy, rRing, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Rotating horizon spokes (rotated with world)
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.11)';
      ctx.lineWidth = 1.2;
      for (let i = 0; i < 12; i++) {
        const a = (i * Math.PI) / 6 - this.stageAngle;
        ctx.beginPath();
        ctx.moveTo(this.cx + Math.cos(a) * (outerR * 0.09), this.cy + Math.sin(a) * (outerR * 0.09));
        ctx.lineTo(this.cx + Math.cos(a) * outerR, this.cy + Math.sin(a) * outerR);
        ctx.stroke();
      }

      // Stationary Left (PI) & Right (0) Active Thumb Fan Sectors
      const activeSectorSpan = 0.72; // +/-41 deg fan around 9 o'clock & 3 o'clock
      const sectors = [
        { center: Math.PI, flash: this.sideFlash[0] },
        { center: 0, flash: this.sideFlash[1] }
      ];
      for (const sec of sectors) {
        const sA = sec.center - activeSectorSpan;
        const eA = sec.center + activeSectorSpan;
        ctx.fillStyle = sec.flash > 0 ? 'rgba(56, 189, 248, 0.14)' : 'rgba(56, 189, 248, 0.06)';
        ctx.beginPath();
        ctx.moveTo(this.cx, this.cy);
        ctx.arc(this.cx, this.cy, outerR, sA, eA);
        ctx.closePath();
        ctx.fill();

        // Active sector highlight along outer Judgment Ring
        ctx.strokeStyle = sec.flash > 0 ? '#38bdf8' : 'rgba(56, 189, 248, 0.55)';
        ctx.lineWidth = 6 + sec.flash * 4;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(this.cx, this.cy, outerR, sA, eA);
        ctx.stroke();

        // Twin White Catch Lane radial lines framing the Catch Zone
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.42)';
        ctx.lineWidth = 2;
        for (const bound of [-this.catchHalfArc, this.catchHalfArc]) {
          const a = sec.center + bound;
          ctx.beginPath();
          ctx.moveTo(this.cx + Math.cos(a) * (outerR * 0.14), this.cy + Math.sin(a) * (outerR * 0.14));
          ctx.lineTo(this.cx + Math.cos(a) * outerR, this.cy + Math.sin(a) * outerR);
          ctx.stroke();
        }
      }

      // Outer 360 Judgment Ring
      ctx.strokeStyle = this.feverActive ? 'rgba(255, 209, 102, 0.55)' : 'rgba(255, 255, 255, 0.25)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, outerR, 0, Math.PI * 2);
      ctx.stroke();

      // White inward Catch alignment arrows outside Left (▶) and Right (◀) rim
      this._drawCatchArrows(ctx, outerR, Math.PI, 1);
      this._drawCatchArrows(ctx, outerR, 0, 1);

      // Center Horizon Portal core
      ctx.fillStyle = this.feverActive ? 'rgba(255, 209, 102, 0.22)' : 'rgba(13, 24, 42, 0.80)';
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, 28 + spec.bass * 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = this.feverActive ? '#ffd166' : 'rgba(56, 189, 248, 0.55)';
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    _renderNotes(ctx, songTime) {
      // 1. Connected white Catch Rail spline per catchChainId
      let prevCatch = null;
      for (const n of this.notes) {
        if (n.judged || n.type !== 'catch') {
          if (n.type !== 'catch') prevCatch = null;
          continue;
        }
        const u = (n.time - songTime) / this.approachSec;
        if (u <= 1.0 && u >= -0.20) {
          const r = this._projectRadius(u);
          const scrA = n.angle - this.stageAngle;
          if (prevCatch && prevCatch.catchChainId && prevCatch.catchChainId === n.catchChainId) {
            const uPrev = (prevCatch.time - songTime) / this.approachSec;
            if (uPrev <= 1.0 && uPrev >= -0.20) {
              const rPrev = this._projectRadius(uPrev);
              const scrPrev = prevCatch.angle - this.stageAngle;
              ctx.strokeStyle = 'rgba(255, 255, 255, 0.52)';
              ctx.lineWidth = 3;
              ctx.beginPath();
              ctx.moveTo(this.cx + Math.cos(scrPrev) * rPrev, this.cy + Math.sin(scrPrev) * rPrev);
              ctx.lineTo(this.cx + Math.cos(scrA) * r, this.cy + Math.sin(scrA) * r);
              ctx.stroke();
            }
          }
          prevCatch = n;
        }
      }

      // 2. Dual-Thumb Chord golden connecting line
      for (let i = 0; i < this.notes.length - 1; i++) {
        const a = this.notes[i];
        const b = this.notes[i + 1];
        if (!a.judged && !b.judged && a.chordGroup && b.chordGroup && a.chordGroup === b.chordGroup) {
          const u = (a.time - songTime) / this.approachSec;
          if (u <= 1.0 && u >= -0.12) {
            const r = this._projectRadius(u);
            const sA = a.angle - this.stageAngle;
            const sB = b.angle - this.stageAngle;
            ctx.strokeStyle = 'rgba(255, 209, 102, 0.65)';
            ctx.lineWidth = 2.4;
            ctx.beginPath();
            ctx.moveTo(this.cx + Math.cos(sA) * r, this.cy + Math.sin(sA) * r);
            ctx.lineTo(this.cx + Math.cos(sB) * r, this.cy + Math.sin(sB) * r);
            ctx.stroke();
          }
        }
      }

      // 3. Active Notes in unified rotating coordinates
      for (const n of this.notes) {
        if (n.judged) continue;

        if (n.type === 'hold') {
          const uHead = n.holding ? 0 : (n.time - songTime) / this.approachSec;
          const uTail = (n.endTime - songTime) / this.approachSec;
          if (uTail > 1.0 || uHead < -0.20) continue;

          const startT = Math.max(n.holding ? songTime : n.time, songTime + this.approachSec * -0.15);
          const clampEndT = Math.min(n.endTime, songTime + this.approachSec);
          if (clampEndT <= startT) continue;

          const steps = 16;
          const dur = Math.max(0.05, n.endTime - n.time);
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.78)';
          ctx.lineWidth = 11;
          ctx.lineCap = 'round';
          ctx.beginPath();
          for (let s = 0; s <= steps; s++) {
            const tS = startT + ((clampEndT - startT) * s) / steps;
            const uS = (tS - songTime) / this.approachSec;
            const rS = this._projectRadius(uS);
            const aS = lerpAngle(n.angle, n.endAngle, Math.max(0, Math.min(1, (tS - n.time) / dur))) - this.stageAngle;
            const px = this.cx + Math.cos(aS) * rS;
            const py = this.cy + Math.sin(aS) * rS;
            if (s === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.stroke();

          ctx.strokeStyle = '#e0f2fe';
          ctx.lineWidth = 3;
          ctx.stroke();

          const hAng = lerpAngle(n.angle, n.endAngle, n.holding ? Math.max(0, Math.min(1, (songTime - n.time) / dur)) : 0) - this.stageAngle;
          const hR = this._projectRadius(Math.max(0, uHead));
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(this.cx + Math.cos(hAng) * hR, this.cy + Math.sin(hAng) * hR, 10, 0, Math.PI * 2);
          ctx.fill();
          continue;
        }

        const u = (n.time - songTime) / this.approachSec;
        if (u > 1.0 || u < -0.22) continue;

        const fadeAlpha = u > 0.85 ? Math.max(0, (1.0 - u) / 0.15) : 1;

        if (n.type === 'rotate') {
          const arrowCol = n.dir > 0 ? '#ff4757' : '#38bdf8';
          const arcR = this.ringR + 24 + Math.max(0, u) * 30;
          const baseAng = n.dir > 0 ? -Math.PI * 0.28 : -Math.PI * 0.72;
          const sweep = n.dir * 0.85;
          const endA = baseAng + sweep;

          ctx.save();
          ctx.globalAlpha = fadeAlpha;
          ctx.strokeStyle = arrowCol;
          ctx.lineWidth = 9;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.arc(this.cx, this.cy, arcR, Math.min(baseAng, endA), Math.max(baseAng, endA));
          ctx.stroke();

          const tipX = this.cx + Math.cos(endA) * arcR;
          const tipY = this.cy + Math.sin(endA) * arcR;
          ctx.translate(tipX, tipY);
          ctx.rotate(endA + (n.dir > 0 ? Math.PI * 0.5 : -Math.PI * 0.5));
          ctx.fillStyle = '#ffd166';
          ctx.beginPath();
          ctx.moveTo(10, 0);
          ctx.lineTo(-8, -9);
          ctx.lineTo(-4, 0);
          ctx.lineTo(-8, 9);
          ctx.closePath();
          ctx.fill();
          ctx.restore();

          ctx.save();
          ctx.globalAlpha = fadeAlpha;
          ctx.font = '800 12px "Plus Jakarta Sans", sans-serif';
          ctx.textAlign = 'center';
          ctx.fillStyle = arrowCol;
          ctx.fillText(n.dir > 0 ? 'PUTAR KANAN >>' : '<< PUTAR KIRI', this.cx, this.cy - this.ringR + 22);
          ctx.restore();
          continue;
        }

        const r = this._projectRadius(u);
        const scrAng = n.angle - this.stageAngle;
        const depthScale = Math.max(0.25, r / this.ringR);

        if (n.type === 'catch') {
          const px = this.cx + Math.cos(scrAng) * r;
          const py = this.cy + Math.sin(scrAng) * r;
          ctx.save();
          ctx.globalAlpha = fadeAlpha;
          ctx.fillStyle = '#ff4757';
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 2.4 * depthScale;
          ctx.beginPath();
          ctx.arc(px, py, 13 * depthScale, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.restore();
          continue;
        }

        // Curved Arc Tap / Flick note rotated cleanly with unified world
        const arcHalfSpan = 0.095;
        const arcThick = Math.max(5, 13 * depthScale);
        ctx.save();
        ctx.globalAlpha = fadeAlpha;

        if (n.type === 'flick') {
          ctx.strokeStyle = '#ff3b7f';
          ctx.lineWidth = arcThick + 3;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.arc(this.cx, this.cy, r, scrAng - arcHalfSpan, scrAng + arcHalfSpan);
          ctx.stroke();

          ctx.strokeStyle = '#ffd166';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(this.cx, this.cy, r, scrAng - arcHalfSpan * 0.72, scrAng + arcHalfSpan * 0.72);
          ctx.stroke();
        } else {
          ctx.strokeStyle = n.chordGroup ? '#ffd166' : '#38bdf8';
          ctx.lineWidth = n.chordGroup ? arcThick + 2.5 : arcThick;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.arc(this.cx, this.cy, r, scrAng - arcHalfSpan, scrAng + arcHalfSpan);
          ctx.stroke();

          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = Math.max(2, arcThick * 0.36);
          ctx.beginPath();
          ctx.arc(this.cx, this.cy, r, scrAng - arcHalfSpan * 0.85, scrAng + arcHalfSpan * 0.85);
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    _renderCenterMascot(ctx, songTime, spec) {
      if (!global.AuraMascot) return;
      const clampedTilt = Math.max(-0.45, Math.min(0.45, this.steerVel * 0.10));
      global.AuraMascot.draw(ctx, {
        x: this.cx,
        y: this.cy,
        scale: 0.70,
        songTime,
        variant: 'rotaeno',
        mood: this.runnerMood,
        tilt: clampedTilt,
        feverActive: this.feverActive,
        bassEnergy: spec.bass,
        bpm: this.bpm
      });
    }

    _renderEffects(ctx, dt) {
      for (let i = this.ringFlares.length - 1; i >= 0; i--) {
        const fl = this.ringFlares[i];
        fl.alpha -= dt * 3.8;
        if (fl.alpha <= 0) {
          this.ringFlares.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.globalAlpha = fl.alpha * 0.85;
        ctx.strokeStyle = fl.color;
        ctx.lineWidth = 14 * fl.alpha;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(this.cx, this.cy, this.ringR, fl.angle - 0.16, fl.angle + 0.16);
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
      }
      ctx.globalAlpha = 1;

      for (let i = this.popups.length - 1; i >= 0; i--) {
        const pop = this.popups[i];
        pop.y -= 34 * dt;
        pop.alpha -= dt * 2.2;
        if (pop.alpha <= 0) {
          this.popups.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.globalAlpha = Math.min(1, pop.alpha);
        ctx.font = '800 17px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = pop.color;
        ctx.fillText(pop.text, pop.x, pop.y);
        if (pop.sub) {
          ctx.font = '800 10.5px "Plus Jakarta Sans", sans-serif';
          ctx.fillStyle = '#e2e8f0';
          ctx.fillText(pop.sub, pop.x, pop.y + 13);
        }
        ctx.restore();
      }

      for (let i = this.milestones.length - 1; i >= 0; i--) {
        const m = this.milestones[i];
        m.y -= 18 * dt;
        m.alpha -= dt * 1.1;
        if (m.alpha <= 0) {
          this.milestones.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.globalAlpha = Math.min(1, m.alpha);
        ctx.font = '800 24px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = m.color;
        ctx.fillText(m.text, this.cx, m.y);
        ctx.restore();
      }
    }

    _renderHudHints(ctx, w, h, songTime) {
      const pct = Math.max(0, Math.min(1, songTime / Math.max(1, this.duration)));
      ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
      ctx.fillRect(0, h - 4, w, 4);
      ctx.fillStyle = this.feverActive ? '#ffd166' : '#05d594';
      ctx.fillRect(0, h - 4, w * pct, 4);

      ctx.fillStyle = 'rgba(13, 19, 31, 0.80)';
      ctx.strokeStyle = this.gyroActive ? '#05d594' : 'rgba(255,255,255,0.22)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.roundRect(w - 130, 48, 114, 28, 14);
      ctx.fill();
      ctx.stroke();

      ctx.font = '700 10.5px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = this.gyroActive ? '#05d594' : '#cbd5e1';
      ctx.fillText(this.gyroActive ? 'GYRO ON • RESET' : 'TOUCH / GYRO', w - 73, 66);

      ctx.font = '700 10.5px "Plus Jakarta Sans", sans-serif';
      ctx.fillStyle = 'rgba(255, 255, 255, 0.36)';
      ctx.textAlign = 'center';
      ctx.fillText('TAP KIRI/KANAN • MIRINGKAN HP AGAR NOT MERAH MASUK PANAH ◀ ▶', w * 0.5, h - 14);

      if (songTime < 0) {
        ctx.font = '800 22px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#05d594';
        ctx.fillText(`MULAI DALAM ${Math.ceil(-songTime)}...`, this.cx, this.cy - 68);
      }
      ctx.textAlign = 'left';
    }
  }

  global.RotaenoEngine = RotaenoEngine;
})(window);
