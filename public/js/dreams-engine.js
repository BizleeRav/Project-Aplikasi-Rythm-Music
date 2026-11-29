/**
 * AuraBeat Hololive Dreams Engine v2 (True 3D Pinhole Perspective 6-Lane Idol Stage)
 * - True 1 / (1 + z) pinhole perspective depth with smooth horizon fade-in & past-judgment continuation
 * - Glossy 3D beveled perspective notes, full-width golden Chord Sync bars, floating Flick prisms, 16-segment curved Slides
 * - Aura-Chan Holographic Idol Side-Stage Platform on left wing (100% clear of HUD & highway!)
 * - Exact visual hitbox + Adjacent-lane thumb assist + No early-tap note eating + Omnidirectional Flick + 110ms Slide grace
 */
(function (global) {
  'use strict';

  const LANE_COLORS = ['#38bdf8', '#ff4d94', '#05d594', '#ffd166', '#a855f7', '#22d3ee'];
  const KEY_TO_LANE = { KeyS: 0, KeyD: 1, KeyF: 2, KeyJ: 3, KeyK: 4, KeyL: 5 };

  class DreamsEngine {
    constructor(opts) {
      this.canvas = opts.canvas;
      this.ctx = this.canvas.getContext('2d', { alpha: false, desynchronized: true }) || this.canvas.getContext('2d');
      this.sound = opts.soundEngine;
      this.chart = opts.chart;
      this.noteSpeed = opts.noteSpeed || 1.0;
      this.noFail = Boolean(opts.noFail);
      this.onHudUpdate = opts.onHudUpdate || (() => {});
      this.onFinish = opts.onFinish || (() => {});
      this.onPause = opts.onPause || (() => {});

      this.laneCount = this.chart.laneCount || 6;
      this.notes = (this.chart.notes || []).map(n => ({
        ...n,
        endLane: n.endLane !== undefined ? n.endLane : n.lane,
        hit: false,
        judged: false,
        holding: false,
        releaseGrace: 0
      }));

      this.bpm = this.chart.bpm || 120;
      this.duration = this.chart.duration || 120;
      this.approachSec = (this.chart.approachSec || 1.05) / Math.max(0.75, Math.min(1.5, this.noteSpeed));
      this.perfectPlusSec = (this.chart.perfectPlusMs || 40) / 1000;
      this.perfectSec = (this.chart.perfectMs || 75) / 1000;
      this.goodSec = (this.chart.goodMs || 115) / 1000;
      this.missSec = Math.max(0.155, this.goodSec + 0.04);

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

      this.laneFlash = new Array(this.laneCount).fill(0);
      this.laneDown = new Array(this.laneCount).fill(0);
      this.activeTouches = new Map();
      this.keysDown = new Set();

      this.runnerMood = 'idle';
      this.moodTimer = 0;
      this.screenShake = 0;
      this.particles = [];
      this.receptorBursts = [];
      this.popups = [];
      this.milestones = [];

      this._stageGrad = null;
      this._feverGrad = null;
      this._lastFrameMs = 0;
      this._lastHudEmitMs = 0;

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
      this._onTouchStart = this._handleTouchStart.bind(this);
      this._onTouchMove = this._handleTouchMove.bind(this);
      this._onTouchEnd = this._handleTouchEnd.bind(this);
      this._onMouseDown = this._handleMouseDown.bind(this);
      this._onMouseUp = this._handleMouseUp.bind(this);
      this._onKeyDown = this._handleKeyDown.bind(this);
      this._onKeyUp = this._handleKeyUp.bind(this);
      this._loop = this._tick.bind(this);
    }

    start() {
      this._resize();
      this._lastFrameMs = 0;

      window.addEventListener('resize', this._onResize);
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
      this.activeTouches.clear();
      this.laneDown.fill(0);
      this.sound.pauseSong();
    }

    resume() {
      if (!this.running || !this.paused) return;
      this.paused = false;
      this._lastFrameMs = 0;
      this.sound.resumeSong();
      this.rafId = requestAnimationFrame(this._loop);
    }

    destroy() {
      this.running = false;
      if (this.rafId) cancelAnimationFrame(this.rafId);
      window.removeEventListener('resize', this._onResize);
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

      const gStage = this.ctx.createLinearGradient(0, 0, 0, this.height);
      gStage.addColorStop(0, '#0b1224');
      gStage.addColorStop(0.32, '#10192f');
      gStage.addColorStop(1, '#05080f');
      this._stageGrad = gStage;

      const gFev = this.ctx.createLinearGradient(0, 0, 0, this.height);
      gFev.addColorStop(0, '#221438');
      gFev.addColorStop(0.32, '#132a2c');
      gFev.addColorStop(1, '#05080f');
      this._feverGrad = gFev;
    }

    _getHighwayBounds() {
      const topY = this.height * 0.22;
      const hitY = this.height * 0.85;
      const topW = Math.min(this.width * 0.26, 260);
      const botW = Math.min(this.width * 0.74, this.height * 1.56);
      const cx = this.width * 0.5;
      return { topY, hitY, topW, botW, cx };
    }

    /**
     * True pinhole perspective depth projection:
     * u = (noteTime - songTime) / approachSec
     * u = 1 -> p = 0 (horizon topY), u = 0 -> p = 1 (judgment hitY), u < 0 -> p > 1 (glides past judgment bar)
     */
    _project(u) {
      const clampedU = Math.max(-0.24, u);
      const zVal = 1 / (1 + clampedU * 3.1);
      const minZ = 1 / 4.1; // value at u = 1
      return (zVal - minZ) / (1 - minZ);
    }

    _laneCoords(lane, p) {
      const { topY, hitY, topW, botW, cx } = this._getHighwayBounds();
      const totalW = topW + (botW - topW) * p;
      const y = topY + (hitY - topY) * p;
      const laneW = totalW / this.laneCount;
      const x = cx - totalW * 0.5 + (lane + 0.5) * laneW;
      return { x, y, laneW };
    }

    _laneAtX(clientX) {
      const rect = this.canvas.getBoundingClientRect();
      const lx = clientX - rect.left;
      const { botW, cx } = this._getHighwayBounds();
      const hwLeft = cx - botW * 0.5;
      const exactLane = ((lx - hwLeft) / botW) * this.laneCount;
      const clamped = Math.max(0, Math.min(this.laneCount - 0.0001, exactLane));
      const lane = Math.floor(clamped);
      const frac = clamped - lane;
      return { lane, frac };
    }

    _findLaneCandidate(lane, frac) {
      const songTime = this.sound.getSongTime();
      const maxSearchWindow = this.goodSec + 0.025;

      const scanLane = (targetLane) => {
        if (targetLane < 0 || targetLane >= this.laneCount) return null;
        let best = null;
        let bestAbs = maxSearchWindow;
        for (const n of this.notes) {
          if (n.judged || n.holding) continue;
          if (n.lane !== targetLane) continue;
          const delta = n.time - songTime;
          if (delta < -this.missSec) continue;
          if (delta > maxSearchWindow) break;
          const absD = Math.abs(delta);
          if (absD < bestAbs) {
            bestAbs = absD;
            best = n;
          }
        }
        return best;
      };

      let match = scanLane(lane);
      if (match) return match;

      // Pro thumb adjacent-lane assist (+/-0.35 border tolerance)
      if (frac < 0.35) match = scanLane(lane - 1);
      else if (frac > 0.65) match = scanLane(lane + 1);
      return match;
    }

    _handleTouchStart(e) {
      e.preventDefault();
      if (!this.running || this.paused || this.finished) return;
      for (const t of e.changedTouches) {
        const { lane, frac } = this._laneAtX(t.clientX);
        this.laneDown[lane]++;
        this.laneFlash[lane] = 1;

        const best = this._findLaneCandidate(lane, frac);
        const st = {
          lane,
          startX: t.clientX,
          startY: t.clientY,
          armedFlick: (best && best.type === 'flick') ? best : null
        };
        this.activeTouches.set(t.identifier, st);

        if (best && best.type !== 'flick') {
          this._scoreNote(best, false);
        } else if (!best) {
          this.sound.playSfx('tick', 0.32);
        }
      }
    }

    _handleTouchMove(e) {
      e.preventDefault();
      if (!this.running || this.paused || this.finished) return;
      for (const t of e.changedTouches) {
        const st = this.activeTouches.get(t.identifier);
        if (!st) continue;

        const { lane: newLane } = this._laneAtX(t.clientX);
        if (newLane !== st.lane) {
          this.laneDown[st.lane] = Math.max(0, this.laneDown[st.lane] - 1);
          st.lane = newLane;
          this.laneDown[st.lane]++;
        }

        if (st.armedFlick && !st.armedFlick.judged) {
          const dist = Math.hypot(t.clientX - st.startX, t.clientY - st.startY);
          if (dist >= 10) {
            this._scoreNote(st.armedFlick, true);
            st.armedFlick = null;
          }
        }
      }
    }

    _handleTouchEnd(e) {
      e.preventDefault();
      for (const t of e.changedTouches) {
        const st = this.activeTouches.get(t.identifier);
        if (st) {
          if (st.armedFlick && !st.armedFlick.judged) {
            this._scoreNote(st.armedFlick, false);
          }
          this.activeTouches.delete(t.identifier);
          this.laneDown[st.lane] = Math.max(0, this.laneDown[st.lane] - 1);
        }
      }
    }

    _handleMouseDown(e) {
      if (!this.running || this.paused || this.finished) return;
      const { lane, frac } = this._laneAtX(e.clientX);
      this._mouseLane = lane;
      this.laneDown[lane]++;
      this.laneFlash[lane] = 1;
      const best = this._findLaneCandidate(lane, frac);
      if (best) this._scoreNote(best, best.type === 'flick');
      else this.sound.playSfx('tick', 0.32);
    }

    _handleMouseUp() {
      if (this._mouseLane !== undefined && this._mouseLane !== null) {
        this.laneDown[this._mouseLane] = Math.max(0, this.laneDown[this._mouseLane] - 1);
        this._mouseLane = null;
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
      const lane = KEY_TO_LANE[e.code];
      if (lane !== undefined && lane < this.laneCount) {
        this.keysDown.add(e.code);
        this.laneDown[lane]++;
        this.laneFlash[lane] = 1;
        const best = this._findLaneCandidate(lane, 0.5);
        if (best) this._scoreNote(best, best.type === 'flick');
        else this.sound.playSfx('tick', 0.32);
      }
    }

    _handleKeyUp(e) {
      const lane = KEY_TO_LANE[e.code];
      if (lane !== undefined && this.keysDown.has(e.code)) {
        this.keysDown.delete(e.code);
        this.laneDown[lane] = Math.max(0, this.laneDown[lane] - 1);
      }
    }

    _scoreNote(best, didFlick) {
      const songTime = this.sound.getSongTime();
      const delta = best.time - songTime;
      const absD = Math.abs(delta);
      const timingTag = delta > 0 ? 'EARLY' : 'LATE';
      const pt = this._laneCoords(best.lane, 1);

      if (global.AuraBeatAndroid && typeof global.AuraBeatAndroid.vibrate === 'function') {
        global.AuraBeatAndroid.vibrate(11);
      }

      if (best.type === 'hold') {
        best.holding = true;
        best.hit = true;
        best.releaseGrace = 0;
        this.sound.playSfx('hitPerfect', 0.72);
        if (absD <= this.perfectPlusSec) this._registerHit('PERFECT+', 320, pt.x, pt.y, '', best.lane);
        else if (absD <= this.perfectSec) this._registerHit('PERFECT', 300, pt.x, pt.y, '', best.lane);
        else this._registerHit('GOOD', 160, pt.x, pt.y, timingTag, best.lane);
        return;
      }

      best.judged = true;
      best.hit = true;

      if (best.type === 'flick') {
        this.sound.playSfx('spinTick', 0.85);
        if (didFlick && absD <= this.perfectPlusSec) this._registerHit('PERFECT+', 350, pt.x, pt.y, '', best.lane);
        else if (didFlick || absD <= this.perfectSec) this._registerHit('PERFECT', 320, pt.x, pt.y, '', best.lane);
        else this._registerHit('GOOD', 180, pt.x, pt.y, timingTag, best.lane);
        return;
      }

      this.sound.playSfx(absD <= this.perfectSec ? 'hitPerfect' : 'hitGood', 0.78);
      const pts = best.type === 'chord' ? 340 : 300;
      if (absD <= this.perfectPlusSec) this._registerHit('PERFECT+', Math.round(pts * 1.05), pt.x, pt.y, '', best.lane);
      else if (absD <= this.perfectSec) this._registerHit('PERFECT', pts, pt.x, pt.y, '', best.lane);
      else if (absD <= this.goodSec) this._registerHit('GOOD', 160, pt.x, pt.y, timingTag, best.lane);
      else this._registerMiss(pt.x, pt.y);
    }

    _registerHit(label, basePts, x, y, subTag = '', lane = 2) {
      this.combo++;
      if (this.combo > this.maxCombo) this.maxCombo = this.combo;
      if (label === 'PERFECT' || label === 'PERFECT+') this.perfect++;
      else this.good++;

      this.runnerMood = 'happy';
      this.moodTimer = 0.28;

      const color = label === 'PERFECT+' ? '#ffd166' : (label === 'PERFECT' ? '#05d594' : '#38bdf8');
      if (this.receptorBursts.length < 14) {
        this.receptorBursts.push({ x, y, color, r: 8, alpha: 1 });
      }
      this.laneFlash[lane] = 1;

      const feverMult = this.feverActive ? 2 : 1;
      const comboMult = 1 + Math.min(0.8, Math.floor(this.combo / 15) * 0.1);
      this.score += Math.round(basePts * comboMult * feverMult);

      if (!this.feverActive) {
        this.fever = Math.min(100, this.fever + (label.startsWith('PERFECT') ? 4.3 : 2.3));
        if (this.fever >= 100) {
          this.feverActive = true;
          this.feverTimeLeft = 8.0;
          this.hp = Math.min(this.maxHp, this.hp + 15);
          this.sound.playSfx('fever');
          this.popups.push({ text: 'ENCORE FEVER x2!', sub: '', color: '#ffd166', x: this.width * 0.5, y: this.height * 0.44, alpha: 1.4 });
        }
      }

      this._spawnParticles(x, y, color, label.startsWith('PERFECT') ? 10 : 6);
      this.popups.push({ text: label, sub: subTag, color, x, y: y - 30, alpha: 1 });
      if (this.combo > 0 && this.combo !== this.lastMilestone &&
          (this.combo === 25 || this.combo === 50 || this.combo % 50 === 0)) {
        this.lastMilestone = this.combo;
        this.sound.playSfx('spinTick', 0.85);
        this.milestones.push({
          text: `${this.combo} COMBO!`,
          color: this.combo >= 50 ? '#ffd166' : '#ff4d94',
          y: this.height * 0.36,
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
      this.popups.push({ text: label, sub: '', color: '#f43f5e', x, y: y - 26, alpha: 1 });
      this._emitHud();

      if (this.hp <= 0 && !this.noFail && !this.finished) {
        this.finished = true;
        this.running = false;
        this.sound.stopSong();
        this.onFinish({
          mode: 'dreams',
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
        const spd = 120 + Math.random() * 210;
        this.particles.push({
          x,
          y,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 40,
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

    _isHoldingNearLane(floatLane) {
      for (let l = 0; l < this.laneCount; l++) {
        if (this.laneDown[l] > 0 && Math.abs(l - floatLane) <= 0.85) return true;
      }
      return false;
    }

    _tick(nowMs) {
      if (!this.running || this.paused) return;

      const dt = this._lastFrameMs ? Math.min(0.05, Math.max(0.001, (nowMs - this._lastFrameMs) / 1000)) : (1 / 60);
      this._lastFrameMs = nowMs;

      const songTime = this.sound.getSongTime();

      if (this.moodTimer > 0) {
        this.moodTimer -= dt;
        if (this.moodTimer <= 0) this.runnerMood = 'idle';
      }

      if (this.feverActive) {
        this.feverTimeLeft -= dt;
        this.fever = Math.max(0, (this.feverTimeLeft / 8.0) * 100);
        if (this.feverTimeLeft <= 0) {
          this.feverActive = false;
          this.fever = 0;
        }
        if (nowMs - this._lastHudEmitMs > 120) this._emitHud();
      }

      for (const n of this.notes) {
        if (n.judged) continue;
        if (n.type === 'hold') {
          if (n.holding) {
            const u = Math.max(0, Math.min(1, (songTime - n.time) / Math.max(0.05, n.endTime - n.time)));
            const floatLane = n.lane + (n.endLane - n.lane) * u;
            const roundLane = Math.round(floatLane);
            const pt = this._laneCoords(floatLane, 1);

            if (songTime >= n.endTime) {
              n.holding = false;
              n.judged = true;
              this.sound.playSfx('hitPerfect', 0.72);
              this._registerHit('PERFECT', 220, pt.x, pt.y, '', roundLane);
            } else if (!this._isHoldingNearLane(floatLane)) {
              n.releaseGrace += dt;
              if (n.releaseGrace > 0.11) {
                n.holding = false;
                n.judged = true;
                this._registerMiss(pt.x, pt.y, 'LEPAS');
              }
            } else {
              n.releaseGrace = 0;
              this.laneFlash[roundLane] = Math.max(this.laneFlash[roundLane], 0.55);
              if (nowMs - this._lastHudEmitMs > 95) {
                this.score += this.feverActive ? 32 : 16;
                this._spawnParticles(pt.x, pt.y, LANE_COLORS[roundLane % LANE_COLORS.length], 2);
                this._emitHud();
              }
            }
          } else if (songTime - n.time > this.missSec) {
            n.judged = true;
            const pt = this._laneCoords(n.lane, 1);
            this._registerMiss(pt.x, pt.y);
          }
          continue;
        }

        if (songTime - n.time > this.missSec) {
          n.judged = true;
          const pt = this._laneCoords(n.lane, 1);
          this._registerMiss(pt.x, pt.y);
        }
      }

      if (!this.finished && songTime > this.duration + 1.0) {
        this.finished = true;
        this.running = false;
        this.sound.stopSong();
        this.onFinish({
          mode: 'dreams',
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

      for (let i = 0; i < this.laneCount; i++) {
        this.laneFlash[i] = Math.max(0, this.laneFlash[i] - dt * 5.2);
      }
      this.screenShake = Math.max(0, this.screenShake - dt * 26);

      const ctx = this.ctx;
      const spec = this.sound.getEnergySpectrum();
      ctx.save();
      ctx.scale(this.dpr, this.dpr);
      if (this.screenShake > 0.2) {
        ctx.translate((Math.random() - 0.5) * this.screenShake, (Math.random() - 0.5) * this.screenShake);
      }

      this._renderConcertStage(ctx, this.width, this.height, songTime, spec);
      this._renderHighway(ctx, this.width, this.height, songTime);
      this._renderNotes(ctx, songTime);
      this._renderSideMascot(ctx, this.width, this.height, songTime, spec);
      this._renderEffects(ctx, dt);
      this._renderFooter(ctx, this.width, this.height, songTime);

      ctx.restore();
      this.rafId = requestAnimationFrame(this._loop);
    }

    _renderConcertStage(ctx, w, h, songTime, spec) {
      ctx.fillStyle = this.feverActive ? this._feverGrad : this._stageGrad;
      ctx.fillRect(0, 0, w, h);

      const beatAng = (songTime * this.bpm * Math.PI) / 60;
      const swing = Math.sin(beatAng * 0.5) * 0.32;

      // Sweeping concert stage spotlights
      for (let i = 0; i < 2; i++) {
        const sx = w * (0.24 + i * 0.52);
        ctx.save();
        ctx.translate(sx, 0);
        ctx.rotate((i === 0 ? 0.32 : -0.32) + swing);
        ctx.fillStyle = this.feverActive
          ? (i === 0 ? 'rgba(255, 209, 102, 0.14)' : 'rgba(255, 77, 148, 0.14)')
          : (i === 0 ? 'rgba(56, 189, 248, 0.09)' : 'rgba(168, 85, 247, 0.09)');
        ctx.beginPath();
        ctx.moveTo(-18, 0);
        ctx.lineTo(18, 0);
        ctx.lineTo(135, h * 0.65);
        ctx.lineTo(-135, h * 0.65);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      // Clean compact Jumbo-LED stage backdrop cleanly positioned below top HUD
      const ledW = Math.min(w * 0.30, 250);
      const ledH = h * 0.14;
      const ledX = (w - ledW) * 0.5;
      const ledY = Math.max(46, h * 0.09);
      ctx.fillStyle = 'rgba(10, 14, 26, 0.86)';
      ctx.strokeStyle = this.feverActive ? '#ffd166' : 'rgba(56, 189, 248, 0.40)';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.roundRect(ledX, ledY, ledW, ledH, 10);
      ctx.fill();
      ctx.stroke();

      if (this.coverImg) {
        ctx.save();
        ctx.globalAlpha = 0.28;
        ctx.beginPath();
        ctx.roundRect(ledX + 2, ledY + 2, ledW - 4, ledH - 4, 8);
        ctx.clip();
        const sc = Math.max(ledW / this.coverImg.width, ledH / this.coverImg.height);
        const dw = this.coverImg.width * sc;
        const dh = this.coverImg.height * sc;
        ctx.drawImage(this.coverImg, w * 0.5 - dw * 0.5, ledY + ledH * 0.5 - dh * 0.5, dw, dh);
        ctx.restore();
      }

      const barCount = 12;
      const barW = (ledW - 28) / barCount;
      for (let i = 0; i < barCount; i++) {
        const energyVal = (i < 4 ? spec.bass : (i < 8 ? spec.mid : spec.avg)) * (0.7 + ((i * 7) % 5) * 0.14);
        const bh = Math.max(3, Math.min(ledH * 0.72, energyVal * ledH * 1.1));
        ctx.fillStyle = LANE_COLORS[i % LANE_COLORS.length];
        ctx.globalAlpha = 0.48;
        ctx.fillRect(ledX + 14 + i * barW, ledY + ledH - 5 - bh, barW - 3, bh);
      }
      ctx.globalAlpha = 1;

      // Swaying concert crowd penlights on outer lower wings
      const { botW, cx } = this._getHighwayBounds();
      const hwLeft = cx - botW * 0.5;
      const hwRight = cx + botW * 0.5;
      const crowdSide = (startX, endX, dir) => {
        if (endX - startX < 36) return;
        for (let i = 0; i < 4; i++) {
          const px = startX + ((endX - startX) * (i + 0.5)) / 4;
          const py = h * 0.70 + (i % 2) * 24;
          const col = this.feverActive
            ? LANE_COLORS[(i + Math.floor(songTime * 4)) % LANE_COLORS.length]
            : LANE_COLORS[i % LANE_COLORS.length];
          ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
          ctx.beginPath();
          ctx.arc(px, py, 10, 0, Math.PI * 2);
          ctx.fill();

          ctx.save();
          ctx.translate(px + dir * 6, py - 3);
          ctx.rotate(Math.sin(beatAng + i * 0.5) * 0.45);
          ctx.fillStyle = col;
          ctx.beginPath();
          ctx.roundRect(-2.2, -16, 4.4, 14, 2.2);
          ctx.fill();
          ctx.restore();
        }
      };
      crowdSide(8, Math.max(44, hwLeft - 12), 1);
      crowdSide(Math.min(w - 44, hwRight + 12), w - 8, -1);
    }

    _renderSideMascot(ctx, w, h, songTime, spec) {
      if (!global.AuraMascot) return;
      const { botW, cx } = this._getHighwayBounds();
      const hwLeft = cx - botW * 0.5;
      if (hwLeft < 42) return;

      const mx = Math.max(40, hwLeft * 0.50);
      const my = h * 0.46;

      // Glowing Holographic Idol Side-Stage Platform
      ctx.save();
      ctx.fillStyle = this.feverActive ? 'rgba(255, 209, 102, 0.18)' : 'rgba(56, 189, 248, 0.16)';
      ctx.beginPath();
      ctx.ellipse(mx, my + 27, 30 + spec.bass * 5, 9, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = this.feverActive ? '#ffd166' : '#05d594';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(mx, my + 26, 26, 7, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      global.AuraMascot.draw(ctx, {
        x: mx,
        y: my,
        scale: Math.max(0.76, Math.min(0.96, hwLeft / 92)),
        songTime,
        variant: 'dreams',
        mood: this.runnerMood,
        feverActive: this.feverActive,
        bassEnergy: spec.bass,
        bpm: this.bpm
      });
    }

    _renderHighway(ctx, w, h, songTime) {
      const { topY, hitY, topW, botW, cx } = this._getHighwayBounds();

      // Dark high-contrast 6-lane 3D deck
      ctx.fillStyle = 'rgba(5, 8, 16, 0.92)';
      ctx.beginPath();
      ctx.moveTo(cx - topW * 0.5, topY);
      ctx.lineTo(cx + topW * 0.5, topY);
      ctx.lineTo(cx + botW * 0.5, hitY + 32);
      ctx.lineTo(cx - botW * 0.5, hitY + 32);
      ctx.closePath();
      ctx.fill();

      // Outer deck rails
      ctx.strokeStyle = this.feverActive ? 'rgba(255, 209, 102, 0.45)' : 'rgba(56, 189, 248, 0.35)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(cx - topW * 0.5, topY);
      ctx.lineTo(cx - botW * 0.5, hitY + 32);
      ctx.moveTo(cx + topW * 0.5, topY);
      ctx.lineTo(cx + botW * 0.5, hitY + 32);
      ctx.stroke();

      // Pressed / hit lane glow columns
      for (let i = 0; i < this.laneCount; i++) {
        const flash = Math.max(this.laneFlash[i], this.laneDown[i] > 0 ? 0.55 : 0);
        if (flash > 0.02) {
          const tL = cx - topW * 0.5 + (i / this.laneCount) * topW;
          const tR = cx - topW * 0.5 + ((i + 1) / this.laneCount) * topW;
          const bL = cx - botW * 0.5 + (i / this.laneCount) * botW;
          const bR = cx - botW * 0.5 + ((i + 1) / this.laneCount) * botW;
          ctx.fillStyle = LANE_COLORS[i % LANE_COLORS.length];
          ctx.globalAlpha = flash * 0.25;
          ctx.beginPath();
          ctx.moveTo(tL, topY);
          ctx.lineTo(tR, topY);
          ctx.lineTo(bR, hitY);
          ctx.lineTo(bL, hitY);
          ctx.closePath();
          ctx.fill();
          ctx.globalAlpha = 1;
        }
      }

      // Lane divider rails (center 3|3 divider highlighted)
      for (let i = 1; i < this.laneCount; i++) {
        const isCenter = i === Math.floor(this.laneCount / 2);
        const tx = cx - topW * 0.5 + (i / this.laneCount) * topW;
        const bx = cx - botW * 0.5 + (i / this.laneCount) * botW;
        ctx.strokeStyle = isCenter ? 'rgba(255, 255, 255, 0.36)' : 'rgba(255, 255, 255, 0.14)';
        ctx.lineWidth = isCenter ? 2 : 1.2;
        ctx.beginPath();
        ctx.moveTo(tx, topY);
        ctx.lineTo(bx, hitY + 28);
        ctx.stroke();
      }

      // True 3D Beat Grid horizontal measure bars
      const beatPeriod = 60 / Math.max(60, this.bpm);
      const firstBeat = Math.floor(songTime / beatPeriod) * beatPeriod;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.13)';
      ctx.lineWidth = 1.3;
      for (let bt = firstBeat; bt < songTime + this.approachSec; bt += beatPeriod) {
        const u = (bt - songTime) / this.approachSec;
        if (u < 0 || u > 1.0) continue;
        const p = this._project(u);
        const curW = topW + (botW - topW) * p;
        const cyLine = topY + (hitY - topY) * p;
        ctx.beginPath();
        ctx.moveTo(cx - curW * 0.5, cyLine);
        ctx.lineTo(cx + curW * 0.5, cyLine);
        ctx.stroke();
      }

      // Judgment bar & 6 perspective receptors
      ctx.strokeStyle = this.feverActive ? '#ffd166' : '#ffffff';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(cx - botW * 0.5, hitY);
      ctx.lineTo(cx + botW * 0.5, hitY);
      ctx.stroke();

      for (let i = 0; i < this.laneCount; i++) {
        const pt = this._laneCoords(i, 1);
        const flash = this.laneFlash[i];
        const col = LANE_COLORS[i % LANE_COLORS.length];
        ctx.fillStyle = flash > 0 ? `${col}55` : 'rgba(255, 255, 255, 0.08)';
        ctx.strokeStyle = col;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.roundRect(pt.x - pt.laneW * 0.42, hitY - 12 - flash * 3, pt.laneW * 0.84, 24 + flash * 6, 7);
        ctx.fill();
        ctx.stroke();
      }
    }

    _drawPerspectiveTrapezoid(ctx, lane, uCenter, col, isChord) {
      const halfDurU = 0.022;
      const uBack = Math.min(1.0, uCenter + halfDurU);
      const uFront = Math.max(-0.22, uCenter - halfDurU);
      const pBack = this._project(uBack);
      const pFront = this._project(uFront);
      const cBack = this._laneCoords(lane, pBack);
      const cFront = this._laneCoords(lane, pFront);
      const wB = cBack.laneW * 0.42;
      const wF = cFront.laneW * 0.42;

      // Beveled 3D trapezoid body
      ctx.fillStyle = col;
      ctx.strokeStyle = isChord ? '#fef08a' : '#ffffff';
      ctx.lineWidth = Math.max(1.5, 2.3 * pFront);
      ctx.beginPath();
      ctx.moveTo(cBack.x - wB, cBack.y);
      ctx.lineTo(cBack.x + wB, cBack.y);
      ctx.lineTo(cFront.x + wF, cFront.y);
      ctx.lineTo(cFront.x - wF, cFront.y);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Glossy top white highlight strip
      ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.fillRect(cBack.x - wB * 0.82, cBack.y + 1, wB * 1.64, Math.max(2, (cFront.y - cBack.y) * 0.28));

      return cFront;
    }

    _renderNotes(ctx, songTime) {
      // 1. Chord golden sync beams
      for (let i = 0; i < this.notes.length - 1; i++) {
        const a = this.notes[i];
        const b = this.notes[i + 1];
        if (!a.judged && !b.judged && a.type === 'chord' && b.type === 'chord' && a.chordGroup === b.chordGroup) {
          const u = (a.time - songTime) / this.approachSec;
          if (u >= -0.08 && u <= 1.0) {
            const p = this._project(u);
            const ptA = this._laneCoords(a.lane, p);
            const ptB = this._laneCoords(b.lane, p);
            ctx.strokeStyle = 'rgba(255, 209, 102, 0.84)';
            ctx.lineWidth = Math.max(2, 4.5 * p);
            ctx.beginPath();
            ctx.moveTo(ptA.x, ptA.y);
            ctx.lineTo(ptB.x, ptB.y);
            ctx.stroke();
          }
        }
      }

      // 2. Active Hold / 16-segment Curved Slide Ribbons + Single Notes
      for (const n of this.notes) {
        if (n.judged) continue;

        if (n.type === 'hold') {
          const uHead = n.holding ? 0 : (n.time - songTime) / this.approachSec;
          const uTail = (n.endTime - songTime) / this.approachSec;
          if (uTail > 1.0 || uHead < -0.22) continue;

          const col = LANE_COLORS[n.lane % LANE_COLORS.length];
          const steps = 16;
          const dur = Math.max(0.05, n.endTime - n.time);
          const startT = Math.max(n.holding ? songTime : n.time, songTime + this.approachSec * -0.15);
          const clampStartT = Math.max(startT, n.holding ? songTime : n.time);
          const clampEndT = Math.min(n.endTime, songTime + this.approachSec);
          if (clampEndT <= clampStartT) continue;

          const leftPts = [];
          const rightPts = [];
          const centerPts = [];
          for (let s = 0; s <= steps; s++) {
            const tS = clampStartT + ((clampEndT - clampStartT) * s) / steps;
            const uS = (tS - songTime) / this.approachSec;
            const pS = this._project(uS);
            const laneS = n.lane + (n.endLane - n.lane) * Math.max(0, Math.min(1, (tS - n.time) / dur));
            const cS = this._laneCoords(laneS, pS);
            leftPts.push({ x: cS.x - cS.laneW * 0.34, y: cS.y });
            rightPts.push({ x: cS.x + cS.laneW * 0.34, y: cS.y });
            centerPts.push({ x: cS.x, y: cS.y, w: cS.laneW });
          }

          ctx.fillStyle = `${col}52`;
          ctx.strokeStyle = col;
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.moveTo(leftPts[0].x, leftPts[0].y);
          for (let s = 1; s < leftPts.length; s++) ctx.lineTo(leftPts[s].x, leftPts[s].y);
          for (let s = rightPts.length - 1; s >= 0; s--) ctx.lineTo(rightPts[s].x, rightPts[s].y);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();

          // White core guide line along curved slide
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(centerPts[0].x, centerPts[0].y);
          for (let s = 1; s < centerPts.length; s++) ctx.lineTo(centerPts[s].x, centerPts[s].y);
          ctx.stroke();

          const headLane = n.holding
            ? n.lane + (n.endLane - n.lane) * Math.max(0, Math.min(1, (songTime - n.time) / dur))
            : n.lane;
          if (uHead <= 1.0) {
            this._drawPerspectiveTrapezoid(ctx, headLane, Math.max(0, uHead), '#ffffff', false);
          }
          continue;
        }

        const u = (n.time - songTime) / this.approachSec;
        if (u > 1.0 || u < -0.22) continue;

        const fadeAlpha = u > 0.85 ? Math.max(0, (1.0 - u) / 0.15) : 1;
        const col = n.type === 'chord' ? '#ffd166' : LANE_COLORS[n.lane % LANE_COLORS.length];

        ctx.save();
        ctx.globalAlpha = fadeAlpha;
        const cFront = this._drawPerspectiveTrapezoid(ctx, n.lane, u, col, n.type === 'chord');

        if (n.type === 'flick') {
          const p = this._project(u);
          const halfW = cFront.laneW * 0.25;
          const lift = Math.max(7, 16 * p);
          ctx.fillStyle = '#ffd166';
          ctx.strokeStyle = '#ff4d94';
          ctx.lineWidth = Math.max(1.5, 2.2 * p);
          ctx.beginPath();
          ctx.moveTo(cFront.x, cFront.y - lift * 1.4);
          ctx.lineTo(cFront.x + halfW, cFront.y - lift * 0.3);
          ctx.lineTo(cFront.x + halfW * 0.4, cFront.y - lift * 0.3);
          ctx.lineTo(cFront.x + halfW * 0.4, cFront.y);
          ctx.lineTo(cFront.x - halfW * 0.4, cFront.y);
          ctx.lineTo(cFront.x - halfW * 0.4, cFront.y - lift * 0.3);
          ctx.lineTo(cFront.x - halfW, cFront.y - lift * 0.3);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    _renderEffects(ctx, dt) {
      for (let i = this.receptorBursts.length - 1; i >= 0; i--) {
        const rb = this.receptorBursts[i];
        rb.r += 110 * dt;
        rb.alpha -= dt * 4.0;
        if (rb.alpha <= 0) {
          this.receptorBursts.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.globalAlpha = rb.alpha;
        ctx.strokeStyle = rb.color;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(rb.x, rb.y - rb.r);
        ctx.lineTo(rb.x + rb.r, rb.y);
        ctx.lineTo(rb.x, rb.y + rb.r);
        ctx.lineTo(rb.x - rb.r, rb.y);
        ctx.closePath();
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
        ctx.fillText(m.text, this.width * 0.5, m.y);
        ctx.restore();
      }
    }

    _renderFooter(ctx, w, h, songTime) {
      const pct = Math.max(0, Math.min(1, songTime / Math.max(1, this.duration)));
      ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
      ctx.fillRect(0, h - 4, w, 4);
      ctx.fillStyle = this.feverActive ? '#ffd166' : '#ff4d94';
      ctx.fillRect(0, h - 4, w * pct, 4);

      ctx.font = '700 10.5px "Plus Jakarta Sans", sans-serif';
      ctx.fillStyle = 'rgba(255, 255, 255, 0.36)';
      ctx.textAlign = 'center';
      ctx.fillText('6 JALUR IDOL STAGE (3 KIRI | 3 KANAN) • SWIPE BEBAS UTK FLICK', w * 0.5, h - 14);

      if (songTime < 0) {
        ctx.font = '800 22px "Plus Jakarta Sans", sans-serif';
        ctx.fillStyle = '#ff4d94';
        ctx.fillText(`ENCORE DALAM ${Math.ceil(-songTime)}...`, w * 0.5, h * 0.54);
      }
      ctx.textAlign = 'left';
    }
  }

  global.DreamsEngine = DreamsEngine;
})(window);
