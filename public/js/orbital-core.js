/**
 * AuraBeat Orbital Core Engine (UMD: Browser + Node.js)
 * Beatblock-inspired 360-degree paddle rhythm subsystems:
 *  - OrbitalMath: Angular math & non-linear approach curve
 *  - PaddlePhysics: 360 shield tracking, damped recoil spring & sweep velocity history
 *  - OrbitalChartEngine: Deterministic normalization (block, hold, inverse, side, mine, wave)
 *  - OrbitalJudgmentEngine: Precision scoring, HP/Shield, Manual+Auto Overdrive, Timing stats
 *  - OrbitalNoteProcessor: Fair, deterministic per-tick & click/flick evaluation
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.OrbitalCore = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const TWO_PI = Math.PI * 2;
  const DEG2RAD = Math.PI / 180;
  const RAD2DEG = 180 / Math.PI;

  const ORBITAL_NOTE_TYPES = Object.freeze([
    'block',
    'bounce',
    'hold',
    'inverse',
    'side',
    'mine',
    'minehold',
    'wave'
  ]);

  const BEATBLOCK_THEMES = Object.freeze([
    {
      name: 'Classic 1-Bit',
      bg: '#0c0d12',
      fg: '#f8fafc',
      stroke: '#090a0f',
      accent: '#38bdf8',
      mine: '#111319',
      mineStroke: '#f43f5e',
      grid: 'rgba(248, 250, 252, 0.14)',
      sub: 'rgba(248, 250, 252, 0.55)',
      primary: '#f8fafc',
      secondary: '#38bdf8',
      bounce: '#f8fafc'
    },
    {
      name: 'Portal Cyan',
      bg: '#041219',
      fg: '#7dd3fc',
      stroke: '#082032',
      accent: '#e0f2fe',
      mine: '#160812',
      mineStroke: '#fb7185',
      grid: 'rgba(125, 211, 252, 0.14)',
      sub: 'rgba(125, 211, 252, 0.55)',
      primary: '#7dd3fc',
      secondary: '#e0f2fe',
      bounce: '#7dd3fc'
    },
    {
      name: 'Forest Rose',
      bg: '#0b1412',
      fg: '#fbcfe8',
      stroke: '#9d174d',
      accent: '#fda4af',
      mine: '#1f0711',
      mineStroke: '#f43f5e',
      grid: 'rgba(251, 207, 232, 0.13)',
      sub: 'rgba(251, 207, 232, 0.58)',
      primary: '#fbcfe8',
      secondary: '#fda4af',
      bounce: '#fbcfe8'
    },
    {
      name: 'Emerald Bit',
      bg: '#050c0a',
      fg: '#34d399',
      stroke: '#042318',
      accent: '#a7f3d0',
      mine: '#19060d',
      mineStroke: '#f43f5e',
      grid: 'rgba(52, 211, 153, 0.14)',
      sub: 'rgba(52, 211, 153, 0.56)',
      primary: '#34d399',
      secondary: '#a7f3d0',
      bounce: '#34d399'
    },
    {
      name: 'Sunset Amber',
      bg: '#130906',
      fg: '#fde68a',
      stroke: '#7c2d12',
      accent: '#fdba74',
      mine: '#1b0509',
      mineStroke: '#f43f5e',
      grid: 'rgba(253, 230, 138, 0.13)',
      sub: 'rgba(253, 230, 138, 0.58)',
      primary: '#fde68a',
      secondary: '#fdba74',
      bounce: '#fde68a'
    },
    {
      name: 'Violet Dusk',
      bg: '#0b0714',
      fg: '#ddd6fe',
      stroke: '#4c1d95',
      accent: '#c4b5fd',
      mine: '#1b0610',
      mineStroke: '#f43f5e',
      grid: 'rgba(221, 214, 254, 0.14)',
      sub: 'rgba(221, 214, 254, 0.56)',
      primary: '#ddd6fe',
      secondary: '#c4b5fd',
      bounce: '#ddd6fe'
    }
  ]);

  function _hashThemeIdx(seedStr = '') {
    let h = 2166136261;
    const s = String(seedStr || '');
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return Math.abs(h) % BEATBLOCK_THEMES.length;
  }

  function pickTheme(seedStr = '') {
    return BEATBLOCK_THEMES[_hashThemeIdx(seedStr)];
  }

  function getSectionTheme(seedStr = '', sectionIdx = 0) {
    const base = _hashThemeIdx(seedStr);
    const step = Math.max(0, Math.floor(Number(sectionIdx) || 0));
    return BEATBLOCK_THEMES[(base + step) % BEATBLOCK_THEMES.length];
  }

  const DEFAULT_WINDOWS = Object.freeze({
    perfectPlusMs: 36,
    perfectMs: 60,
    goodMs: 112,
    missMs: 148
  });

  function clamp(v, min, max) {
    if (!Number.isFinite(v)) return min;
    return v < min ? min : (v > max ? max : v);
  }

  const OrbitalMath = Object.freeze({
    TWO_PI,
    DEG2RAD,
    RAD2DEG,
    clamp,

    /** Normalize radians into [0, 2*PI). */
    normalizeAngle(a) {
      if (!Number.isFinite(a)) return 0;
      const m = a % TWO_PI;
      const r = m < 0 ? m + TWO_PI : m;
      return r >= TWO_PI - 1e-12 ? 0 : r;
    },

    /** Wrap radians into (-PI, PI]. */
    wrapPi(a) {
      if (!Number.isFinite(a)) return 0;
      let x = OrbitalMath.normalizeAngle(a);
      if (x > Math.PI) x -= TWO_PI;
      return x;
    },

    /** Signed shortest angular difference from `from` to `to` in (-PI, PI]. */
    shortestDiff(from, to) {
      return OrbitalMath.wrapPi(to - from);
    },

    /** Unsigned shortest angular distance in [0, PI]. */
    angleDiff(a, b) {
      return Math.abs(OrbitalMath.wrapPi(b - a));
    },

    /** Return exact opposite angle (+180 degrees) in [0, 2*PI). */
    oppositeAngle(a) {
      return OrbitalMath.normalizeAngle(a + Math.PI);
    },

    /** Circular shortest-path linear interpolation. */
    lerpAngle(a, b, t) {
      return a + OrbitalMath.shortestDiff(a, b) * clamp(t, 0, 1);
    },

    /** Continuous multi-turn sweep sampling without +/-PI snapping glitches. */
    sampleSweepAngle(startAngle, angleDelta, prog) {
      return OrbitalMath.normalizeAngle(startAngle + angleDelta * clamp(prog, 0, 1));
    },

    /** Sample multi-segment S-curve/zig-zag or single-segment ribbon angle at `songTime`. */
    sampleRibbonAngle(note, songTime) {
      if (!note) return 0;
      if (Array.isArray(note.segments) && note.segments.length > 0) {
        const segs = note.segments;
        for (let i = 0; i < segs.length; i++) {
          const seg = segs[i];
          if (songTime <= seg.endTime || i === segs.length - 1) {
            const span = Math.max(0.02, seg.endTime - seg.startTime);
            const p = clamp((songTime - seg.startTime) / span, 0, 1);
            return OrbitalMath.sampleSweepAngle(seg.startAngle, seg.angleDelta, p);
          }
        }
      }
      const span = Math.max(0.05, (note.endTime || note.time) - note.time);
      const prog = clamp((songTime - note.time) / span, 0, 1);
      return OrbitalMath.sampleSweepAngle(note.angle || 0, note.angleDelta || 0, prog);
    },

    /** True linear radial approach so note spacing directly matches musical beat subdivisions. */
    approachCurve(u) {
      if (!Number.isFinite(u)) return 0;
      return clamp(u, -0.25, 1.5);
    }
  });

  /**
   * Simulates the 360-degree Beatblock shield paddle with physical impact recoil,
   * front/back surface checks, and trailing sweep velocity history for Side slams.
   */
  class PaddlePhysics {
    constructor(opts = {}) {
      const arcDeg = Number(opts.paddleArcDeg) || 56;
      this.baseWidthRad = clamp(arcDeg * DEG2RAD, 24 * DEG2RAD, 100 * DEG2RAD);
      this.targetWidthRad = this.baseWidthRad;
      this.widthRad = this.baseWidthRad;
      this.paddleCount = 1;
      this.keySpeedRadSec = Number(opts.keySpeedRadSec) || 5.2;
      this.reset(-Math.PI * 0.5);
    }

    get dualActive() {
      return this.paddleCount >= 2;
    }

    set dualActive(v) {
      this.paddleCount = v ? Math.max(2, this.paddleCount) : 1;
    }

    reset(initialAngle = -Math.PI * 0.5) {
      this.angle = OrbitalMath.normalizeAngle(initialAngle);
      this.prevAngle = this.angle;
      this.angularVelocity = 0;
      this.paddleCount = 1;
      this.targetWidthRad = this.baseWidthRad;
      this.widthRad = this.baseWidthRad;
      this.recoilPos = 0;
      this.recoilVel = 0;
      this.recoilDirAngle = this.angle;
      this.coreOffsetX = 0;
      this.coreOffsetY = 0;
      this.coreVelX = 0;
      this.coreVelY = 0;
      this.sideFlare = 0;
      this.backFlare = 0;
      this.frontFlare = 0;
      this.sweepHistory = [];
    }

    /** Update active paddle count (1/2/3) and smooth target arc width dynamically. */
    setModifier(paddleCount = 1, arcDeg = null, dtSec = 1 / 60) {
      this.paddleCount = clamp(Math.round(Number(paddleCount) || 1), 1, 3);
      this.targetWidthRad = (Number.isFinite(arcDeg) && arcDeg > 0)
        ? clamp(arcDeg * DEG2RAD, 24 * DEG2RAD, 100 * DEG2RAD)
        : this.baseWidthRad;
      const rate = clamp((Number(dtSec) || (1 / 60)) * 9, 0.05, 1);
      this.widthRad += (this.targetWidthRad - this.widthRad) * rate;
    }

    /** Return all active paddle angles spaced evenly around 360°; index 0 is primary stem paddle. */
    getPaddleAngles() {
      const out = [this.angle];
      const count = clamp(this.paddleCount || 1, 1, 3);
      if (count >= 2) {
        const step = TWO_PI / count;
        for (let k = 1; k < count; k++) {
          out.push(OrbitalMath.normalizeAngle(this.angle + k * step));
        }
      }
      return out;
    }

    /** Update paddle angle from mouse/pointer/test input and record sweep velocity. */
    setAngle(newAngle, dtSec = 1 / 60, songTime = 0) {
      const dt = clamp(dtSec || (1 / 60), 0.001, 0.05);
      const norm = OrbitalMath.normalizeAngle(newAngle);
      const delta = OrbitalMath.shortestDiff(this.angle, norm);
      this.prevAngle = this.angle;
      this.angle = norm;
      this.angularVelocity = delta / dt;

      const t = Number.isFinite(songTime) ? songTime : 0;
      this.sweepHistory.push({
        t,
        angle: this.angle,
        vel: this.angularVelocity
      });
      const cutoff = t - 0.28;
      while (this.sweepHistory.length > 2 && this.sweepHistory[0].t < cutoff) {
        this.sweepHistory.shift();
      }
      if (this.sweepHistory.length > 2 && this.sweepHistory[this.sweepHistory.length - 2].t > t + 0.5) {
        this.sweepHistory = [this.sweepHistory[this.sweepHistory.length - 1]];
      }
    }

    /** Apply keyboard directional rotation (-1 CCW, +1 CW). */
    applyKeyboardSteer(dir, dtSec, songTime) {
      if (!dir) return;
      const dt = clamp(dtSec || (1 / 60), 0.001, 0.05);
      this.setAngle(this.angle + Math.sign(dir) * this.keySpeedRadSec * dt, dt, songTime);
    }

    /** Apply physical inward knockback impulse to paddle & Cranky core when blocking a note. */
    triggerRecoil(strengthPx = 6.5, impactAngle = this.angle, mode = 'front') {
      const s = clamp(Number(strengthPx) || 6.5, 1, 18);
      this.recoilVel = clamp(this.recoilVel - s * 28, -460, 120);
      this.recoilDirAngle = OrbitalMath.normalizeAngle(impactAngle);
      this.coreVelX = clamp(this.coreVelX - Math.cos(this.recoilDirAngle) * s * 18, -220, 220);
      this.coreVelY = clamp(this.coreVelY - Math.sin(this.recoilDirAngle) * s * 18, -220, 220);
      if (mode === 'back') this.backFlare = 1.0;
      else if (mode === 'side') this.sideFlare = 1.0;
      else this.frontFlare = 1.0;
    }

    /** Advance damped harmonic recoil spring for paddle & directional core impact. */
    stepRecoil(dtSec = 1 / 60) {
      const dt = clamp(dtSec || (1 / 60), 0.001, 0.04);
      const accel = -380 * this.recoilPos - 24 * this.recoilVel;
      this.recoilVel += accel * dt;
      this.recoilPos = clamp(this.recoilPos + this.recoilVel * dt, -20, 12);

      const ax = -340 * this.coreOffsetX - 22 * this.coreVelX;
      const ay = -340 * this.coreOffsetY - 22 * this.coreVelY;
      this.coreVelX += ax * dt;
      this.coreVelY += ay * dt;
      this.coreOffsetX = clamp(this.coreOffsetX + this.coreVelX * dt, -14, 14);
      this.coreOffsetY = clamp(this.coreOffsetY + this.coreVelY * dt, -14, 14);

      const fade = dt * 5.5;
      this.frontFlare = Math.max(0, this.frontFlare - fade);
      this.backFlare = Math.max(0, this.backFlare - fade);
      this.sideFlare = Math.max(0, this.sideFlare - fade);
    }

    /** Check whether any active paddle shield (1/2/3) covers `targetAngle`. */
    coversAngle(targetAngle, scale = 1.0) {
      const half = (this.widthRad * 0.5) * scale;
      const angles = this.getPaddleAngles();
      for (let i = 0; i < angles.length; i++) {
        if (OrbitalMath.angleDiff(angles[i], targetAngle) <= half) return true;
      }
      return false;
    }

    /**
     * Check whether any paddle sits on the opposite side (`sourceAngle + PI`)
     * so an Inverse note passing through the center impacts the back of the paddle.
     */
    coversInverseBack(sourceAngle, scale = 1.08) {
      const exitAngle = OrbitalMath.oppositeAngle(sourceAngle);
      const half = (this.widthRad * 0.5) * scale;
      const angles = this.getPaddleAngles();
      for (let i = 0; i < angles.length; i++) {
        if (OrbitalMath.angleDiff(angles[i], exitAngle) <= half) return true;
      }
      return false;
    }

    /**
     * Verify active rotational edge sweep/flick across `targetAngle` for Side notes.
     * Supports Beatblock accessibility modes: 'default' | 'lenient' | 'automatic'.
     */
    didSideSweepThrough(targetAngle, reqDir = 0, windowSec = 0.16, nowTime = 0, minVel = 1.5, sideMode = 'default') {
      if (sideMode === 'automatic') {
        return this.coversAngle(targetAngle, 1.15);
      }

      const isLenient = sideMode === 'lenient';
      const effMinVel = isLenient ? 0.65 : minVel;
      const effReqDir = isLenient ? 0 : reqDir;
      const maxEdgeDist = this.widthRad * (isLenient ? 0.85 : 0.72);
      const count = clamp(this.paddleCount || 1, 1, 3);
      const step = TWO_PI / count;

      const matchesAnyPaddle = (primaryAngle) => {
        for (let k = 0; k < count; k++) {
          const a = k === 0 ? primaryAngle : OrbitalMath.normalizeAngle(primaryAngle + k * step);
          if (OrbitalMath.angleDiff(a, targetAngle) <= maxEdgeDist) return true;
        }
        return false;
      };

      const minDistFromAnyPaddle = (primaryAngle) => {
        let best = Math.PI;
        for (let k = 0; k < count; k++) {
          const a = k === 0 ? primaryAngle : OrbitalMath.normalizeAngle(primaryAngle + k * step);
          const d = OrbitalMath.angleDiff(a, targetAngle);
          if (d < best) best = d;
        }
        return best;
      };

      const tEnd = Number.isFinite(nowTime) ? nowTime : 0;
      const tStart = tEnd - Math.max(0.04, windowSec);

      // Authentic Beatblock edge-strike (default mode): must approach from outside the flat paddle center
      let sweptFromOutside = isLenient;
      if (!isLenient) {
        const flatCenterRad = this.widthRad * 0.24;
        for (let i = this.sweepHistory.length - 1; i >= 0; i--) {
          const h = this.sweepHistory[i];
          if (h.t < tStart - 0.08) break;
          if (minDistFromAnyPaddle(h.angle) > flatCenterRad) {
            sweptFromOutside = true;
            break;
          }
        }
        if (!sweptFromOutside && Math.abs(OrbitalMath.shortestDiff(this.prevAngle, this.angle)) >= 0.08) {
          if (Math.abs(this.angularVelocity) >= effMinVel) {
            sweptFromOutside = true;
          }
        }
        if (!sweptFromOutside) return false;
      }

      for (let i = this.sweepHistory.length - 1; i >= 0; i--) {
        const h = this.sweepHistory[i];
        if (h.t < tStart) break;
        const absVel = Math.abs(h.vel);
        if (absVel < effMinVel) continue;
        if (effReqDir && h.vel * effReqDir < effMinVel * 0.5) continue;
        if (matchesAnyPaddle(h.angle)) {
          return true;
        }
      }

      // Check current instantaneous frame as fallback when swept in 1 large step
      if (Math.abs(this.angularVelocity) >= effMinVel) {
        if (!effReqDir || this.angularVelocity * effReqDir > 0) {
          if (matchesAnyPaddle(this.angle)) {
            return true;
          }
        }
      }
      return false;
    }
  }

  /**
   * Normalizes legacy Orbital & Beatblock-native charts cleanly.
   */
  class OrbitalChartEngine {
    constructor(rawChart = {}, noteSpeed = 1.0) {
      this.raw = rawChart || {};
      this.noteSpeed = clamp(Number(noteSpeed) || 1.0, 0.5, 2.0);
      this.bpm = Math.max(40, Number(this.raw.bpm) || 120);
      this.beatOffset = Number(this.raw.beatOffset) || 0;
      this.duration = Math.max(5, Number(this.raw.duration) || 120);
      this.paddleArcDeg = Number(this.raw.paddleArcDeg) || 56;
      this.approachSec = clamp((Number(this.raw.approachSec) || 1.05) / clamp(this.noteSpeed, 0.75, 1.5), 0.45, 2.2);
      this.windows = {
        perfectPlusMs: Number(this.raw.perfectPlusMs) || DEFAULT_WINDOWS.perfectPlusMs,
        perfectMs: Number(this.raw.perfectMs) || DEFAULT_WINDOWS.perfectMs,
        goodMs: Number(this.raw.goodMs) || DEFAULT_WINDOWS.goodMs,
        missMs: Number(this.raw.missMs) || DEFAULT_WINDOWS.missMs
      };
      this.dualWindows = Array.isArray(this.raw.dualWindows) ? this.raw.dualWindows : [];
      this.paddleModifiers = Array.isArray(this.raw.paddleModifiers) && this.raw.paddleModifiers.length > 0
        ? this.raw.paddleModifiers
        : this.dualWindows.map(w => ({
          startTime: w.startTime,
          endTime: w.endTime,
          paddleCount: 2,
          arcDeg: null
        }));
      this.sectionChanges = Array.isArray(this.raw.sectionChanges) ? this.raw.sectionChanges : [];
      this.cameraEvents = Array.isArray(this.raw.cameraEvents) ? this.raw.cameraEvents : [];
      this.notes = this._normalizeNotes(this.raw.notes || []);
    }

    getPaddleModifierAt(songTime) {
      for (let i = 0; i < this.paddleModifiers.length; i++) {
        const m = this.paddleModifiers[i];
        if (songTime >= m.startTime && songTime <= m.endTime) {
          return {
            paddleCount: clamp(Math.round(Number(m.paddleCount) || 1), 1, 3),
            arcDeg: Number.isFinite(m.arcDeg) && m.arcDeg > 0 ? m.arcDeg : null
          };
        }
      }
      return { paddleCount: 1, arcDeg: null };
    }

    isDualActiveAt(songTime) {
      return this.getPaddleModifierAt(songTime).paddleCount >= 2;
    }

    getSectionIndexAt(songTime) {
      let idx = 0;
      for (let i = 0; i < this.sectionChanges.length; i++) {
        const sc = this.sectionChanges[i];
        if (songTime >= sc.time) idx = Number.isFinite(sc.sectionIdx) ? sc.sectionIdx : i;
        else break;
      }
      return idx;
    }

    getCameraAt(songTime) {
      for (let i = 0; i < this.cameraEvents.length; i++) {
        const ce = this.cameraEvents[i];
        if (songTime >= ce.startTime && songTime <= ce.endTime) {
          const span = Math.max(0.2, ce.endTime - ce.startTime);
          const p = clamp((songTime - ce.startTime) / span, 0, 1);
          const env = Math.sin(p * Math.PI);
          return {
            zoom: 1 + ((Number(ce.zoom) || 1) - 1) * env,
            panX: (Number(ce.panX) || 0) * env,
            panY: (Number(ce.panY) || 0) * env
          };
        }
      }
      return { zoom: 1, panX: 0, panY: 0 };
    }

    _mapType(rawType) {
      if (rawType === 'catch') return 'block';
      if (rawType === 'ribbon') return 'hold';
      if (rawType === 'click') return 'side';
      return ORBITAL_NOTE_TYPES.includes(rawType) ? rawType : 'block';
    }

    _normalizeNotes(list) {
      const out = [];
      for (let i = 0; i < list.length; i++) {
        const n = list[i];
        if (!n || !Number.isFinite(n.time)) continue;
        const type = this._mapType(n.type);
        const isRibbon = type === 'hold' || type === 'minehold';
        const angle = OrbitalMath.normalizeAngle(Number.isFinite(n.angle) ? n.angle : 0);

        let segments = null;
        if (isRibbon && Array.isArray(n.segments) && n.segments.length > 0) {
          segments = [];
          let curT = n.time;
          let curA = angle;
          for (let s = 0; s < n.segments.length; s++) {
            const seg = n.segments[s];
            const sStart = Number.isFinite(seg.startTime) ? seg.startTime : curT;
            const sEnd = Math.max(sStart + 0.06, Number.isFinite(seg.endTime) ? seg.endTime : sStart + 0.35);
            const sStartA = Number.isFinite(seg.startAngle) ? OrbitalMath.normalizeAngle(seg.startAngle) : curA;
            const sDelta = Number.isFinite(seg.angleDelta)
              ? seg.angleDelta
              : (Number.isFinite(seg.endAngle) ? OrbitalMath.shortestDiff(sStartA, seg.endAngle) : 0);
            segments.push({
              startTime: sStart,
              endTime: sEnd,
              startAngle: sStartA,
              angleDelta: sDelta,
              endAngle: OrbitalMath.sampleSweepAngle(sStartA, sDelta, 1)
            });
            curT = sEnd;
            curA = OrbitalMath.sampleSweepAngle(sStartA, sDelta, 1);
          }
        }

        let bounces = null;
        if (type === 'bounce') {
          if (Array.isArray(n.bounces) && n.bounces.length > 0) {
            bounces = [];
            let prevT = n.time;
            for (let b = 0; b < n.bounces.length; b++) {
              const bd = n.bounces[b];
              const bt = Math.max(prevT + 0.22, Number(bd.time) || prevT + 0.45);
              const ba = OrbitalMath.normalizeAngle(Number.isFinite(bd.angle) ? bd.angle : angle);
              bounces.push({ time: bt, angle: ba });
              prevT = bt;
            }
          } else {
            const rT = Math.max(n.time + 0.25, Number(n.reboundTime) || n.time + 0.5);
            const rA = OrbitalMath.normalizeAngle(Number.isFinite(n.reboundAngle) ? n.reboundAngle : angle);
            bounces = [{ time: rT, angle: rA }];
          }
        }

        const endTime = isRibbon
          ? (segments ? segments[segments.length - 1].endTime : Math.max(n.time + 0.12, Number(n.endTime) || n.time + 0.45))
          : (type === 'bounce' ? bounces[bounces.length - 1].time : n.time);
        const rawEndAngle = Number.isFinite(n.endAngle) ? n.endAngle : angle;
        const angleDelta = isRibbon
          ? (segments
            ? segments.reduce((sum, seg) => sum + seg.angleDelta, 0)
            : (Number.isFinite(n.angleDelta) ? n.angleDelta : OrbitalMath.shortestDiff(angle, rawEndAngle)))
          : 0;
        const endAngle = isRibbon
          ? (segments ? segments[segments.length - 1].endAngle : OrbitalMath.sampleSweepAngle(angle, angleDelta, 1))
          : angle;
        const reboundTime = type === 'bounce' ? bounces[0].time : n.time;
        const reboundAngle = type === 'bounce' ? bounces[0].angle : angle;
        const dir = Number.isFinite(n.direction)
          ? (n.direction >= 0 ? (n.direction === 0 ? 1 : 1) : -1)
          : (i % 2 === 0 ? 1 : -1);

        out.push({
          id: Number.isFinite(n.id) ? n.id : (i + 1),
          type,
          time: n.time,
          endTime,
          reboundTime,
          angle,
          endAngle,
          angleDelta,
          segments,
          reboundAngle,
          bounces,
          exitAngle: type === 'inverse' ? OrbitalMath.oppositeAngle(angle) : angle,
          direction: type === 'side' ? dir : 0,
          band: n.band || 'low',
          pinwheel: Boolean(n.pinwheel),
          expectedTicks: type === 'hold' ? Math.max(1, Math.floor((endTime - n.time) / 0.115)) : 0
        });
      }
      out.sort((a, b) => (a.time - b.time) || (a.id - b.id));
      return out;
    }

    cloneForRun() {
      return this.notes.map(n => ({
        ...n,
        judged: false,
        hit: false,
        dodged: false,
        bounceStage: 0,
        hitTicks: 0,
        lastTickTime: -1,
        lastHitTime: -10,
        judgment: null
      }));
    }
  }

  /**
   * Scoring, HP/Shield survival, Manual/Auto Overdrive, and Timing Telemetry Engine.
   */
  class OrbitalJudgmentEngine {
    constructor(opts = {}) {
      this.windows = {
        perfectPlusMs: Number(opts.perfectPlusMs) || DEFAULT_WINDOWS.perfectPlusMs,
        perfectMs: Number(opts.perfectMs) || DEFAULT_WINDOWS.perfectMs,
        goodMs: Number(opts.goodMs) || DEFAULT_WINDOWS.goodMs,
        missMs: Number(opts.missMs) || DEFAULT_WINDOWS.missMs
      };
      this.noFail = Boolean(opts.noFail);
      this.maxHp = Number(opts.maxHp) || 250;
      this.reset();
    }

    reset() {
      this.judgedIds = new Set();
      this.score = 0;
      this.combo = 0;
      this.maxCombo = 0;
      this.perfect = 0;
      this.good = 0;
      this.miss = 0;
      this.minesDodged = 0;
      this.minesHit = 0;
      this.hp = this.maxHp;
      this.overdrive = 0;
      this.overdriveReady = false;
      this.overdriveReadyTimer = 0;
      this.overdriveActive = false;
      this.overdriveTimeLeft = 0;
      this.failed = false;
      this.isFullCombo = true;
      this.lastMilestone = 0;
      this.lastTimingErrorMs = null;
      this.timingSamples = [];
    }

    classifyTiming(absDtMs) {
      if (absDtMs <= this.windows.perfectPlusMs) return 'PERFECT+';
      if (absDtMs <= this.windows.perfectMs) return 'PERFECT';
      if (absDtMs <= this.windows.goodMs) return 'GOOD';
      return 'MISS';
    }

    _addOverdrive(amount) {
      if (this.overdriveActive || this.overdriveReady) return false;
      this.overdrive = Math.min(100, this.overdrive + amount);
      if (this.overdrive >= 100) {
        this.overdrive = 100;
        this.overdriveReady = true;
        this.overdriveReadyTimer = 0;
        return true;
      }
      return false;
    }

    /** Manually trigger Aurora Overdrive x2 (Right-Click / Shift). Returns true if activated. */
    activateOverdrive() {
      if (!this.overdriveReady || this.overdriveActive || this.failed) return false;
      this.overdriveReady = false;
      this.overdriveReadyTimer = 0;
      this.overdriveActive = true;
      this.overdriveTimeLeft = 8.5;
      this.hp = Math.min(this.maxHp, this.hp + 18);
      return true;
    }

    /** Advance Overdrive active countdown or 3.5s ready auto-fallback. */
    updateOverdrive(dtSec) {
      if (this.overdriveReady && !this.overdriveActive) {
        this.overdriveReadyTimer += dtSec;
        if (this.overdriveReadyTimer >= 3.5) {
          this.activateOverdrive();
          return 'auto-activated';
        }
      }
      if (this.overdriveActive) {
        this.overdriveTimeLeft -= dtSec;
        this.overdrive = Math.max(0, (this.overdriveTimeLeft / 8.5) * 100);
        if (this.overdriveTimeLeft <= 0) {
          this.overdriveActive = false;
          this.overdriveTimeLeft = 0;
          this.overdrive = 0;
          return 'expired';
        }
      }
      return null;
    }

    recordHit(note, label, meta = {}) {
      if (!note || note.judged || this.judgedIds.has(note.id)) return null;
      this.judgedIds.add(note.id);
      note.judged = true;
      note.hit = true;
      note.judgment = label;

      this.combo += 1;
      if (this.combo > this.maxCombo) this.maxCombo = this.combo;

      let basePts = meta.basePts || 300;
      let justReadyOd = false;
      if (label === 'PERFECT+' || label === 'PERFECT') {
        this.perfect += 1;
        justReadyOd = this._addOverdrive(label === 'PERFECT+' ? 5.2 : 4.2);
        this.hp = Math.min(this.maxHp, this.hp + 2.5);
        if (label === 'PERFECT+' && !meta.basePts) basePts = 330;
      } else {
        this.good += 1;
        justReadyOd = this._addOverdrive(2.2);
        this.hp = Math.min(this.maxHp, this.hp + 1.0);
        if (!meta.basePts) basePts = 160;
      }

      const overMult = this.overdriveActive ? 2 : 1;
      const comboMult = 1 + Math.min(1.0, Math.floor(this.combo / 14) * 0.1);
      this.score += Math.round(basePts * comboMult * overMult);

      if (Number.isFinite(meta.dtMs)) {
        this.lastTimingErrorMs = Math.round(meta.dtMs);
        this.timingSamples.push(this.lastTimingErrorMs);
      }

      let milestoneLabel = null;
      if (this.combo > 0 && this.combo !== this.lastMilestone &&
          (this.combo === 25 || this.combo === 50 || this.combo % 50 === 0)) {
        this.lastMilestone = this.combo;
        milestoneLabel = this.combo >= 100
          ? `${this.combo} COMBO • BEATBLOCK MASTER!`
          : `${this.combo} COMBO • IN THE FLOW!`;
      }

      return {
        kind: 'hit',
        tier: label,
        noteId: note.id,
        noteType: note.type,
        angle: Number.isFinite(meta.angle) ? meta.angle : note.angle,
        dtMs: Number.isFinite(meta.dtMs) ? Math.round(meta.dtMs) : 0,
        subTag: meta.subTag || '',
        recoil: Number(meta.recoil) || 6.5,
        recoilMode: meta.recoilMode || 'front',
        justReadyOd,
        milestoneLabel
      };
    }

    /** Record an intermediate impact of a 2-hit or 3-hit Bounce note without finalizing its id. */
    recordBounceFirstHit(note, label, meta = {}) {
      const stageIdx = Number.isFinite(meta.stageIndex) ? meta.stageIndex : note.bounceStage;
      const totalRebounds = Array.isArray(note?.bounces) ? note.bounces.length : 1;
      if (!note || note.judged || stageIdx >= totalRebounds || this.judgedIds.has(note.id)) return null;
      this.combo += 1;
      if (this.combo > this.maxCombo) this.maxCombo = this.combo;

      let basePts = 220;
      let justReadyOd = false;
      if (label === 'PERFECT+' || label === 'PERFECT') {
        this.perfect += 1;
        justReadyOd = this._addOverdrive(3.6);
        this.hp = Math.min(this.maxHp, this.hp + 2.0);
        if (label === 'PERFECT+') basePts = 250;
      } else {
        this.good += 1;
        justReadyOd = this._addOverdrive(1.8);
        basePts = 130;
      }

      const overMult = this.overdriveActive ? 2 : 1;
      const comboMult = 1 + Math.min(1.0, Math.floor(this.combo / 14) * 0.1);
      this.score += Math.round(basePts * comboMult * overMult);

      if (Number.isFinite(meta.dtMs)) {
        this.lastTimingErrorMs = Math.round(meta.dtMs);
        this.timingSamples.push(this.lastTimingErrorMs);
      }

      const nextStage = stageIdx + 1;
      const nextAngle = Number.isFinite(meta.nextAngle) ? meta.nextAngle : note.reboundAngle;
      return {
        kind: 'bounce-rebound',
        tier: label,
        noteId: note.id,
        noteType: 'bounce',
        bounceStage: nextStage,
        angle: Number.isFinite(meta.angle) ? meta.angle : note.angle,
        reboundAngle: nextAngle,
        nextAngle,
        dtMs: Number.isFinite(meta.dtMs) ? Math.round(meta.dtMs) : 0,
        subTag: nextStage === 1 ? 'BOUNCE!' : `BOUNCE ${nextStage + 1}!`,
        recoil: 8.0,
        recoilMode: 'front',
        justReadyOd
      };
    }

    recordHoldTick(points = 85) {
      this.combo += 1;
      if (this.combo > this.maxCombo) this.maxCombo = this.combo;
      this._addOverdrive(1.25);
      this.score += Math.round(points * (this.overdriveActive ? 2 : 1));
    }

    recordMiss(note, meta = {}) {
      if (!note || note.judged || this.judgedIds.has(note.id)) return null;
      this.judgedIds.add(note.id);
      note.judged = true;
      note.hit = false;
      note.judgment = 'MISS';

      this.combo = 0;
      this.lastMilestone = 0;
      this.miss += 1;
      this.isFullCombo = false;
      this.hp = Math.max(0, this.hp - 16);
      if (this.hp <= 0 && !this.noFail) {
        this.failed = true;
      }

      return {
        kind: 'miss',
        tier: 'MISS',
        noteId: note.id,
        noteType: note.type,
        angle: Number.isFinite(meta.angle) ? meta.angle : note.angle,
        subTag: meta.subTag || ''
      };
    }

    recordMineHit(note) {
      if (!note || note.judged || this.judgedIds.has(note.id)) return null;
      this.judgedIds.add(note.id);
      note.judged = true;
      note.hit = false;
      note.judgment = 'MINE';

      this.combo = 0;
      this.lastMilestone = 0;
      this.miss += 1;
      this.minesHit += 1;
      this.isFullCombo = false;
      this.hp = Math.max(0, this.hp - 24);
      if (this.hp <= 0 && !this.noFail) {
        this.failed = true;
      }

      return {
        kind: 'mine-hit',
        tier: 'BOOM!',
        noteId: note.id,
        noteType: 'mine',
        angle: note.angle,
        subTag: 'KENA RANJAU'
      };
    }

    recordMineDodge(note) {
      if (!note || note.judged || this.judgedIds.has(note.id)) return null;
      this.judgedIds.add(note.id);
      note.judged = true;
      note.dodged = true;
      note.judgment = 'DODGED';

      this.minesDodged += 1;
      this.score += 50 * (this.overdriveActive ? 2 : 1);
      return {
        kind: 'mine-dodge',
        tier: 'DODGE',
        noteId: note.id,
        noteType: 'mine',
        angle: note.angle
      };
    }

    getAccuracy() {
      const total = this.perfect + this.good + this.miss;
      if (total === 0) return 100;
      return Math.round(((this.perfect + this.good * 0.5) / total) * 1000) / 10;
    }

    getTimingStats() {
      let earlyCount = 0;
      let perfectCount = 0;
      let lateCount = 0;
      let sum = 0;
      const perfWin = this.windows.perfectMs;
      for (const dt of this.timingSamples) {
        sum += dt;
        if (Math.abs(dt) <= perfWin) perfectCount++;
        else if (dt < 0) earlyCount++;
        else lateCount++;
      }
      const total = this.timingSamples.length;
      return {
        total,
        earlyCount,
        perfectCount,
        lateCount,
        avgOffsetMs: total > 0 ? Math.round(sum / total) : 0
      };
    }

    getResultSummary() {
      return {
        mode: 'orbital',
        score: this.score,
        maxCombo: this.maxCombo,
        accuracy: this.getAccuracy(),
        perfect: this.perfect,
        good: this.good,
        miss: this.miss,
        minesDodged: this.minesDodged,
        minesHit: this.minesHit,
        isFullCombo: this.isFullCombo && this.miss === 0 && (this.perfect + this.good > 0),
        hp: Math.round(this.hp),
        maxHp: this.maxHp,
        timingStats: this.getTimingStats(),
        cleared: !this.failed,
        failed: this.failed
      };
    }
  }

  /**
   * Evaluates Block, Hold, Inverse, Side, Mine, and Wave interactions cleanly.
   */
  class OrbitalNoteProcessor {
    constructor(chartEngine, opts = {}) {
      this.chart = chartEngine;
      this.sideMode = ['default', 'lenient', 'automatic'].includes(opts.sideMode) ? opts.sideMode : 'default';
    }

    /** Handle explicit click / Space / Z / X slam input (Wave + Side backup). */
    handleActionInput(songTime, paddle, judgment) {
      const events = [];
      const windows = judgment.windows;
      const missSec = windows.missMs / 1000;
      const goodSec = windows.goodMs / 1000;

      // 1. Priority: Closing 360 Wave
      let waveHit = null;
      let waveAbs = missSec;
      for (const n of this.notesRef || []) {
        if (n.judged || n.type !== 'wave') continue;
        const dt = n.time - songTime;
        if (dt < -missSec) continue;
        if (dt > missSec) break;
        if (Math.abs(dt) < waveAbs) {
          waveAbs = Math.abs(dt);
          waveHit = n;
        }
      }

      if (waveHit) {
        const errMs = (songTime - waveHit.time) * 1000;
        const tier = judgment.classifyTiming(Math.abs(errMs));
        if (tier === 'MISS') {
          const missEv = judgment.recordMiss(waveHit, { angle: paddle.angle });
          if (missEv) events.push(missEv);
        } else {
          paddle.triggerRecoil(11, paddle.angle, 'front');
          const subTag = tier === 'GOOD' ? (errMs < 0 ? 'EARLY' : 'LATE') : '';
          const hitEv = judgment.recordHit(waveHit, tier, {
            basePts: 620,
            angle: paddle.angle,
            dtMs: errMs,
            subTag,
            recoil: 11,
            recoilMode: 'front'
          });
          if (hitEv) events.push(hitEv);
        }
        return events;
      }

      // 2. Click-slam backup for directional Side notes when paddle edges aim near target
      let bestSide = null;
      let bestAbs = missSec;
      for (const n of this.notesRef || []) {
        if (n.judged || n.type !== 'side') continue;
        const dt = n.time - songTime;
        if (dt < -missSec) continue;
        if (dt > goodSec) break;
        if (OrbitalMath.angleDiff(paddle.angle, n.angle) <= paddle.widthRad * 0.72 && Math.abs(dt) < bestAbs) {
          bestAbs = Math.abs(dt);
          bestSide = n;
        }
      }

      if (bestSide) {
        const errMs = (songTime - bestSide.time) * 1000;
        const tier = judgment.classifyTiming(Math.abs(errMs));
        if (tier !== 'MISS') {
          paddle.triggerRecoil(8.5, bestSide.angle, 'side');
          const hitEv = judgment.recordHit(bestSide, tier, {
            basePts: 460,
            angle: bestSide.angle,
            dtMs: errMs,
            subTag: 'SIDE!',
            recoil: 8.5,
            recoilMode: 'side'
          });
          if (hitEv) events.push(hitEv);
        }
      }

      return events;
    }

    /** Per-frame deterministic evaluation of all Beatblock note types. */
    update(notes, songTime, dtSec, paddle, judgment) {
      this.notesRef = notes;
      if (this.chart && typeof this.chart.getPaddleModifierAt === 'function') {
        const mod = this.chart.getPaddleModifierAt(songTime);
        paddle.setModifier(mod.paddleCount, mod.arcDeg, dtSec);
      } else if (this.chart && typeof this.chart.isDualActiveAt === 'function') {
        paddle.dualActive = this.chart.isDualActiveAt(songTime);
      }
      const events = [];
      const windows = judgment.windows;
      const goodSec = windows.goodMs / 1000;
      const missSec = windows.missMs / 1000;

      for (let i = 0; i < notes.length; i++) {
        const n = notes[i];
        if (n.judged) continue;

        if (n.type === 'bounce') {
          const bounceList = Array.isArray(n.bounces) && n.bounces.length > 0
            ? n.bounces
            : [{ time: n.reboundTime, angle: n.reboundAngle }];
          const totalStages = 1 + bounceList.length;
          const stage = n.bounceStage;
          if (stage < totalStages) {
            const targetTime = stage === 0 ? n.time : bounceList[stage - 1].time;
            const targetAngle = stage === 0 ? n.angle : bounceList[stage - 1].angle;
            const hitScale = stage === 0 ? 1.12 : 1.14;
            const leadTol = stage === 0 ? 0.006 : 0.008;

            if (songTime >= targetTime - leadTol && songTime <= targetTime + goodSec && paddle.coversAngle(targetAngle, hitScale)) {
              const errSec = songTime - targetTime;
              const tier = judgment.classifyTiming(Math.abs(errSec * 1000));
              if (stage < totalStages - 1) {
                const nextLanding = bounceList[stage];
                paddle.triggerRecoil(8.0, targetAngle, 'front');
                const ev = judgment.recordBounceFirstHit(n, tier, {
                  stageIndex: stage,
                  angle: targetAngle,
                  nextAngle: nextLanding.angle,
                  dtMs: errSec * 1000
                });
                n.bounceStage = stage + 1;
                n.hit = true;
                if (ev) events.push(ev);
              } else {
                paddle.triggerRecoil(9.0, targetAngle, 'front');
                n.bounceStage = totalStages;
                const ev = judgment.recordHit(n, tier, {
                  basePts: totalStages >= 3 ? 420 : 380,
                  angle: targetAngle,
                  dtMs: errSec * 1000,
                  subTag: totalStages >= 3 ? 'BOUNCE x3!' : 'BOUNCE x2!',
                  recoil: 9.0,
                  recoilMode: 'front'
                });
                if (ev) events.push(ev);
              }
              continue;
            }
            if (songTime > targetTime + goodSec) {
              n.bounceStage = totalStages;
              const ev = judgment.recordMiss(n, {
                angle: targetAngle,
                subTag: stage === 0 ? 'MISS BOUNCE' : 'MISS REBOUND'
              });
              if (ev) events.push(ev);
            }
          }
          continue;
        }

        if (n.type === 'block') {
          if (songTime >= n.time - 0.005 && songTime <= n.time + goodSec && paddle.coversAngle(n.angle, 1.08)) {
            const errSec = songTime - n.time;
            const errMs = errSec * 1000;
            const diff = OrbitalMath.angleDiff(paddle.angle, n.angle);
            let tier = judgment.classifyTiming(Math.abs(errMs));
            if (tier === 'PERFECT+' && diff > paddle.widthRad * 0.30) tier = 'PERFECT';
            const subTag = tier === 'GOOD' ? (errSec < 0 ? 'EARLY' : 'LATE') : '';
            paddle.triggerRecoil(6.5, n.angle, 'front');
            const ev = judgment.recordHit(n, tier, {
              angle: n.angle,
              dtMs: errMs,
              subTag,
              recoil: 6.5,
              recoilMode: 'front'
            });
            if (ev) events.push(ev);
            continue;
          }
          if (songTime > n.time + goodSec) {
            const ev = judgment.recordMiss(n, { angle: n.angle });
            if (ev) events.push(ev);
          }
          continue;
        }

        if (n.type === 'inverse') {
          // Passes through center and impacts the BACK of the paddle at oppositeAngle(n.angle)
          if (songTime >= n.time - 0.015 && songTime <= n.time + goodSec && paddle.coversInverseBack(n.angle, 1.12)) {
            const errSec = songTime - n.time;
            const errMs = errSec * 1000;
            const tier = judgment.classifyTiming(Math.abs(errMs));
            const subTag = tier === 'GOOD' ? (errSec < 0 ? 'EARLY' : 'LATE') : 'INVERSE!';
            paddle.triggerRecoil(7.8, n.exitAngle, 'back');
            const ev = judgment.recordHit(n, tier, {
              basePts: 380,
              angle: n.exitAngle,
              dtMs: errMs,
              subTag,
              recoil: 7.8,
              recoilMode: 'back'
            });
            if (ev) events.push(ev);
            continue;
          }
          if (songTime > n.time + goodSec) {
            const ev = judgment.recordMiss(n, { angle: n.exitAngle, subTag: 'MISS INV' });
            if (ev) events.push(ev);
          }
          continue;
        }

        if (n.type === 'side') {
          // Must actively sweep paddle edge through targetAngle within timing window (or match accessibility mode)
          if (songTime >= n.time - goodSec && songTime <= n.time + goodSec) {
            if (paddle.didSideSweepThrough(n.angle, n.direction, 0.16, songTime, 1.5, this.sideMode)) {
              const errMs = (songTime - n.time) * 1000;
              const tier = judgment.classifyTiming(Math.abs(errMs));
              const finalTier = tier === 'MISS' ? 'GOOD' : tier;
              paddle.triggerRecoil(8.5, n.angle, 'side');
              const ev = judgment.recordHit(n, finalTier, {
                basePts: 440,
                angle: n.angle,
                dtMs: errMs,
                subTag: 'SIDE!',
                recoil: 8.5,
                recoilMode: 'side'
              });
              if (ev) events.push(ev);
              continue;
            }
          }
          if (songTime > n.time + goodSec) {
            const ev = judgment.recordMiss(n, { angle: n.angle, subTag: 'MISS SIDE' });
            if (ev) events.push(ev);
          }
          continue;
        }

        if (n.type === 'mine') {
          // Tight fair collision hitbox around orbit crossing
          if (Math.abs(songTime - n.time) <= 0.042 && paddle.coversAngle(n.angle, 0.80)) {
            paddle.triggerRecoil(12, n.angle, 'front');
            const ev = judgment.recordMineHit(n);
            if (ev) events.push(ev);
            continue;
          }
          if (songTime > n.time + 0.055) {
            const ev = judgment.recordMineDodge(n);
            if (ev) events.push(ev);
          }
          continue;
        }

        if (n.type === 'minehold') {
          const endAng = OrbitalMath.sampleRibbonAngle(n, n.endTime);
          if (songTime >= n.time && songTime <= n.endTime) {
            const curAng = OrbitalMath.sampleRibbonAngle(n, songTime);
            if (!n.hit && paddle.coversAngle(curAng, 0.72)) {
              n.hit = true;
              n.lastHitTime = songTime;
              paddle.triggerRecoil(12, curAng, 'front');
              const ev = judgment.recordMineHit(n);
              if (ev) {
                ev.angle = curAng;
                ev.noteType = 'minehold';
                events.push(ev);
              }
            }
          } else if (songTime > n.endTime && !n.judged) {
            const ev = judgment.recordMineDodge(n);
            if (ev) {
              ev.angle = endAng;
              ev.noteType = 'minehold';
              events.push(ev);
            }
          }
          continue;
        }

        if (n.type === 'hold') {
          const endAng = OrbitalMath.sampleRibbonAngle(n, n.endTime);
          if (songTime >= n.time && songTime <= n.endTime) {
            const curAng = OrbitalMath.sampleRibbonAngle(n, songTime);
            if (paddle.coversAngle(curAng, 1.18)) {
              n.hit = true;
              if (songTime - n.lastTickTime >= 0.115) {
                n.lastTickTime = songTime;
                n.hitTicks += 1;
                judgment.recordHoldTick(85);
                events.push({
                  kind: 'hold-tick',
                  noteId: n.id,
                  noteType: 'hold',
                  angle: curAng
                });
              }
            }
          } else if (songTime > n.endTime) {
            const ratio = n.hitTicks / Math.max(1, n.expectedTicks);
            if (ratio >= 0.82) {
              paddle.triggerRecoil(5.5, endAng, 'front');
              const ev = judgment.recordHit(n, 'PERFECT+', { basePts: 280, angle: endAng, recoil: 5.5 });
              if (ev) events.push(ev);
            } else if (ratio >= 0.65) {
              paddle.triggerRecoil(5.0, endAng, 'front');
              const ev = judgment.recordHit(n, 'PERFECT', { basePts: 250, angle: endAng, recoil: 5.0 });
              if (ev) events.push(ev);
            } else if (ratio >= 0.35) {
              const ev = judgment.recordHit(n, 'GOOD', { basePts: 140, angle: endAng, recoil: 3.5 });
              if (ev) events.push(ev);
            } else {
              const ev = judgment.recordMiss(n, { angle: endAng });
              if (ev) events.push(ev);
            }
          }
          continue;
        }

        if (n.type === 'wave' && songTime > n.time + missSec) {
          const ev = judgment.recordMiss(n, { angle: paddle.angle });
          if (ev) events.push(ev);
        }
      }

      return events;
    }
  }

  return {
    TWO_PI,
    DEG2RAD,
    RAD2DEG,
    ORBITAL_NOTE_TYPES,
    BEATBLOCK_THEMES,
    DEFAULT_WINDOWS,
    clamp,
    pickTheme,
    getSectionTheme,
    OrbitalMath,
    PaddlePhysics,
    OrbitalChartEngine,
    OrbitalJudgmentEngine,
    OrbitalNoteProcessor
  };
}));

