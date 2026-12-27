/**
 * AuraBeat DSP Beat Analyzer & Auto-Chart Generator v2
 * Uses Log-Compressed 4-Band Spectral Flux, 3-point parabolic onset interpolation,
 * BPM octave normalization, beat-grid phase alignment, and true Easy/Medium/Hard quantization.
 */
(function (global) {
  'use strict';

  const CACHE_INDEX_KEY = 'aurabeat_charts_index_v13';
  const CACHE_PREFIX = 'aurabeat_chart_v13_';
  const MAX_CACHED_CHARTS = 40;

  const DIFFICULTY_PRESETS = {
    easy: {
      subdiv: 1,
      minGapFloor: 0.40,
      beatGapRatio: 0.90,
      thresholdMult: 1.05,
      maxNPS: 2.2,
      paddleArcDeg: 64,
      approachSec: 1.35,
      maxAngleStepDeg: 42,
      perfectMs: 75,
      goodMs: 140,
      allowSlider: true,
      allowClickAccent: false,
      allowDouble: false,
      allowClimax: false
    },
    medium: {
      subdiv: 0.5,
      minGapFloor: 0.21,
      beatGapRatio: 0.45,
      thresholdMult: 1.15,
      maxNPS: 4.6,
      paddleArcDeg: 50,
      approachSec: 1.05,
      maxAngleStepDeg: 78,
      perfectMs: 55,
      goodMs: 110,
      allowSlider: true,
      allowClickAccent: true,
      allowDouble: true,
      allowClimax: true
    },
    hard: {
      subdiv: 0.25,
      minGapFloor: 0.115,
      beatGapRatio: 0.23,
      thresholdMult: 0.82,
      maxNPS: 8.2,
      paddleArcDeg: 40,
      approachSec: 0.85,
      maxAngleStepDeg: 122,
      perfectMs: 42,
      goodMs: 90,
      allowSlider: true,
      allowClickAccent: true,
      allowDouble: true,
      allowClimax: true
    }
  };

  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  class BeatAnalyzer {
    constructor() {
      this.fftSize = 1024;
      this.hopSize = 512;
      this.hannWindow = this._buildHannWindow(this.fftSize);
      this.bitRev = this._buildBitReversal(this.fftSize);
      this.twiddles = this._buildTwiddles(this.fftSize);
    }

    _buildHannWindow(N) {
      const w = new Float32Array(N);
      for (let i = 0; i < N; i++) {
        w[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (N - 1)));
      }
      return w;
    }

    _buildBitReversal(N) {
      const bits = Math.round(Math.log2(N));
      const rev = new Uint16Array(N);
      for (let i = 0; i < N; i++) {
        let x = i;
        let r = 0;
        for (let b = 0; b < bits; b++) {
          r = (r << 1) | (x & 1);
          x >>= 1;
        }
        rev[i] = r;
      }
      return rev;
    }

    _buildTwiddles(N) {
      const stages = [];
      for (let size = 2; size <= N; size <<= 1) {
        const half = size >> 1;
        const cos = new Float32Array(half);
        const sin = new Float32Array(half);
        const step = (-2 * Math.PI) / size;
        for (let k = 0; k < half; k++) {
          cos[k] = Math.cos(step * k);
          sin[k] = Math.sin(step * k);
        }
        stages.push({ size, half, cos, sin });
      }
      return stages;
    }

    _fftMagnitude(frame, real, imag, mag) {
      const N = this.fftSize;
      const bitRev = this.bitRev;
      for (let i = 0; i < N; i++) {
        real[i] = frame[bitRev[i]];
        imag[i] = 0;
      }

      for (let s = 0; s < this.twiddles.length; s++) {
        const { size, half, cos, sin } = this.twiddles[s];
        for (let start = 0; start < N; start += size) {
          for (let k = 0; k < half; k++) {
            const evenIdx = start + k;
            const oddIdx = evenIdx + half;
            const tr = cos[k] * real[oddIdx] - sin[k] * imag[oddIdx];
            const ti = sin[k] * real[oddIdx] + cos[k] * imag[oddIdx];
            real[oddIdx] = real[evenIdx] - tr;
            imag[oddIdx] = imag[evenIdx] - ti;
            real[evenIdx] += tr;
            imag[evenIdx] += ti;
          }
        }
      }

      const halfBins = N >> 1;
      for (let i = 0; i < halfBins; i++) {
        mag[i] = Math.hypot(real[i], imag[i]);
      }
    }

    _mixToMono(audioBuffer) {
      const len = audioBuffer.length;
      const chCount = audioBuffer.numberOfChannels;
      if (chCount === 1) return audioBuffer.getChannelData(0);

      const mono = new Float32Array(len);
      const ch0 = audioBuffer.getChannelData(0);
      const ch1 = audioBuffer.getChannelData(1);
      for (let i = 0; i < len; i++) {
        mono[i] = 0.5 * (ch0[i] + ch1[i]);
      }
      return mono;
    }

    /**
     * Extract log-compressed 4-band spectral flux, BPM, and aligned beat phase.
     */
    analyzeAudioBuffer(audioBuffer) {
      const sampleRate = audioBuffer.sampleRate || 44100;
      const duration = audioBuffer.duration || (audioBuffer.length / sampleRate);
      const mono = this._mixToMono(audioBuffer);
      const N = this.fftSize;
      const hop = this.hopSize;
      const numFrames = Math.max(1, Math.floor((mono.length - N) / hop) + 1);

      const binHz = sampleRate / N;
      const b40 = Math.max(1, Math.floor(40 / binHz));
      const b160 = Math.max(b40 + 1, Math.floor(160 / binHz));
      const b700 = Math.max(b160 + 1, Math.floor(700 / binHz));
      const b3000 = Math.max(b700 + 1, Math.floor(3000 / binHz));
      const b12000 = Math.min((N >> 1) - 1, Math.floor(12000 / binHz));

      const subBass = new Float32Array(numFrames);
      const lowMid = new Float32Array(numFrames);
      const midVocal = new Float32Array(numFrames);
      const highAir = new Float32Array(numFrames);
      const totalFlux = new Float32Array(numFrames);
      const energy = new Float32Array(numFrames);

      const frame = new Float32Array(N);
      const real = new Float32Array(N);
      const imag = new Float32Array(N);
      const mag = new Float32Array(N >> 1);
      const prevLog = new Float32Array(N >> 1);
      const win = this.hannWindow;

      const subCount = Math.max(1, b160 - b40 + 1);
      const lowMidCount = Math.max(1, b700 - b160);
      const midCount = Math.max(1, b3000 - b700);
      const highCount = Math.max(1, b12000 - b3000);

      for (let f = 0; f < numFrames; f++) {
        const offset = f * hop;
        let sqSum = 0;
        for (let i = 0; i < N; i++) {
          const sample = mono[offset + i] || 0;
          sqSum += sample * sample;
          frame[i] = sample * win[i];
        }
        energy[f] = Math.sqrt(sqSum / N);

        this._fftMagnitude(frame, real, imag, mag);

        let fSub = 0;
        let fLowMid = 0;
        let fMid = 0;
        let fHigh = 0;
        for (let b = b40; b <= b12000; b++) {
          const lm = Math.log(1 + 10 * mag[b]);
          const diff = lm - prevLog[b];
          if (diff > 0) {
            if (b <= b160) fSub += diff;
            else if (b <= b700) fLowMid += diff;
            else if (b <= b3000) fMid += diff;
            else fHigh += diff;
          }
          prevLog[b] = lm;
        }

        // Normalize per-band flux by sqrt(binCount) so bass (few bins) and treble (many bins) balance fairly
        const nSub = fSub / Math.sqrt(subCount);
        const nLowMid = fLowMid / Math.sqrt(lowMidCount);
        const nMid = fMid / Math.sqrt(midCount);
        const nHigh = fHigh / Math.sqrt(highCount);

        subBass[f] = nSub;
        lowMid[f] = nLowMid;
        midVocal[f] = nMid;
        highAir[f] = nHigh;
        totalFlux[f] = nSub * 1.35 + nLowMid * 1.15 + nMid * 1.0 + nHigh * 0.85;
      }

      const fps = sampleRate / hop;
      const halfFrameSec = (N * 0.5) / sampleRate;
      const bpm = this._estimateBpm(totalFlux, fps);
      const beatPeriod = 60 / bpm;
      const beatOffset = this._estimateBeatOffset(subBass, lowMid, totalFlux, fps, halfFrameSec, beatPeriod);

      return {
        sampleRate,
        duration,
        fps,
        hop,
        halfFrameSec,
        numFrames,
        bpm,
        beatPeriod,
        beatOffset,
        subBass,
        lowMid,
        midVocal,
        highAir,
        totalFlux,
        energy
      };
    }

    _estimateBpm(flux, fps) {
      const len = flux.length;
      if (len < Math.floor(fps * 5)) return 120;

      const maxSamples = Math.min(len, Math.floor(fps * 60));
      const startFrame = Math.floor((len - maxSamples) / 2);

      let mean = 0;
      for (let i = 0; i < maxSamples; i++) mean += flux[startFrame + i];
      mean /= maxSamples;

      const minLag = Math.max(2, Math.floor((60 / 190) * fps));
      const maxLag = Math.min(maxSamples >> 1, Math.ceil((60 / 75) * fps));

      let bestLag = Math.round((60 / 120) * fps);
      let bestCorr = -Infinity;

      for (let lag = minLag; lag <= maxLag; lag++) {
        let corr = 0;
        const limit = maxSamples - lag;
        for (let i = 0; i < limit; i++) {
          corr += (flux[startFrame + i] - mean) * (flux[startFrame + i + lag] - mean);
        }
        // Check harmonic half-lag reinforcement for stronger octave confidence
        const doubleLag = lag * 2;
        if (doubleLag < maxSamples >> 1) {
          let corr2 = 0;
          const lim2 = maxSamples - doubleLag;
          for (let i = 0; i < lim2; i++) {
            corr2 += (flux[startFrame + i] - mean) * (flux[startFrame + i + doubleLag] - mean);
          }
          corr += corr2 * 0.35;
        }

        const candBpm = (60 * fps) / lag;
        const bias = 1 - Math.abs(candBpm - 126) * 0.001;
        const weighted = corr * bias;
        if (weighted > bestCorr) {
          bestCorr = weighted;
          bestLag = lag;
        }
      }

      let bpm = Math.round((60 * fps) / bestLag);
      if (!Number.isFinite(bpm) || bpm <= 0) return 120;
      while (bpm < 85) bpm *= 2;
      while (bpm > 175) bpm /= 2;
      return Math.round(bpm);
    }

    _estimateBeatOffset(subBass, lowMid, totalFlux, fps, halfFrameSec, beatPeriod) {
      const bins = 32;
      let bestPhase = 0;
      let bestScore = -Infinity;
      const numFrames = totalFlux.length;

      for (let b = 0; b < bins; b++) {
        const phase = (b / bins) * beatPeriod;
        let score = 0;
        const maxT = (numFrames / fps) + halfFrameSec;
        for (let t = phase + 0.5; t < maxT - 0.5; t += beatPeriod) {
          const f = Math.round((t - halfFrameSec) * fps);
          if (f >= 1 && f < numFrames - 1) {
            const weightAt = (idx) => subBass[idx] * 2.0 + lowMid[idx] * 1.2 + totalFlux[idx] * 0.5;
            score += weightAt(f) + 0.5 * (weightAt(f - 1) + weightAt(f + 1));
          }
        }
        if (score > bestScore) {
          bestScore = score;
          bestPhase = phase;
        }
      }
      return Math.round(bestPhase * 1000) / 1000;
    }

    _pickPeaks(features, difficulty) {
      const preset = DIFFICULTY_PRESETS[difficulty] || DIFFICULTY_PRESETS.medium;
      const {
        totalFlux, subBass, lowMid, midVocal, highAir,
        energy, fps, halfFrameSec, numFrames, duration,
        beatPeriod, beatOffset
      } = features;

      const minGap = Math.max(preset.minGapFloor, beatPeriod * preset.beatGapRatio);
      const halfWin = Math.max(12, Math.round(0.35 * fps));
      const rawPeaks = [];

      const pSum = new Float64Array(numFrames + 1);
      const pSqSum = new Float64Array(numFrames + 1);
      for (let i = 0; i < numFrames; i++) {
        const v = totalFlux[i];
        pSum[i + 1] = pSum[i] + v;
        pSqSum[i + 1] = pSqSum[i] + v * v;
      }

      for (let i = 2; i < numFrames - 2; i++) {
        const v = totalFlux[i];
        if (v < totalFlux[i - 1] || v <= totalFlux[i + 1]) continue;

        // 3-point parabolic sub-frame peak interpolation
        const y0 = totalFlux[i - 1];
        const y1 = v;
        const y2 = totalFlux[i + 1];
        const denom = y0 - 2 * y1 + y2;
        const shift = denom !== 0 ? clamp(0.5 * (y0 - y2) / denom, -0.5, 0.5) : 0;

        let time = ((i + shift) / fps) + halfFrameSec;
        if (time < 0.7 || time > duration - 1.2) continue;

        const lo = Math.max(0, i - halfWin);
        const hi = Math.min(numFrames - 1, i + halfWin);
        const count = hi - lo + 1;
        const mean = (pSum[hi + 1] - pSum[lo]) / count;
        const sqMean = (pSqSum[hi + 1] - pSqSum[lo]) / count;
        const std = Math.sqrt(Math.max(0, sqMean - mean * mean));

        const threshold = mean + std * preset.thresholdMult;
        if (v > threshold && energy[i] > 0.01) {
          // Gentle beat-grid quantization within +/-36ms of nearest allowed beat subdivision
          const stepSec = beatPeriod * preset.subdiv;
          const nearestSlot = Math.round((time - beatOffset) / stepSec) * stepSec + beatOffset;
          if (Math.abs(time - nearestSlot) <= 0.036 && nearestSlot >= 0.65) {
            time = nearestSlot;
          }

          const strength = (v - mean) / Math.max(1e-5, std);
          rawPeaks.push({
            frame: i,
            time: Math.round(time * 1000) / 1000,
            strength,
            lowBand: subBass[i] + lowMid[i] * 0.75,
            highBand: midVocal[i] + highAir[i] * 1.15,
            energy: energy[i]
          });
        }
      }

      // Enforce minGap (prefer stronger onset; on Easy prefer on-beat groove over offbeat hi-hats)
      const filtered = [];
      const beatDist = (t) => {
        const rem = Math.abs(((t - beatOffset) % beatPeriod + beatPeriod) % beatPeriod);
        return Math.min(rem, beatPeriod - rem);
      };
      for (const pk of rawPeaks) {
        if (filtered.length > 0) {
          const prev = filtered[filtered.length - 1];
          if (pk.time - prev.time < minGap) {
            if (difficulty === 'easy') {
              const prevOnBeat = beatDist(prev.time) <= 0.045;
              const pkOnBeat = beatDist(pk.time) <= 0.045;
              if (prevOnBeat && !pkOnBeat) continue;
              if ((!prevOnBeat && pkOnBeat) || pk.strength > prev.strength) {
                filtered[filtered.length - 1] = pk;
              }
              continue;
            }
            if (pk.strength > prev.strength) {
              filtered[filtered.length - 1] = pk;
            }
            continue;
          }
        }
        filtered.push(pk);
      }

      // Enforce maxNPS over rolling 1.0s window
      const paced = [];
      for (const pk of filtered) {
        let countInSec = 0;
        for (let k = paced.length - 1; k >= 0; k--) {
          if (pk.time - paced[k].time <= 1.0) countInSec++;
          else break;
        }
        if (countInSec < preset.maxNPS) {
          paced.push(pk);
        } else {
          let weakestIdx = -1;
          let minS = pk.strength;
          for (let k = paced.length - 1; k >= 0; k--) {
            if (pk.time - paced[k].time > 1.0) break;
            if (paced[k].strength < minS) {
              minS = paced[k].strength;
              weakestIdx = k;
            }
          }
          if (weakestIdx !== -1 && pk.strength > minS * 1.2) {
            paced.splice(weakestIdx, 1);
            paced.push(pk);
          }
        }
      }

      return paced;
    }

    _findClimaxWindows(features, minSpacingSec, maxWindows, minEnergyScale = 1.32) {
      const { energy, fps, halfFrameSec, numFrames, duration } = features;
      let avgEnergy = 0;
      for (let i = 0; i < numFrames; i++) avgEnergy += energy[i];
      avgEnergy /= Math.max(1, numFrames);

      const windows = [];
      const winFrames = Math.round(1.8 * fps);
      const step = Math.round(0.45 * fps);

      for (let f = Math.round(12 * fps); f < numFrames - winFrames - Math.round(4 * fps); f += step) {
        let sum = 0;
        for (let j = 0; j < winFrames; j++) sum += energy[f + j];
        const meanE = sum / winFrames;
        const t = (f / fps) + halfFrameSec;
        if (meanE > avgEnergy * minEnergyScale && t < duration - 4.5) {
          if (windows.length === 0 || t - windows[windows.length - 1].startTime >= minSpacingSec) {
            windows.push({
              startTime: Math.round(t * 1000) / 1000,
              endTime: Math.round((t + 1.9) * 1000) / 1000,
              energy: meanE
            });
            if (windows.length >= maxWindows) break;
          }
        }
      }
      return windows;
    }

    /**
     * Laptop Authentic Beatblock-Style Geometric Choreography Generator (v12)
     * Cycles through distinct musical phrases:
     *  - 'spiral'     : Smooth staircase rotation + Side slam accents
     *  - 'pendulum'   : Alternating kick/snare swing geometry
     *  - 'bounce'     : 2-hit parabolic rebound blocks (*BOP-boing-BOP!*)
     *  - 'mineweave'  : Fair crimson mine dodging corridors (>= 54° safe clearance)
     *  - 'inverseflip': Telegraphed 180° back-of-paddle catches
     *  - 'pinwheel'   : Iconic interleaved Hold + MineHold pinwheel (4-arm Med / 6-arm Hard)
     *  - 'dual'       : Climax Dual-Paddle symmetrical twin volleys (isolated from inverse/mine)
     *  - 'triple'     : Hard Triple-Paddle (120°) symmetrical triple volleys
     * Zero 'wave' notes -> 100% pure rotational Beatblock gameplay!
     */
    generateOrbitalChart(features, difficulty = 'medium') {
      const preset = DIFFICULTY_PRESETS[difficulty] || DIFFICULTY_PRESETS.medium;
      const peaks = this._pickPeaks(features, difficulty);
      const { energy, fps } = features;

      const sortedStrengths = peaks.map(p => p.strength).sort((a, b) => b - a);
      const clickThresh = sortedStrengths[Math.max(0, Math.floor(sortedStrengths.length * 0.22) - 1)] || 999;

      const phraseCycle = difficulty === 'easy'
        ? ['spiral', 'pendulum', 'holdflow', 'bounce']
        : (difficulty === 'medium'
          ? ['spiral', 'bounce', 'mineweave', 'inverseflip', 'pinwheel', 'dual', 'pendulum']
          : ['spiral', 'pinwheel', 'bounce', 'mineweave', 'inverseflip', 'triple', 'dual']);
      const phraseDur = clamp(features.beatPeriod * 6, 2.6, 4.4);
      const firstTime = peaks.length > 0 ? peaks[0].time : 0;

      const maxStepRad = (preset.maxAngleStepDeg * Math.PI) / 180;
      const minStepRad = (16 * Math.PI) / 180;
      const padArcDeg = difficulty === 'easy' ? 68 : (difficulty === 'medium' ? 60 : 52);
      const mineSafeGapRad = ((difficulty === 'hard' ? 62 : 70) * Math.PI) / 180;
      const TWO_PI = Math.PI * 2;

      let curAngle = -Math.PI * 0.5;
      let spinDir = 1;
      let prevBand = 'low';
      let lastEndTime = -1;
      let lastSideTime = -10;
      let lastInverseTime = -10;
      let lastBounceTime = -10;
      let lastMineTime = -10;
      let lastMineHoldTime = -10;
      let lastNoteTime = -10;
      let lastPhraseIdx = -1;
      let pinwheelDoneInPhrase = false;
      let lastSectionEmitTime = -999;
      let sectionCounter = 0;

      const notes = [];
      const dualWindows = [];
      const paddleModifiers = [];
      const sectionChanges = [{ time: 0, sectionIdx: 0 }];
      const cameraEvents = [];

      const angDist = (a, b) => {
        const d = Math.abs(((a - b) % TWO_PI + Math.PI * 3) % TWO_PI - Math.PI);
        return d;
      };

      const getModAt = (t) => {
        for (let m = paddleModifiers.length - 1; m >= 0; m--) {
          if (t >= paddleModifiers[m].startTime && t <= paddleModifiers[m].endTime) {
            return paddleModifiers[m];
          }
        }
        return { paddleCount: 1, arcDeg: padArcDeg };
      };

      const inMultiBuffer = (t, buf = 0.35) =>
        dualWindows.some(w => t >= w.startTime - buf && t <= w.endTime + buf);

      for (let i = 0; i < peaks.length; i++) {
        const pk = peaks[i];
        if (pk.time < lastEndTime + 0.18) continue;

        const phraseIdx = Math.floor(Math.max(0, pk.time - firstTime) / phraseDur);
        const phrase = phraseCycle[phraseIdx % phraseCycle.length];

        if (phraseIdx !== lastPhraseIdx) {
          lastPhraseIdx = phraseIdx;
          pinwheelDoneInPhrase = false;
          const modStart = Math.round(Math.max(0, pk.time - 0.14) * 1000) / 1000;
          const modEnd = Math.round((pk.time + phraseDur * 0.86) * 1000) / 1000;

          if (difficulty !== 'easy') {
            if (phrase === 'mineweave') {
              paddleModifiers.push({
                startTime: modStart,
                endTime: modEnd,
                paddleCount: 1,
                arcDeg: difficulty === 'hard' ? 38 : 44
              });
            } else if (phrase === 'dual') {
              const arcDeg = difficulty === 'hard' ? 42 : 48;
              paddleModifiers.push({ startTime: modStart, endTime: modEnd, paddleCount: 2, arcDeg });
              dualWindows.push({ startTime: modStart, endTime: modEnd });
            } else if (phrase === 'pinwheel') {
              const pCount = difficulty === 'hard' ? 3 : 2;
              const arcDeg = difficulty === 'hard' ? 36 : 46;
              paddleModifiers.push({ startTime: modStart, endTime: modEnd, paddleCount: pCount, arcDeg });
              dualWindows.push({ startTime: modStart, endTime: modEnd });
            } else if (phrase === 'triple' && difficulty === 'hard') {
              paddleModifiers.push({ startTime: modStart, endTime: modEnd, paddleCount: 3, arcDeg: 36 });
              dualWindows.push({ startTime: modStart, endTime: modEnd });
            }
          }

          // Section Palette Changes every ~12-16s aligned to phrases
          if (pk.time - lastSectionEmitTime >= 11.5 && sectionCounter < 6) {
            if (phraseIdx > 0) {
              sectionCounter += 1;
              sectionChanges.push({
                time: Math.round(Math.max(0, pk.time - 0.10) * 1000) / 1000,
                sectionIdx: sectionCounter
              });
              lastSectionEmitTime = pk.time;
            } else {
              lastSectionEmitTime = pk.time;
            }
          }

          // Subtle Beatblock camera zoom/pan pulses on pinwheel, dual, triple & climax phrases
          if (phrase === 'pinwheel' || phrase === 'dual' || phrase === 'triple') {
            const sideSign = phraseIdx % 2 === 0 ? 1 : -1;
            cameraEvents.push({
              startTime: modStart,
              endTime: modEnd,
              zoom: phrase === 'pinwheel' ? 1.15 : 1.12,
              panX: sideSign * 14,
              panY: (phrase === 'triple' ? -8 : 6)
            });
          }
        }

        const activeMod = getModAt(pk.time);
        const activePaddleCount = activeMod.paddleCount || 1;
        const activeMulti = activePaddleCount >= 2;

        const dt = i > 0 ? (pk.time - peaks[i - 1].time) : 0.4;
        const band = pk.lowBand * 1.05 >= pk.highBand ? 'low' : 'high';
        if (phrase === 'pendulum' && band !== prevBand) {
          spinDir *= -1;
        } else if (dt > 0.72 || (difficulty !== 'easy' && band !== prevBand && dt > features.beatPeriod * 0.6)) {
          spinDir *= -1;
        }
        prevBand = band;

        const isFastStream = dt <= features.beatPeriod * 0.6;
        let stepRad = isFastStream
          ? clamp((dt / features.beatPeriod) * 0.58, (20 * Math.PI) / 180, (34 * Math.PI) / 180)
          : clamp((dt / 0.45) * maxStepRad * 0.65, minStepRad, maxStepRad);
        if (phrase === 'pendulum') {
          stepRad = clamp(stepRad * 1.35, (32 * Math.PI) / 180, (105 * Math.PI) / 180);
        }
        curAngle = (curAngle + spinDir * stepRad + TWO_PI * 2) % TWO_PI;
        const angleRounded = Math.round(curAngle * 1000) / 1000;

        const nextPk = peaks[i + 1];
        const gapToNext = nextPk ? (nextPk.time - pk.time) : 1.5;

        // 0. Iconic Beatblock Pinwheel (4-arm Medium / 6-arm Hard interleaved Hold + Mine Hold)
        if (difficulty !== 'easy' && phrase === 'pinwheel' && !pinwheelDoneInPhrase && pk.time - lastNoteTime >= 0.25) {
          pinwheelDoneInPhrase = true;
          const arms = difficulty === 'hard' ? 3 : 2;
          const pinDur = clamp(features.beatPeriod * 3.0, 1.15, 2.05);
          const endTime = Math.round((pk.time + pinDur) * 1000) / 1000;
          const angleDelta = Math.round((spinDir * clamp(pinDur * 1.15, 0.55, 1.45)) * 1000) / 1000;
          const baseAng = angleRounded;
          const armStep = TWO_PI / arms;

          for (let k = 0; k < arms; k++) {
            const hAng = Math.round(((baseAng + k * armStep) % TWO_PI) * 1000) / 1000;
            const hEnd = Math.round(((hAng + angleDelta + TWO_PI * 4) % TWO_PI) * 1000) / 1000;
            notes.push({
              id: notes.length + 1,
              type: 'hold',
              time: pk.time,
              endTime,
              angle: hAng,
              endAngle: hEnd,
              angleDelta,
              pinwheel: true
            });

            const mAng = Math.round(((baseAng + (k + 0.5) * armStep) % TWO_PI) * 1000) / 1000;
            const mEnd = Math.round(((mAng + angleDelta + TWO_PI * 4) % TWO_PI) * 1000) / 1000;
            notes.push({
              id: notes.length + 1,
              type: 'minehold',
              time: pk.time,
              endTime,
              angle: mAng,
              endAngle: mEnd,
              angleDelta,
              pinwheel: true
            });
          }

          curAngle = (baseAng + angleDelta + TWO_PI * 4) % TWO_PI;
          lastEndTime = endTime;
          lastNoteTime = endTime;
          lastMineHoldTime = endTime;
          continue;
        }

        // 1. Curved & Multi-Turn Spiral Hold Track on sustained energy
        if (preset.allowSlider && !activeMulti && phrase !== 'bounce' && gapToNext >= 0.52 && pk.energy > 0.030) {
          const checkFrame = Math.min(energy.length - 1, pk.frame + Math.round(0.36 * fps));
          if (energy[checkFrame] >= pk.energy * 0.58) {
            const maxRib = phrase === 'holdflow' ? 2.15 : 1.45;
            const ribDur = clamp(gapToNext - 0.16, 0.42, maxRib);
            const endTime = Math.round((pk.time + ribDur) * 1000) / 1000;
            const sweepLimit = ribDur >= 1.4 ? Math.PI * 1.85 : Math.PI * 1.35;
            const rawDelta = clamp(ribDur * (phrase === 'holdflow' ? 2.25 : 1.65), 0.70, sweepLimit) * spinDir;
            const angleDelta = Math.round(rawDelta * 1000) / 1000;
            const endAngle = (curAngle + angleDelta + TWO_PI * 4) % TWO_PI;
            curAngle = endAngle;
            lastEndTime = endTime;
            lastNoteTime = endTime;

            notes.push({
              id: notes.length + 1,
              type: 'hold',
              time: pk.time,
              endTime,
              angle: angleRounded,
              endAngle: Math.round(endAngle * 1000) / 1000,
              angleDelta
            });
            continue;
          }
        }

        // 2. Signature Beatblock 2-Hit Parabolic Bounce (Triangle!)
        const minBounceGap = difficulty === 'easy' ? 2.5 : (difficulty === 'medium' ? 1.9 : 1.45);
        if ((phrase === 'bounce' || (pk.strength >= clickThresh && i % 7 === 3)) &&
            !activeMulti &&
            pk.time - lastBounceTime >= minBounceGap &&
            pk.time - lastNoteTime >= 0.20) {
          const bounceAirSec = clamp(features.beatPeriod, 0.38, 0.64);
          const reboundTime = Math.round((pk.time + bounceAirSec) * 1000) / 1000;
          const shiftRad = difficulty === 'easy' ? 0 : (spinDir * ((difficulty === 'hard' ? 52 : 38) * Math.PI) / 180);
          const reboundAngle = Math.round(((curAngle + shiftRad + TWO_PI) % TWO_PI) * 1000) / 1000;
          curAngle = reboundAngle;
          lastBounceTime = reboundTime;
          lastEndTime = reboundTime;
          lastNoteTime = reboundTime;

          notes.push({
            id: notes.length + 1,
            type: 'bounce',
            time: pk.time,
            reboundTime,
            angle: angleRounded,
            reboundAngle,
            band
          });
          continue;
        }

        // 3. Symmetrical Dual / Triple-Paddle Volleys (isolated from inverse/mine)
        if (activeMulti) {
          lastNoteTime = pk.time;
          const volleyStep = TWO_PI / activePaddleCount;
          notes.push({
            id: notes.length + 1,
            type: 'block',
            time: pk.time,
            angle: angleRounded,
            band
          });
          if (activePaddleCount === 3 || pk.strength >= clickThresh * 0.72 || i % 2 === 0) {
            for (let k = 1; k < activePaddleCount; k++) {
              notes.push({
                id: notes.length + 1,
                type: 'block',
                time: pk.time,
                angle: Math.round(((angleRounded + k * volleyStep) % TWO_PI) * 1000) / 1000,
                band
              });
            }
          }
          continue;
        }

        // 4. Telegraphed 180-degree Inverse Diamond (Medium/Hard, isolated from multi-paddle)
        const minInvGap = difficulty === 'hard' ? 2.1 : 3.0;
        if (difficulty !== 'easy' &&
            (phrase === 'inverseflip' || pk.strength >= clickThresh * 0.85) &&
            pk.time - lastNoteTime >= 0.48 &&
            gapToNext >= 0.44 &&
            pk.time - lastInverseTime >= minInvGap) {
          lastInverseTime = pk.time;
          lastNoteTime = pk.time;
          const invSourceAngle = angleRounded;
          curAngle = (invSourceAngle + Math.PI) % TWO_PI;
          notes.push({
            id: notes.length + 1,
            type: 'inverse',
            time: pk.time,
            angle: invSourceAngle,
            band
          });
          continue;
        }

        // 5. Directional Side Note I-Beam (Medium / Hard)
        const minSideGap = difficulty === 'hard' ? 1.35 : 2.1;
        if (preset.allowClickAccent && pk.strength >= clickThresh && pk.time - lastSideTime >= minSideGap) {
          lastSideTime = pk.time;
          lastNoteTime = pk.time;
          notes.push({
            id: notes.length + 1,
            type: 'side',
            time: pk.time,
            angle: angleRounded,
            direction: spinDir
          });
          continue;
        }

        // 6. Standard Beatblock Square Block
        lastNoteTime = pk.time;
        notes.push({
          id: notes.length + 1,
          type: 'block',
          time: pk.time,
          angle: angleRounded,
          band
        });

        // 7. Standalone Curved Mine Hold in mineweave (Med/Hard, opposite side, safe clearance)
        const minMineHoldGap = difficulty === 'hard' ? 2.6 : 3.6;
        if (difficulty !== 'easy' &&
            phrase === 'mineweave' &&
            !activeMulti &&
            pk.time - lastMineHoldTime >= minMineHoldGap &&
            gapToNext >= 0.35) {
          const mhDur = clamp(features.beatPeriod * 1.6, 0.55, 1.05);
          const mhStartAng = Math.round(((curAngle + Math.PI) % TWO_PI) * 1000) / 1000;
          const mhDelta = Math.round((spinDir * 0.65) * 1000) / 1000;
          const mhEndAng = Math.round(((mhStartAng + mhDelta + TWO_PI * 4) % TWO_PI) * 1000) / 1000;
          if (angDist(mhStartAng, curAngle) >= (72 * Math.PI) / 180) {
            lastMineHoldTime = pk.time + mhDur;
            notes.push({
              id: notes.length + 1,
              type: 'minehold',
              time: pk.time,
              endTime: Math.round((pk.time + mhDur) * 1000) / 1000,
              angle: mhStartAng,
              endAngle: mhEndAng,
              angleDelta: mhDelta
            });
            continue;
          }
        }

        // 8. Fair Crimson Mine Hazard (never inside Easy or Multi-Paddle Windows)
        const minMineGap = phrase === 'mineweave'
          ? (difficulty === 'hard' ? 1.05 : 1.55)
          : (difficulty === 'hard' ? 1.45 : 2.25);
        if (difficulty !== 'easy' &&
            pk.time - lastMineTime >= minMineGap &&
            gapToNext >= 0.22) {
          const mineAngle = (curAngle + Math.PI * (spinDir > 0 ? 0.82 : 1.18) + TWO_PI) % TWO_PI;
          if (angDist(mineAngle, curAngle) >= mineSafeGapRad) {
            lastMineTime = pk.time;
            notes.push({
              id: notes.length + 1,
              type: 'mine',
              time: pk.time,
              angle: Math.round(mineAngle * 1000) / 1000
            });
          }
        }
      }

      // Guarantee at least one iconic pinwheel on Medium/Hard songs >= 20s if peak phasing skipped it
      if (difficulty !== 'easy' && features.duration >= 20 && !notes.some(n => n.type === 'minehold')) {
        const anchorT = Math.round((features.duration * 0.42) * 1000) / 1000;
        const arms = difficulty === 'hard' ? 3 : 2;
        const pinDur = clamp(features.beatPeriod * 2.4, 1.0, 1.6);
        const endT = Math.round((anchorT + pinDur) * 1000) / 1000;
        const modStart = Math.round(Math.max(0, anchorT - 0.14) * 1000) / 1000;
        const modEnd = Math.round((endT + 0.14) * 1000) / 1000;
        const angleDelta = Math.round(0.95 * 1000) / 1000;
        const armStep = TWO_PI / arms;

        // Clear overlapping notes around synthetic pinwheel window
        for (let j = notes.length - 1; j >= 0; j--) {
          const nj = notes[j];
          const spanEnd = nj.reboundTime || nj.endTime || nj.time;
          if (nj.time <= modEnd && spanEnd >= modStart) {
            notes.splice(j, 1);
          }
        }
        paddleModifiers.push({
          startTime: modStart,
          endTime: modEnd,
          paddleCount: arms,
          arcDeg: difficulty === 'hard' ? 36 : 46
        });
        dualWindows.push({ startTime: modStart, endTime: modEnd });
        for (let k = 0; k < arms; k++) {
          const hAng = Math.round(((-Math.PI * 0.5 + k * armStep + TWO_PI) % TWO_PI) * 1000) / 1000;
          const mAng = Math.round(((-Math.PI * 0.5 + (k + 0.5) * armStep + TWO_PI) % TWO_PI) * 1000) / 1000;
          notes.push({
            id: notes.length + 1,
            type: 'hold',
            time: anchorT,
            endTime: endT,
            angle: hAng,
            endAngle: Math.round(((hAng + angleDelta + TWO_PI) % TWO_PI) * 1000) / 1000,
            angleDelta,
            pinwheel: true
          });
          notes.push({
            id: notes.length + 1,
            type: 'minehold',
            time: anchorT,
            endTime: endT,
            angle: mAng,
            endAngle: Math.round(((mAng + angleDelta + TWO_PI) % TWO_PI) * 1000) / 1000,
            angleDelta,
            pinwheel: true
          });
        }
      }

      // Final Fairness Pass: strip unsafe mines/mineholds and ensure zero inverse inside multi-paddle windows
      notes.sort((a, b) => a.time - b.time);
      paddleModifiers.sort((a, b) => a.startTime - b.startTime);
      dualWindows.sort((a, b) => a.startTime - b.startTime);
      const minClearRad = (52 * Math.PI) / 180;
      const fairNotes = [];

      for (let i = 0; i < notes.length; i++) {
        const n = notes[i];
        if (n.type === 'inverse' && inMultiBuffer(n.time)) {
          n.type = 'block';
        }
        if (n.type === 'mine' || (n.type === 'minehold' && !n.pinwheel)) {
          if (inMultiBuffer(n.time) || (n.endTime && inMultiBuffer(n.endTime))) continue;
          const nEnd = n.endTime || n.time;
          let unsafe = false;
          for (let j = 0; j < notes.length; j++) {
            if (i === j) continue;
            const other = notes[j];
            if (other.type === 'mine' || other.type === 'minehold') continue;
            if (other.type === 'hold' && n.time <= other.endTime + 0.22 && nEnd >= other.time - 0.22) {
              unsafe = true;
              break;
            }
            if (other.type === 'bounce' && n.time <= other.reboundTime + 0.22 && nEnd >= other.time - 0.22) {
              unsafe = true;
              break;
            }
            if (n.time <= (other.endTime || other.time) + 0.25 && nEnd >= other.time - 0.25) {
              const targetA = other.type === 'inverse'
                ? ((other.angle + Math.PI) % TWO_PI)
                : other.angle;
              const checkStart = angDist(n.angle, targetA) < minClearRad;
              const checkEnd = n.type === 'minehold' && angDist(n.endAngle, targetA) < minClearRad;
              if (checkStart || checkEnd) {
                unsafe = true;
                break;
              }
            }
          }
          if (unsafe) continue;
        }
        fairNotes.push(n);
      }

      fairNotes.forEach((n, idx) => { n.id = idx + 1; });

      return {
        mode: 'orbital',
        version: 13,
        difficulty,
        bpm: features.bpm,
        beatOffset: features.beatOffset,
        duration: features.duration,
        paddleArcDeg: padArcDeg,
        approachSec: preset.approachSec,
        perfectPlusMs: 36,
        perfectMs: 60,
        goodMs: 112,
        missMs: 148,
        dualWindows,
        paddleModifiers,
        sectionChanges,
        cameraEvents,
        notes: fairNotes
      };
    }

    /**
     * Mobile Landscape Cyber Dash Chart Generator
     * Supports 2-Lane Air/Ground, Hold-while-Tap (Hard), Double, Sawblade Dodges (Medium/Hard) & Boss Mash.
     */
    generateMuseDashChart(features, difficulty = 'medium') {
      const preset = DIFFICULTY_PRESETS[difficulty] || DIFFICULTY_PRESETS.medium;
      const peaks = this._pickPeaks(features, difficulty);
      const { energy, fps } = features;

      const sortedStrengths = peaks.map(p => p.strength).sort((a, b) => b - a);
      const doubleThresh = sortedStrengths[Math.max(0, Math.floor(sortedStrengths.length * 0.11) - 1)] || 999;

      let lastLane = 1;
      let sameLaneCount = 0;
      let lastDoubleTime = -10;
      let activeHold = null; // { lane, endTime }
      let lastSawTime = -10;
      const minSawGap = difficulty === 'hard' ? 2.6 : 3.8;
      const notes = [];

      for (let i = 0; i < peaks.length; i++) {
        const pk = peaks[i];
        if (activeHold && pk.time < activeHold.endTime + 0.14) {
          // On Hard allow simultaneous taps on opposite lane while holding
          if (difficulty !== 'hard') continue;
          const oppLane = 1 - activeHold.lane;
          notes.push({ id: notes.length + 1, time: pk.time, lane: oppLane, type: 'normal' });
          continue;
        }
        activeHold = null;

        // Lane 0 = Air (Upper), Lane 1 = Ground (Lower)
        let lane = pk.lowBand * 1.1 >= pk.highBand ? 1 : 0;
        if (lane === lastLane) {
          sameLaneCount++;
          if (sameLaneCount >= 4) {
            lane = lane === 1 ? 0 : 1;
            sameLaneCount = 0;
          }
        } else {
          sameLaneCount = 0;
        }
        lastLane = lane;

        if (preset.allowDouble && pk.strength >= doubleThresh && pk.time - lastDoubleTime >= (difficulty === 'hard' ? 1.8 : 2.6)) {
          lastDoubleTime = pk.time;
          notes.push({ id: notes.length + 1, time: pk.time, lane: 0, type: 'double' });
          notes.push({ id: notes.length + 2, time: pk.time, lane: 1, type: 'double' });
          continue;
        }

        const nextPk = peaks[i + 1];
        const prevPk = peaks[i - 1];
        const gapToNext = nextPk ? (nextPk.time - pk.time) : 2.0;
        const gapFromPrev = prevPk ? (pk.time - prevPk.time) : 2.0;

        if (preset.allowSlider && gapToNext >= 0.70 && pk.energy > 0.042) {
          const checkFrame = Math.min(energy.length - 1, pk.frame + Math.round(0.42 * fps));
          if (energy[checkFrame] >= pk.energy * 0.76) {
            const holdDur = clamp(gapToNext - 0.22, 0.50, 1.25);
            const endTime = Math.round((pk.time + holdDur) * 1000) / 1000;
            activeHold = { lane, endTime };
            notes.push({
              id: notes.length + 1,
              time: pk.time,
              endTime,
              lane,
              type: 'hold'
            });
            continue;
          }
        }

        // Fair Cyber Sawblade obstacle in Medium / Hard (placed on opposite lane cleanly)
        if (difficulty !== 'easy' &&
            pk.time - lastSawTime >= minSawGap &&
            gapFromPrev >= 0.12 && gapToNext >= 0.12 &&
            pk.strength < doubleThresh) {
          const sawLane = 1 - lane;
          const prevNote = notes[notes.length - 1];
          const conflictPrev = prevNote && prevNote.lane === sawLane && (pk.time - prevNote.time) < 0.28;
          if (!conflictPrev) {
            lastSawTime = pk.time;
            notes.push({
              id: notes.length + 1,
              time: pk.time,
              lane: sawLane,
              type: 'saw'
            });
            continue;
          }
        }

        notes.push({
          id: notes.length + 1,
          time: pk.time,
          lane,
          type: 'normal'
        });
      }

      if (preset.allowClimax && features.duration > 40) {
        const maxMash = difficulty === 'hard' ? 2 : 1;
        const climaxes = this._findClimaxWindows(features, 28, maxMash, 1.38);
        for (const c of climaxes) {
          for (let j = notes.length - 1; j >= 0; j--) {
            if (notes[j].time >= c.startTime - 0.16 && notes[j].time <= c.endTime + 0.22) {
              notes.splice(j, 1);
            }
          }
          notes.push({
            id: notes.length + 1,
            time: c.startTime,
            endTime: c.endTime,
            lane: 0,
            type: 'mash',
            hitsRequired: difficulty === 'hard' ? 14 : 9
          });
        }
      }

      notes.sort((a, b) => a.time - b.time || (a.lane || 0) - (b.lane || 0));
      notes.forEach((n, idx) => { n.id = idx + 1; });

      return {
        mode: 'musedash',
        difficulty,
        bpm: features.bpm,
        beatOffset: features.beatOffset,
        duration: features.duration,
        perfectPlusMs: 40,
        perfectMs: Math.max(preset.perfectMs, 65),
        goodMs: Math.max(preset.goodMs, 115),
        notes
      };
    }

    /**
     * Mobile Authentic Rotaeno Rotational Chart Generator (v10)
     * Prioritizes automatic steering rails ('catch') while keeping Tap light and isolating Turn Left/Right ('rotate'):
     *  - 'catch' section : Dominant Garis Otomatis Merah (aim phone along glowing curve, zero tap/rotate clutter)
     *  - 'rotate' section: Pure isolated Garis Geser Kanan / Kiri Ungu ONLY (zero catch rails, zero tap buttons)
     *  - 'tap' section   : Light Tap section with locked horizon & reduced tap density (zero catch/rotate)
     */
    generateRotaenoChart(features, difficulty = 'medium') {
      const preset = DIFFICULTY_PRESETS[difficulty] || DIFFICULTY_PRESETS.medium;
      const peaks = this._pickPeaks(features, difficulty);

      const sectionOrder = difficulty === 'easy'
        ? ['catch', 'catch', 'tap', 'catch']
        : ['catch', 'rotate', 'catch', 'tap', 'catch'];
      const phraseDur = clamp(features.beatPeriod * 4.5, 2.1, 3.6);
      const sectionGapSec = Math.max(0.45, features.beatPeriod * 0.90);

      const sortedStrengths = peaks.map(p => p.strength).sort((a, b) => b - a);
      const chordThresh = sortedStrengths[Math.max(0, Math.floor(sortedStrengths.length * 0.16) - 1)] || 999;

      const maxHorizon = difficulty === 'easy' ? 0.52 : (difficulty === 'medium' ? 0.85 : 1.05);
      const reqRot = difficulty === 'easy' ? 0.15 : (difficulty === 'medium' ? 0.17 : 0.20);
      const reqVel = difficulty === 'easy' ? 0.45 : (difficulty === 'medium' ? 0.52 : 0.62);
      const minTapGap = difficulty === 'easy' ? 0.55 : (difficulty === 'medium' ? 0.42 : 0.32);
      const minRotateGap = difficulty === 'hard' ? 0.78 : 0.95;

      const firstTime = peaks.length > 0 ? peaks[0].time : 0;
      let activeSecIdx = -1;
      let activeSecType = 'catch';
      let tapHorizon = 0;
      let steerHorizon = 0;
      let steerDir = 1;
      let catchSide = 'right';
      let catchChainId = 0;
      let prevSide = 'right';
      let sameSideCount = 0;
      let chordSeq = 0;
      let lastTapTime = -10;
      let lastChordTime = -10;
      let lastTurnCueTime = -10;
      let turnCueInSec = 0;
      let lastNoteTime = -10;

      const notes = [];
      const sections = [];

      const beatMeta = (t, eventType, horizonRef) => {
        const beatPos = (t - features.beatOffset) / Math.max(0.1, features.beatPeriod);
        return {
          beatIndex: Math.round(beatPos * 4) / 4,
          subdivision: preset.subdiv <= 0.25 ? 16 : (preset.subdiv <= 0.5 ? 8 : 4),
          eventMeta: eventType ? { kind: eventType, horizonRad: Math.round(horizonRef * 1000) / 1000 } : null
        };
      };

      const sectorAngle = (horizonRef, s) => {
        const base = s === 'left' ? (horizonRef + Math.PI) : horizonRef;
        return Math.round(base * 1000) / 1000;
      };

      for (let i = 0; i < peaks.length; i++) {
        const pk = peaks[i];
        const secIdx = Math.floor(Math.max(0, pk.time - firstTime) / phraseDur);
        const secType = sectionOrder[secIdx % sectionOrder.length];

        if (secIdx !== activeSecIdx) {
          if (notes.length > 0 && pk.time - lastNoteTime < sectionGapSec) {
            continue;
          }
          activeSecIdx = secIdx;
          activeSecType = secType;
          turnCueInSec = 0;
          lastTurnCueTime = -10;
          lastTapTime = -10;
          if (secType === 'tap') {
            tapHorizon = clamp(steerHorizon * 0.35, -0.35, 0.35);
          } else if (secType === 'catch') {
            catchChainId += 1;
            catchSide = (secIdx % 2 === 1) ? 'left' : 'right';
            steerDir = (secIdx % 4 === 2) ? -1 : 1;
            steerHorizon = clamp(steerHorizon, -maxHorizon * 0.65, maxHorizon * 0.65);
          } else {
            steerDir = (secIdx % 2 === 0) ? 1 : -1;
            steerHorizon = clamp(steerHorizon, -maxHorizon * 0.65, maxHorizon * 0.65);
          }
          sections.push({
            index: secIdx,
            type: secType,
            railColor: secType === 'catch' ? 'red' : (secType === 'rotate' ? 'purple' : null),
            startTime: pk.time,
            endTime: pk.time
          });
        }

        const currentSectionObj = sections[sections.length - 1];
        if (currentSectionObj) currentSectionObj.endTime = pk.time;

        if (activeSecType === 'tap') {
          if (pk.time - lastTapTime < minTapGap) continue;
          lastTapTime = pk.time;

          let side = pk.lowBand * 1.05 >= pk.highBand ? 'left' : 'right';
          if (side === prevSide) {
            sameSideCount++;
            if (sameSideCount >= 3) {
              side = side === 'left' ? 'right' : 'left';
              sameSideCount = 0;
            }
          } else {
            sameSideCount = 0;
          }
          prevSide = side;

          if (difficulty === 'hard' && preset.allowDouble && pk.strength >= chordThresh && pk.time - lastChordTime >= 2.2) {
            lastChordTime = pk.time;
            chordSeq++;
            notes.push({
              id: notes.length + 1,
              type: 'tap',
              section: 'tap',
              time: pk.time,
              side: 'left',
              angle: sectorAngle(tapHorizon, 'left'),
              chordGroup: chordSeq,
              ...beatMeta(pk.time, 'pure-tap-chord', tapHorizon)
            });
            notes.push({
              id: notes.length + 2,
              type: 'tap',
              section: 'tap',
              time: pk.time,
              side: 'right',
              angle: sectorAngle(tapHorizon, 'right'),
              chordGroup: chordSeq,
              ...beatMeta(pk.time, 'pure-tap-chord', tapHorizon)
            });
          } else {
            notes.push({
              id: notes.length + 1,
              type: 'tap',
              section: 'tap',
              time: pk.time,
              side,
              angle: sectorAngle(tapHorizon, side),
              ...beatMeta(pk.time, 'pure-tap', tapHorizon)
            });
          }
          lastNoteTime = pk.time;
          continue;
        }

        // Smooth rotational horizon movement across steering sections
        const dtStep = notes.length > 0 ? Math.max(0.08, pk.time - lastNoteTime) : 0.25;
        const angleStep = clamp((dtStep / Math.max(0.2, features.beatPeriod)) * 0.22, 0.08, 0.34);
        steerHorizon += steerDir * angleStep;
        if (steerHorizon > maxHorizon) {
          steerHorizon = maxHorizon;
          steerDir = -1;
        } else if (steerHorizon < -maxHorizon) {
          steerHorizon = -maxHorizon;
          steerDir = 1;
        }

        if (activeSecType === 'catch') {
          notes.push({
            id: notes.length + 1,
            type: 'catch',
            section: 'catch',
            railColor: 'red',
            time: pk.time,
            side: catchSide,
            angle: sectorAngle(steerHorizon, catchSide),
            catchChainId,
            ...beatMeta(pk.time, 'red-catch-rail', steerHorizon)
          });
          lastNoteTime = pk.time;
          continue;
        }

        // activeSecType === 'rotate': Pure isolated Geser Kanan / Kiri ONLY (zero catch rails or taps)
        if (pk.time - lastTurnCueTime < minRotateGap) continue;
        lastTurnCueTime = pk.time;
        turnCueInSec++;
        const turnDir = turnCueInSec % 2 === 1 ? steerDir : -steerDir;
        const cueType = (difficulty === 'hard' && turnCueInSec % 2 === 0) ? 'directional' : 'rotate';
        notes.push({
          id: notes.length + 1,
          type: cueType,
          section: 'rotate',
          railColor: 'purple',
          time: pk.time,
          side: turnDir > 0 ? 'right' : 'left',
          angle: sectorAngle(steerHorizon, turnDir > 0 ? 'right' : 'left'),
          direction: turnDir,
          dir: turnDir,
          requiredRotationRad: reqRot,
          minAngularVel: reqVel,
          ...beatMeta(pk.time, 'isolated-turn-bar', steerHorizon)
        });
        lastNoteTime = pk.time;
      }

      notes.sort((a, b) => a.time - b.time);
      notes.forEach((n, idx) => { n.id = idx + 1; });

      return {
        mode: 'rotaeno',
        version: 10,
        difficulty,
        bpm: features.bpm,
        beatOffset: features.beatOffset,
        duration: features.duration,
        catchZoneDeg: difficulty === 'easy' ? 60 : (difficulty === 'medium' ? 52 : 46),
        approachSec: preset.approachSec,
        perfectMs: 45,
        greatMs: 85,
        goodMs: 130,
        missMs: 170,
        sections,
        notes
      };
    }

    /**
     * Mobile Hololive Dreams (HoloDori) Authentic 6-Lane 3D Concert Stage Chart Generator (v6)
     * - Smooth musical staircases on fast runs + natural L/R hand alternation
     * - Symmetrical 2-hand chords (0+5, 1+4, 2+3)
     * - Ergonomic same-hand curved Slide/Hold ribbons + Opposite-hand taps on Hard
     */
    generateDreamsChart(features, difficulty = 'medium') {
      const preset = DIFFICULTY_PRESETS[difficulty] || DIFFICULTY_PRESETS.medium;
      const peaks = this._pickPeaks(features, difficulty);
      const { energy, fps } = features;

      const sortedStrengths = peaks.map(p => p.strength).sort((a, b) => b - a);
      const chordThresh = sortedStrengths[Math.max(0, Math.floor(sortedStrengths.length * 0.14) - 1)] || 999;
      const flickThresh = sortedStrengths[Math.max(0, Math.floor(sortedStrengths.length * 0.20) - 1)] || 999;

      let prevLane = 1;
      let stairDir = 1;
      let sameHandCount = 0;
      let activeHold = null; // { lane, endLane, endTime }
      let lastChordTime = -10;
      let lastFlickTime = -10;
      let chordGroupSeq = 0;
      const notes = [];

      for (let i = 0; i < peaks.length; i++) {
        const pk = peaks[i];
        if (activeHold && pk.time < activeHold.endTime + 0.14) {
          if (difficulty !== 'hard') continue;
          const holdOnLeft = activeHold.endLane <= 2;
          const oppLane = holdOnLeft ? (3 + (i % 3)) : (i % 3);
          notes.push({ id: notes.length + 1, time: pk.time, lane: oppLane, type: 'tap' });
          continue;
        }
        activeHold = null;

        const dt = i > 0 ? Math.max(0.08, pk.time - peaks[i - 1].time) : 0.5;
        const isFastStream = dt <= features.beatPeriod * 0.56;
        let lane;

        if (isFastStream) {
          // Smooth staircase cascade across 6 lanes
          lane = prevLane + stairDir;
          if (lane > 5) {
            lane = 4;
            stairDir = -1;
          } else if (lane < 0) {
            lane = 1;
            stairDir = 1;
          }
        } else {
          // Natural L (0..2) / R (3..5) hand phrasing driven by bass vs vocal/treble energy
          const useRight = pk.highBand > pk.lowBand * 0.95;
          if ((prevLane <= 2 && !useRight) || (prevLane >= 3 && useRight)) {
            sameHandCount++;
          } else {
            sameHandCount = 0;
          }
          const finalRight = sameHandCount >= 2 ? !(prevLane >= 3) : useRight;
          if (finalRight) sameHandCount = prevLane >= 3 ? sameHandCount : 0;

          if (finalRight) {
            lane = 3 + ((prevLane + (pk.strength > 2.2 ? 2 : 1)) % 3);
          } else {
            lane = (prevLane + (pk.strength > 2.2 ? 2 : 1)) % 3;
          }
          if (lane === prevLane) lane = finalRight ? (lane === 5 ? 3 : lane + 1) : ((lane + 1) % 3);
        }
        prevLane = lane;

        // Symmetrical 2-hand Chord on strong accents (Medium / Hard)
        const minChordGap = difficulty === 'hard' ? 1.25 : 2.0;
        if (preset.allowDouble && pk.strength >= chordThresh && pk.time - lastChordTime >= minChordGap) {
          lastChordTime = pk.time;
          chordGroupSeq++;
          const pairIdx = i % 3; // 0->(0,5), 1->(1,4), 2->(2,3)
          const leftLane = pairIdx;
          const rightLane = 5 - pairIdx;
          notes.push({ id: notes.length + 1, time: pk.time, lane: leftLane, type: 'chord', chordGroup: chordGroupSeq });
          notes.push({ id: notes.length + 2, time: pk.time, lane: rightLane, type: 'chord', chordGroup: chordGroupSeq });
          continue;
        }

        // Ergonomic Same-Hand Curved Slide / Hold Ribbon
        const nextPk = peaks[i + 1];
        const gapToNext = nextPk ? (nextPk.time - pk.time) : 1.5;
        if (preset.allowSlider && gapToNext >= 0.65 && pk.energy > 0.04) {
          const checkFrame = Math.min(energy.length - 1, pk.frame + Math.round(0.4 * fps));
          if (energy[checkFrame] >= pk.energy * 0.72) {
            const holdDur = clamp(gapToNext - 0.2, 0.45, 1.25);
            const endTime = Math.round((pk.time + holdDur) * 1000) / 1000;
            let endLane = lane;
            if (difficulty !== 'easy') {
              if (lane <= 2) endLane = clamp(lane + (lane < 2 ? 1 : -1), 0, 2);
              else endLane = clamp(lane + (lane > 3 ? -1 : 1), 3, 5);
            }
            activeHold = { lane, endLane, endTime };
            notes.push({
              id: notes.length + 1,
              time: pk.time,
              endTime,
              lane,
              endLane,
              type: 'hold'
            });
            continue;
          }
        }

        // Omnidirectional Flick on bright treble peaks (Medium / Hard)
        const minFlickGap = difficulty === 'hard' ? 1.35 : 2.15;
        if (preset.allowClickAccent && pk.highBand > pk.lowBand * 0.85 && pk.strength >= flickThresh && pk.time - lastFlickTime >= minFlickGap) {
          lastFlickTime = pk.time;
          notes.push({
            id: notes.length + 1,
            time: pk.time,
            lane,
            type: 'flick'
          });
          continue;
        }

        notes.push({
          id: notes.length + 1,
          time: pk.time,
          lane,
          type: 'tap'
        });
      }

      notes.sort((a, b) => a.time - b.time || (a.lane || 0) - (b.lane || 0));
      notes.forEach((n, idx) => { n.id = idx + 1; });

      return {
        mode: 'dreams',
        laneCount: 6,
        difficulty,
        bpm: features.bpm,
        beatOffset: features.beatOffset,
        duration: features.duration,
        approachSec: preset.approachSec,
        perfectPlusMs: 40,
        perfectMs: 75,
        goodMs: 115,
        notes
      };
    }

    getCachedChart(trackId, mode, difficulty) {
      if (!trackId) return null;
      try {
        const raw = localStorage.getItem(`${CACHE_PREFIX}${trackId}_${mode}_${difficulty}`);
        if (!raw) return null;
        const chart = JSON.parse(raw);
        if (chart && Array.isArray(chart.notes) && chart.notes.length > 0) {
          return chart;
        }
      } catch (e) {}
      return null;
    }

    saveCachedChart(trackId, mode, difficulty, chart) {
      if (!trackId || !chart) return;
      const key = `${CACHE_PREFIX}${trackId}_${mode}_${difficulty}`;
      try {
        let index = [];
        try {
          index = JSON.parse(localStorage.getItem(CACHE_INDEX_KEY) || '[]');
          if (!Array.isArray(index)) index = [];
        } catch (e) {
          index = [];
        }
        index = index.filter(k => k !== key);
        index.push(key);
        while (index.length > MAX_CACHED_CHARTS) {
          const evicted = index.shift();
          if (evicted) localStorage.removeItem(evicted);
        }
        localStorage.setItem(CACHE_INDEX_KEY, JSON.stringify(index));
        localStorage.setItem(key, JSON.stringify(chart));
      } catch (e) {}
    }
  }

  global.BeatAnalyzer = BeatAnalyzer;
  global.beatAnalyzer = new BeatAnalyzer();
})(window);
