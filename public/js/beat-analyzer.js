/**
 * AuraBeat DSP Beat Analyzer & Auto-Chart Generator
 * Analyzes Web Audio AudioBuffer using Radix-2 FFT + 3-band spectral flux
 * to generate playable Taiko no Tatsujin & Muse Dash charts client-side.
 */
(function (global) {
  'use strict';

  const CACHE_INDEX_KEY = 'aurabeat_charts_index_v1';
  const CACHE_PREFIX = 'aurabeat_chart_v1_';
  const MAX_CACHED_CHARTS = 40;

  const DIFFICULTY_PRESETS = {
    easy: {
      minGap: 0.34,
      thresholdMult: 1.72,
      maxNPS: 3.0,
      bigChance: 0.08,
      doubleGap: 999,
      allowDrumroll: false,
      allowMash: false
    },
    normal: {
      minGap: 0.19,
      thresholdMult: 1.24,
      maxNPS: 5.5,
      bigChance: 0.10,
      doubleGap: 2.6,
      allowDrumroll: true,
      allowMash: true
    },
    hard: {
      minGap: 0.115,
      thresholdMult: 0.88,
      maxNPS: 9.0,
      bigChance: 0.12,
      doubleGap: 1.8,
      allowDrumroll: true,
      allowMash: true
    }
  };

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
     * Extract spectral flux & RMS energy features once per AudioBuffer.
     */
    analyzeAudioBuffer(audioBuffer) {
      const sampleRate = audioBuffer.sampleRate || 44100;
      const duration = audioBuffer.duration || (audioBuffer.length / sampleRate);
      const mono = this._mixToMono(audioBuffer);
      const N = this.fftSize;
      const hop = this.hopSize;
      const numFrames = Math.max(1, Math.floor((mono.length - N) / hop) + 1);

      const binHz = sampleRate / N;
      const lowStart = Math.max(1, Math.floor(40 / binHz));
      const lowEnd = Math.max(lowStart + 1, Math.floor(220 / binHz));
      const midEnd = Math.max(lowEnd + 1, Math.floor(2500 / binHz));
      const highEnd = Math.min((N >> 1) - 1, Math.floor(12000 / binHz));

      const lowFlux = new Float32Array(numFrames);
      const midFlux = new Float32Array(numFrames);
      const highFlux = new Float32Array(numFrames);
      const totalFlux = new Float32Array(numFrames);
      const energy = new Float32Array(numFrames);

      const frame = new Float32Array(N);
      const real = new Float32Array(N);
      const imag = new Float32Array(N);
      const mag = new Float32Array(N >> 1);
      const prevMag = new Float32Array(N >> 1);
      const win = this.hannWindow;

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

        let lf = 0;
        let mf = 0;
        let hf = 0;
        for (let b = lowStart; b <= highEnd; b++) {
          const diff = mag[b] - prevMag[b];
          if (diff > 0) {
            if (b <= lowEnd) lf += diff;
            else if (b <= midEnd) mf += diff;
            else hf += diff;
          }
          prevMag[b] = mag[b];
        }

        lowFlux[f] = lf;
        midFlux[f] = mf;
        highFlux[f] = hf;
        totalFlux[f] = lf * 1.25 + mf * 1.0 + hf * 0.85;
      }

      const fps = sampleRate / hop;
      const bpm = this._estimateBpm(totalFlux, fps);

      return {
        sampleRate,
        duration,
        fps,
        numFrames,
        bpm,
        lowFlux,
        midFlux,
        highFlux,
        totalFlux,
        energy
      };
    }

    _estimateBpm(flux, fps) {
      const len = flux.length;
      if (len < Math.floor(fps * 6)) return 120;

      // Use up to middle 60 seconds for stable BPM estimation
      const maxSamples = Math.min(len, Math.floor(fps * 60));
      const startFrame = Math.floor((len - maxSamples) / 2);

      // Mean-subtract flux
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
        // Gentle bias toward 105-150 BPM rhythm sweet spot
        const candBpm = (60 * fps) / lag;
        const bias = 1 - Math.abs(candBpm - 128) * 0.0012;
        const weighted = corr * bias;
        if (weighted > bestCorr) {
          bestCorr = weighted;
          bestLag = lag;
        }
      }

      let bpm = Math.round((60 * fps) / bestLag);
      if (!Number.isFinite(bpm) || bpm < 60 || bpm > 220) bpm = 120;
      return bpm;
    }

    _pickPeaks(features, difficulty) {
      const preset = DIFFICULTY_PRESETS[difficulty] || DIFFICULTY_PRESETS.normal;
      const { totalFlux, lowFlux, midFlux, highFlux, energy, fps, numFrames, duration } = features;

      const halfWin = Math.max(12, Math.round(0.35 * fps));
      const rawPeaks = [];

      // Prefix sums for O(N) local mean and variance
      const pSum = new Float64Array(numFrames + 1);
      const pSqSum = new Float64Array(numFrames + 1);
      for (let i = 0; i < numFrames; i++) {
        const v = totalFlux[i];
        pSum[i + 1] = pSum[i] + v;
        pSqSum[i + 1] = pSqSum[i] + v * v;
      }

      for (let i = 2; i < numFrames - 2; i++) {
        const time = i / fps;
        if (time < 0.65 || time > duration - 1.25) continue;

        const v = totalFlux[i];
        if (v < totalFlux[i - 1] || v <= totalFlux[i + 1]) continue;

        const lo = Math.max(0, i - halfWin);
        const hi = Math.min(numFrames - 1, i + halfWin);
        const count = hi - lo + 1;
        const mean = (pSum[hi + 1] - pSum[lo]) / count;
        const sqMean = (pSqSum[hi + 1] - pSqSum[lo]) / count;
        const std = Math.sqrt(Math.max(0, sqMean - mean * mean));

        const threshold = mean + std * preset.thresholdMult;
        if (v > threshold && energy[i] > 0.012) {
          const strength = (v - mean) / Math.max(1e-5, std);
          rawPeaks.push({
            frame: i,
            time: Math.round(time * 1000) / 1000,
            strength,
            low: lowFlux[i],
            midHigh: midFlux[i] + highFlux[i],
            energy: energy[i]
          });
        }
      }

      // Enforce minGap (keep strongest peak within minGap) and sliding 1s maxNPS cap
      const filtered = [];
      for (const pk of rawPeaks) {
        if (filtered.length > 0) {
          const prev = filtered[filtered.length - 1];
          if (pk.time - prev.time < preset.minGap) {
            if (pk.strength > prev.strength) {
              filtered[filtered.length - 1] = pk;
            }
            continue;
          }
        }
        filtered.push(pk);
      }

      // Enforce maxNPS per 1.0s rolling window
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
          // Replace weakest recent note if this one is significantly stronger
          let weakestIdx = -1;
          let minS = pk.strength;
          for (let k = paced.length - 1; k >= 0; k--) {
            if (pk.time - paced[k].time > 1.0) break;
            if (paced[k].strength < minS) {
              minS = paced[k].strength;
              weakestIdx = k;
            }
          }
          if (weakestIdx !== -1 && pk.strength > minS * 1.25) {
            paced.splice(weakestIdx, 1);
            paced.push(pk);
          }
        }
      }

      return paced;
    }

    _findClimaxWindows(features, minSpacingSec, maxWindows, minEnergyScale = 1.28) {
      const { energy, fps, numFrames, duration } = features;
      let avgEnergy = 0;
      for (let i = 0; i < numFrames; i++) avgEnergy += energy[i];
      avgEnergy /= Math.max(1, numFrames);

      const windows = [];
      const winFrames = Math.round(1.6 * fps);
      const step = Math.round(0.4 * fps);

      for (let f = Math.round(10 * fps); f < numFrames - winFrames - Math.round(4 * fps); f += step) {
        let sum = 0;
        for (let j = 0; j < winFrames; j++) sum += energy[f + j];
        const meanE = sum / winFrames;
        const t = f / fps;
        if (meanE > avgEnergy * minEnergyScale && t < duration - 4) {
          if (windows.length === 0 || t - windows[windows.length - 1].startTime >= minSpacingSec) {
            windows.push({
              startTime: Math.round(t * 1000) / 1000,
              endTime: Math.round((t + 1.5) * 1000) / 1000,
              energy: meanE
            });
            if (windows.length >= maxWindows) break;
          }
        }
      }
      return windows;
    }

    generateTaikoChart(features, difficulty = 'normal') {
      const preset = DIFFICULTY_PRESETS[difficulty] || DIFFICULTY_PRESETS.normal;
      const peaks = this._pickPeaks(features, difficulty);

      // Determine strength threshold for big notes (top ~10%)
      const sortedStrengths = peaks.map(p => p.strength).sort((a, b) => b - a);
      const bigIdx = Math.max(0, Math.floor(sortedStrengths.length * preset.bigChance) - 1);
      const bigThresh = sortedStrengths[bigIdx] || 999;

      let consecutiveSame = 0;
      let lastColor = null;
      let lastBigTime = -10;
      const notes = [];

      for (let i = 0; i < peaks.length; i++) {
        const pk = peaks[i];
        let isDon = pk.low * 1.15 >= pk.midHigh;

        // Rhythmic playability guard: avoid monotonous 5+ identical notes in a row
        const color = isDon ? 'don' : 'ka';
        if (color === lastColor) {
          consecutiveSame++;
          if (consecutiveSame >= 4) {
            isDon = !isDon;
            consecutiveSame = 0;
          }
        } else {
          consecutiveSame = 0;
        }
        const finalColor = isDon ? 'don' : 'ka';
        lastColor = finalColor;

        let type = finalColor;
        if (pk.strength >= bigThresh && pk.time - lastBigTime >= 3.5) {
          type = isDon ? 'big_don' : 'big_ka';
          lastBigTime = pk.time;
        }

        notes.push({
          id: i + 1,
          time: pk.time,
          type,
          hit: false,
          judged: false
        });
      }

      // Inject 1-3 drumroll windows in normal/hard
      if (preset.allowDrumroll && features.duration > 35) {
        const maxRolls = difficulty === 'hard' ? 3 : 2;
        const rolls = this._findClimaxWindows(features, 22, maxRolls, 1.32);
        for (const r of rolls) {
          // Remove notes overlapping the drumroll window + small buffer
          for (let j = notes.length - 1; j >= 0; j--) {
            if (notes[j].time >= r.startTime - 0.12 && notes[j].time <= r.endTime + 0.18) {
              notes.splice(j, 1);
            }
          }
          notes.push({
            id: Date.now() + Math.random(),
            time: r.startTime,
            endTime: r.endTime,
            type: 'drumroll',
            rollHits: 0,
            hit: false,
            judged: false
          });
        }
      }

      notes.sort((a, b) => a.time - b.time);
      notes.forEach((n, idx) => { n.id = idx + 1; });

      return {
        mode: 'taiko',
        difficulty,
        bpm: features.bpm,
        duration: features.duration,
        notes
      };
    }

    generateMuseDashChart(features, difficulty = 'normal') {
      const preset = DIFFICULTY_PRESETS[difficulty] || DIFFICULTY_PRESETS.normal;
      const peaks = this._pickPeaks(features, difficulty);
      const { energy, fps } = features;

      const sortedStrengths = peaks.map(p => p.strength).sort((a, b) => b - a);
      const doubleThresh = sortedStrengths[Math.max(0, Math.floor(sortedStrengths.length * 0.11) - 1)] || 999;

      let lastLane = 1;
      let sameLaneCount = 0;
      let lastDoubleTime = -10;
      let lastHoldEnd = -1;
      const notes = [];

      for (let i = 0; i < peaks.length; i++) {
        const pk = peaks[i];
        if (pk.time < lastHoldEnd + 0.14) continue;

        // Lane 0 = Air (Upper), Lane 1 = Ground (Lower)
        let lane = pk.low * 1.1 >= pk.midHigh ? 1 : 0;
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

        // Check for Double note (simultaneous Air + Ground) on strong accents
        if (difficulty !== 'easy' && pk.strength >= doubleThresh && pk.time - lastDoubleTime >= preset.doubleGap) {
          lastDoubleTime = pk.time;
          notes.push({
            id: notes.length + 1,
            time: pk.time,
            lane: 0,
            type: 'double',
            pairLane: 1,
            hit: false,
            judged: false
          });
          notes.push({
            id: notes.length + 2,
            time: pk.time,
            lane: 1,
            type: 'double',
            pairLane: 0,
            hit: false,
            judged: false
          });
          continue;
        }

        // Check for Hold note if energy stays elevated and next peak is > 0.65s away
        const nextPk = peaks[i + 1];
        const gapToNext = nextPk ? (nextPk.time - pk.time) : 2.0;
        if (gapToNext >= 0.72 && pk.energy > 0.045) {
          const checkFrame = Math.min(energy.length - 1, pk.frame + Math.round(0.45 * fps));
          if (energy[checkFrame] >= pk.energy * 0.78) {
            const holdDur = Math.min(1.25, Math.max(0.55, gapToNext - 0.22));
            const endTime = Math.round((pk.time + holdDur) * 1000) / 1000;
            lastHoldEnd = endTime;
            notes.push({
              id: notes.length + 1,
              time: pk.time,
              endTime,
              lane,
              type: 'hold',
              holding: false,
              completed: false,
              hit: false,
              judged: false
            });
            continue;
          }
        }

        notes.push({
          id: notes.length + 1,
          time: pk.time,
          lane,
          type: 'normal',
          hit: false,
          judged: false
        });
      }

      // Inject 1-2 Mash Boss sequences in normal/hard
      if (preset.allowMash && features.duration > 40) {
        const maxMash = difficulty === 'hard' ? 2 : 1;
        const climaxes = this._findClimaxWindows(features, 28, maxMash, 1.38);
        for (const c of climaxes) {
          for (let j = notes.length - 1; j >= 0; j--) {
            if (notes[j].time >= c.startTime - 0.15 && notes[j].time <= c.endTime + 0.22) {
              notes.splice(j, 1);
            }
          }
          notes.push({
            id: notes.length + 1,
            time: c.startTime,
            endTime: c.endTime,
            lane: 0,
            type: 'mash',
            hits: 0,
            hitsRequired: difficulty === 'hard' ? 14 : 9,
            hit: false,
            judged: false
          });
        }
      }

      notes.sort((a, b) => a.time - b.time || a.lane - b.lane);
      notes.forEach((n, idx) => { n.id = idx + 1; });

      return {
        mode: 'musedash',
        difficulty,
        bpm: features.bpm,
        duration: features.duration,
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
          // Reset runtime flags
          chart.notes = chart.notes.map(n => ({
            ...n,
            hit: false,
            judged: false,
            holding: false,
            completed: false,
            rollHits: 0,
            hits: 0
          }));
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
      } catch (e) {
        // Ignore quota exceeded gracefully
      }
    }
  }

  global.BeatAnalyzer = BeatAnalyzer;
  global.beatAnalyzer = new BeatAnalyzer();
})(window);

