/**
 * AuraBeat Audio Engine (Ported from AuraSound Audiophile DSP Architecture)
 * Chain:
 *   Source -> Dual-Stage Sub-Bass (48Hz/88Hz) -> 10-Band Precision EQ ->
 *   Mid-Side 3D Binaural Spatializer -> Dynamic Headroom -> SSL Bus Glue Compressor ->
 *   Analyser -> True-Peak Limiter -> Analog Tape Soft-Clipper -> Master Gain -> Destination
 *
 * SFX Hitsounds bypass the music compressor/limiter bus for crisp, 0ms tactile feedback,
 * and getSongTime() compensates hardware AudioContext outputLatency automatically.
 */
(function (global) {
  'use strict';

  const EQ_FREQUENCIES = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];

  const DESKTOP_PRESETS = {
    dolby: {
      label: 'Dolby Atmos',
      eq: [3.5, 4, 1.5, -1.5, -1, 0.5, 2, 2.5, 3.5, 4.5],
      bass: 3,
      width: 1.35,
      comp: { threshold: -12.0, ratio: 2.0, attack: 0.040, release: 0.19 }
    },
    nahimic: {
      label: 'Nahimic',
      eq: [2.5, 4.5, 2, -2, -1.5, 1, 3, 3.5, 3, 2.5],
      bass: 4,
      width: 1.20,
      comp: { threshold: -12.5, ratio: 2.1, attack: 0.038, release: 0.17 }
    },
    bassHeavy: {
      label: 'Bass Extreme',
      eq: [5.5, 6.5, 3, -2.5, -1.5, 0.5, 2, 2.5, 3, 2.5],
      bass: 7,
      width: 1.10,
      comp: { threshold: -11.5, ratio: 2.2, attack: 0.042, release: 0.18 }
    },
    vocal: {
      label: 'Vocal Studio',
      eq: [-1.5, 0, 1, -1.5, 0, 2.5, 3.5, 2.5, 2, 3],
      bass: 1,
      width: 1.08,
      comp: { threshold: -9.0, ratio: 1.6, attack: 0.030, release: 0.20 }
    },
    electronic: {
      label: 'Electronic',
      eq: [4.5, 5.5, 2, -2, -2.5, 0, 2.5, 3.5, 4, 4.5],
      bass: 5.5,
      width: 1.30,
      comp: { threshold: -12.0, ratio: 2.1, attack: 0.036, release: 0.17 }
    },
    flat: {
      label: 'Flat Reference',
      eq: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      bass: 0,
      width: 1.0,
      comp: { threshold: -6.0, ratio: 1.2, attack: 0.045, release: 0.22 }
    }
  };

  const MOBILE_PRESETS = {
    dolby: {
      label: 'Dolby Atmos',
      eq: [4.5, 5.5, 2, -2, -1.5, 1, 3, 3.5, 4.5, 5.5],
      bass: 4,
      width: 1.50,
      comp: { threshold: -11.0, ratio: 1.9, attack: 0.035, release: 0.18 }
    },
    nahimic: {
      label: 'Nahimic',
      eq: [3, 5.5, 2.5, -2.5, -1.5, 1.5, 4, 4.5, 3.5, 3],
      bass: 5,
      width: 1.25,
      comp: { threshold: -11.5, ratio: 2.0, attack: 0.032, release: 0.16 }
    },
    bassHeavy: {
      label: 'Bass Extreme',
      eq: [6.5, 8, 4, -3, -2, 1, 2.5, 3, 3.5, 3],
      bass: 8,
      width: 1.12,
      comp: { threshold: -10.5, ratio: 2.1, attack: 0.038, release: 0.17 }
    },
    vocal: {
      label: 'Vocal Studio',
      eq: [-2, 0, 1.5, -2, 0.5, 3.5, 4.5, 3, 2.5, 3.5],
      bass: 1,
      width: 1.08,
      comp: { threshold: -8.5, ratio: 1.6, attack: 0.028, release: 0.19 }
    },
    electronic: {
      label: 'Electronic',
      eq: [5.5, 7, 2.5, -2.5, -3, 0.5, 3.5, 4.5, 5, 5.5],
      bass: 6.5,
      width: 1.40,
      comp: { threshold: -11.0, ratio: 2.0, attack: 0.032, release: 0.16 }
    },
    flat: {
      label: 'Flat Reference',
      eq: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      bass: 0,
      width: 1.0,
      comp: { threshold: -6.0, ratio: 1.2, attack: 0.045, release: 0.22 }
    }
  };

  class SoundEngine {
    constructor() {
      this.isMobile = Boolean(global.AuraBeatAndroid) ||
        /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '');

      this.audioCtx = null;
      this.musicInput = null;
      this.musicGain = null;
      this.sfxGain = null;
      this.analyser = null;
      this.freqData = null;

      // AuraSound DSP Nodes
      this.subBassDeepNode = null;
      this.subBassPunchNode = null;
      this.eqFilters = [];
      this.baseSideGain = null;
      this.extraSideGain = null;
      this.crossfeedGainL = null;
      this.crossfeedGainR = null;
      this.preGainNode = null;
      this.glueCompressor = null;
      this.peakLimiter = null;
      this.softClipperNode = null;

      this.activePresetName = 'dolby';
      this.currentBuffer = null;
      this.sourceNode = null;
      this.startTime = 0;
      this.pauseOffset = 0;
      this.isPlaying = false;
      this.isPaused = false;

      this.musicVolume = 0.85;
      this.sfxVolume = 0.85;
      this.offsetMs = 0;

      this.sfxBuffers = {};
      this.previewAudio = null;
      this.previewSource = null;
      this._previewTimer = null;
    }

    getPresetTable() {
      return this.isMobile ? MOBILE_PRESETS : DESKTOP_PRESETS;
    }

    getPresetList() {
      const table = this.getPresetTable();
      return Object.keys(table).map(key => ({ key, label: table[key].label }));
    }

    _createSoftClipCurve() {
      const samples = 4096;
      const curve = new Float32Array(samples);
      for (let i = 0; i < samples; i++) {
        const x = (i * 2) / (samples - 1) - 1;
        if (x < -1) curve[i] = -0.99;
        else if (x > 1) curve[i] = 0.99;
        else if (x > 0.82) curve[i] = 0.82 + 0.17 * Math.tanh((x - 0.82) / 0.17);
        else if (x < -0.82) curve[i] = -0.82 + 0.17 * Math.tanh((x + 0.82) / 0.17);
        else curve[i] = x;
      }
      return curve;
    }

    _computeHeadroomGain(preset) {
      const bassDb = preset.bass || 0;
      const eq = preset.eq || [];
      const peakEq = eq.reduce((mx, g) => Math.max(mx, g || 0), 0);
      const totalBoostDb = Math.max(0, bassDb * 0.48 + peakEq * 0.35);
      const attenDb = -Math.min(7.5, totalBoostDb * 0.45);
      return Math.pow(10, attenDb / 20);
    }

    initContext() {
      if (!this.audioCtx) {
        const Ctx = global.AudioContext || global.webkitAudioContext;
        this.audioCtx = new Ctx({ latencyHint: 'interactive' });

        const table = this.getPresetTable();
        const preset = table[this.activePresetName] || table.dolby;

        // 1. Sub-Bass Dual Stage
        const subDeepFreq = this.isMobile ? 55 : 48;
        const subDeepScale = this.isMobile ? 0.65 : 0.55;
        const subPunchFreq = this.isMobile ? 92 : 88;
        const subPunchQ = this.isMobile ? 1.65 : 1.85;
        const subPunchScale = this.isMobile ? 0.58 : 0.42;

        this.subBassDeepNode = this.audioCtx.createBiquadFilter();
        this.subBassDeepNode.type = 'lowshelf';
        this.subBassDeepNode.frequency.value = subDeepFreq;
        this.subBassDeepNode.gain.value = preset.bass * subDeepScale;

        this.subBassPunchNode = this.audioCtx.createBiquadFilter();
        this.subBassPunchNode.type = 'peaking';
        this.subBassPunchNode.frequency.value = subPunchFreq;
        this.subBassPunchNode.Q.value = subPunchQ;
        this.subBassPunchNode.gain.value = preset.bass * subPunchScale;

        // 2. 10-Band Precision EQ
        this.eqFilters = EQ_FREQUENCIES.map((freq, idx) => {
          const f = this.audioCtx.createBiquadFilter();
          if (idx === 0) f.type = 'lowshelf';
          else if (idx === EQ_FREQUENCIES.length - 1) f.type = 'highshelf';
          else {
            f.type = 'peaking';
            f.Q.value = (freq === 64 || freq === 125) ? 1.45 : (freq >= 4000 ? 1.55 : 1.41);
          }
          f.frequency.value = freq;
          f.gain.value = preset.eq[idx] || 0;
          return f;
        });

        // 3. True Mid-Side 3D Binaural Spatializer
        const splitter = this.audioCtx.createChannelSplitter(2);
        const merger = this.audioCtx.createChannelMerger(2);

        const midGainL = this.audioCtx.createGain();
        const midGainR = this.audioCtx.createGain();
        midGainL.gain.value = 0.5;
        midGainR.gain.value = 0.5;

        const sideGainL = this.audioCtx.createGain();
        const sideGainR = this.audioCtx.createGain();
        sideGainL.gain.value = 0.5;
        sideGainR.gain.value = -0.5;

        const baseWidth = Math.min(1.0, preset.width);
        const extraWidth = Math.max(0.0, preset.width - 1.0);

        this.baseSideGain = this.audioCtx.createGain();
        this.baseSideGain.gain.value = baseWidth;

        const baseSideInv = this.audioCtx.createGain();
        baseSideInv.gain.value = -1.0;

        const sideHPF = this.audioCtx.createBiquadFilter();
        sideHPF.type = 'highpass';
        sideHPF.frequency.value = 130;
        sideHPF.Q.value = 0.707;

        this.extraSideGain = this.audioCtx.createGain();
        this.extraSideGain.gain.value = extraWidth;

        const extraSideInv = this.audioCtx.createGain();
        extraSideInv.gain.value = -1.0;

        const binauralFilter = this.audioCtx.createBiquadFilter();
        binauralFilter.type = 'lowpass';
        binauralFilter.frequency.value = 6500;
        binauralFilter.Q.value = 0.707;

        const delayL = this.audioCtx.createDelay(0.05);
        delayL.delayTime.value = 0.011;
        const delayR = this.audioCtx.createDelay(0.05);
        delayR.delayTime.value = 0.015;

        const crossAmt = extraWidth > 0 ? Math.min(0.18, extraWidth * 0.18) : 0.0;
        this.crossfeedGainL = this.audioCtx.createGain();
        this.crossfeedGainL.gain.value = crossAmt;
        this.crossfeedGainR = this.audioCtx.createGain();
        this.crossfeedGainR.gain.value = -crossAmt;

        splitter.connect(midGainL, 0);
        splitter.connect(midGainR, 1);
        splitter.connect(sideGainL, 0);
        splitter.connect(sideGainR, 1);

        sideGainL.connect(this.baseSideGain);
        sideGainR.connect(this.baseSideGain);
        sideGainL.connect(sideHPF);
        sideGainR.connect(sideHPF);
        sideHPF.connect(this.extraSideGain);

        midGainL.connect(merger, 0, 0);
        midGainR.connect(merger, 0, 0);
        this.baseSideGain.connect(merger, 0, 0);
        this.extraSideGain.connect(merger, 0, 0);

        midGainL.connect(merger, 0, 1);
        midGainR.connect(merger, 0, 1);
        this.baseSideGain.connect(baseSideInv);
        baseSideInv.connect(merger, 0, 1);
        this.extraSideGain.connect(extraSideInv);
        extraSideInv.connect(merger, 0, 1);

        sideHPF.connect(binauralFilter);
        binauralFilter.connect(delayL);
        binauralFilter.connect(delayR);
        delayL.connect(this.crossfeedGainL);
        delayR.connect(this.crossfeedGainR);
        this.crossfeedGainL.connect(merger, 0, 0);
        this.crossfeedGainR.connect(merger, 0, 1);

        // 4. Headroom + Bus Glue Compressor + Analyser + Peak Limiter + Soft Clipper + Master Gain
        this.preGainNode = this.audioCtx.createGain();
        this.preGainNode.gain.value = this._computeHeadroomGain(preset);

        this.glueCompressor = this.audioCtx.createDynamicsCompressor();
        this.glueCompressor.threshold.value = preset.comp.threshold;
        this.glueCompressor.knee.value = 16.0;
        this.glueCompressor.ratio.value = preset.comp.ratio;
        this.glueCompressor.attack.value = preset.comp.attack;
        this.glueCompressor.release.value = preset.comp.release;

        this.analyser = this.audioCtx.createAnalyser();
        this.analyser.fftSize = 256;
        this.analyser.smoothingTimeConstant = 0.84;
        this.freqData = new Uint8Array(this.analyser.frequencyBinCount);

        this.peakLimiter = this.audioCtx.createDynamicsCompressor();
        this.peakLimiter.threshold.value = -1.5;
        this.peakLimiter.knee.value = 6.0;
        this.peakLimiter.ratio.value = 16.0;
        this.peakLimiter.attack.value = 0.015;
        this.peakLimiter.release.value = 0.15;

        this.softClipperNode = this.audioCtx.createWaveShaper();
        this.softClipperNode.curve = this._createSoftClipCurve();
        this.softClipperNode.oversample = '2x';

        this.musicGain = this.audioCtx.createGain();
        this.musicGain.gain.value = this.musicVolume;

        // Wire full chain
        this.musicInput = this.subBassDeepNode;
        this.subBassDeepNode.connect(this.subBassPunchNode);
        let prev = this.subBassPunchNode;
        for (const f of this.eqFilters) {
          prev.connect(f);
          prev = f;
        }
        prev.connect(splitter);
        merger.connect(this.preGainNode);
        this.preGainNode.connect(this.glueCompressor);
        this.glueCompressor.connect(this.analyser);
        this.analyser.connect(this.peakLimiter);
        this.peakLimiter.connect(this.softClipperNode);
        this.softClipperNode.connect(this.musicGain);
        this.musicGain.connect(this.audioCtx.destination);

        // Zero-latency direct SFX bus
        this.sfxGain = this.audioCtx.createGain();
        this.sfxGain.gain.value = this.sfxVolume;
        this.sfxGain.connect(this.audioCtx.destination);

        this._buildHitsounds();
      }
      if (this.audioCtx.state === 'suspended') {
        return this.audioCtx.resume();
      }
      return Promise.resolve();
    }

    applyPreset(presetName) {
      const table = this.getPresetTable();
      const key = table[presetName] ? presetName : 'dolby';
      this.activePresetName = key;
      const preset = table[key];

      if (!this.audioCtx || !this.subBassDeepNode) return;
      const now = this.audioCtx.currentTime;
      const subDeepScale = this.isMobile ? 0.65 : 0.55;
      const subPunchScale = this.isMobile ? 0.58 : 0.42;

      this.subBassDeepNode.gain.setTargetAtTime(preset.bass * subDeepScale, now, 0.03);
      this.subBassPunchNode.gain.setTargetAtTime(preset.bass * subPunchScale, now, 0.03);

      this.eqFilters.forEach((f, idx) => {
        f.gain.setTargetAtTime(preset.eq[idx] || 0, now, 0.03);
      });

      const baseW = Math.min(1.0, preset.width);
      const extraW = Math.max(0.0, preset.width - 1.0);
      const crossAmt = extraW > 0 ? Math.min(0.18, extraW * 0.18) : 0.0;
      this.baseSideGain.gain.setTargetAtTime(baseW, now, 0.03);
      this.extraSideGain.gain.setTargetAtTime(extraW, now, 0.03);
      this.crossfeedGainL.gain.setTargetAtTime(crossAmt, now, 0.03);
      this.crossfeedGainR.gain.setTargetAtTime(-crossAmt, now, 0.03);

      this.preGainNode.gain.setTargetAtTime(this._computeHeadroomGain(preset), now, 0.03);
      this.glueCompressor.threshold.setTargetAtTime(preset.comp.threshold, now, 0.04);
      this.glueCompressor.ratio.setTargetAtTime(preset.comp.ratio, now, 0.04);
      this.glueCompressor.attack.setTargetAtTime(preset.comp.attack, now, 0.04);
      this.glueCompressor.release.setTargetAtTime(preset.comp.release, now, 0.04);
    }

    _buildHitsounds() {
      const sr = this.audioCtx.sampleRate;
      const makeBuffer = (durSec, fn) => {
        const len = Math.floor(sr * durSec);
        const buf = this.audioCtx.createBuffer(1, len, sr);
        fn(buf.getChannelData(0), len, sr);
        return buf;
      };

      // Crystalline Perfect Hit (Desktop Cursor Gameplay)
      this.sfxBuffers.hitPerfect = makeBuffer(0.09, (d, len, sr) => {
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          const env = Math.exp(-t * 48);
          const chime = Math.sin(2 * Math.PI * 1046.5 * t) * 0.42 +
                        Math.sin(2 * Math.PI * 1567.98 * t) * 0.25;
          const tap = Math.sin(2 * Math.PI * 240 * Math.exp(-t * 40) * t) * Math.exp(-t * 60) * 0.55;
          d[i] = (chime + tap) * env * 0.55;
        }
      });

      this.sfxBuffers.hitGood = makeBuffer(0.075, (d, len, sr) => {
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          const env = Math.exp(-t * 58);
          d[i] = (Math.sin(2 * Math.PI * 660 * t) * 0.45 + Math.sin(2 * Math.PI * 330 * t) * 0.35) * env * 0.48;
        }
      });

      this.sfxBuffers.sliderTick = makeBuffer(0.045, (d, len, sr) => {
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          d[i] = Math.sin(2 * Math.PI * 1320 * t) * Math.exp(-t * 85) * 0.28;
        }
      });

      this.sfxBuffers.spinTick = makeBuffer(0.055, (d, len, sr) => {
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          d[i] = Math.sin(2 * Math.PI * 1760 * t) * Math.exp(-t * 70) * 0.34;
        }
      });

      // Muse Dash Air Slash & Ground Punch
      this.sfxBuffers.dashAir = makeBuffer(0.095, (d, len, sr) => {
        let phase = 0;
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          const freq = 1120 * Math.exp(-t * 25) + 390;
          phase += (2 * Math.PI * freq) / sr;
          const env = Math.exp(-t * 42);
          d[i] = (Math.sin(phase) * 0.72 + Math.sin(2 * Math.PI * 2100 * t) * 0.22) * env * 0.52;
        }
      });

      this.sfxBuffers.dashGround = makeBuffer(0.105, (d, len, sr) => {
        let phase = 0;
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          const freq = 250 * Math.exp(-t * 34) + 72;
          phase += (2 * Math.PI * freq) / sr;
          const env = Math.exp(-t * 30);
          const snap = Math.sin(2 * Math.PI * 760 * t) * Math.exp(-t * 75) * 0.32;
          d[i] = Math.tanh((Math.sin(phase) * 0.85 + snap) * env * 1.3) * 0.68;
        }
      });

      this.sfxBuffers.tick = makeBuffer(0.055, (d, len, sr) => {
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          d[i] = Math.sin(2 * Math.PI * 1200 * t) * Math.exp(-t * 68) * 0.52;
        }
      });

      this.sfxBuffers.fever = makeBuffer(0.32, (d, len, sr) => {
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          const env = Math.exp(-t * 9);
          const chord = Math.sin(2 * Math.PI * 523.25 * t) +
                        Math.sin(2 * Math.PI * 659.25 * t) +
                        Math.sin(2 * Math.PI * 783.99 * t) +
                        Math.sin(2 * Math.PI * 1046.5 * t);
          d[i] = (chord / 4) * env * 0.5;
        }
      });

      this.sfxBuffers.uiClick = makeBuffer(0.04, (d, len, sr) => {
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          d[i] = Math.sin(2 * Math.PI * 880 * t) * Math.exp(-t * 90) * 0.30;
        }
      });
    }

    playSfx(name, gainScale = 1.0) {
      if (!this.audioCtx || !this.sfxBuffers[name] || this.sfxVolume <= 0.001) return;
      try {
        const src = this.audioCtx.createBufferSource();
        src.buffer = this.sfxBuffers[name];
        if (gainScale !== 1.0) {
          const g = this.audioCtx.createGain();
          g.gain.value = gainScale;
          src.connect(g);
          g.connect(this.sfxGain);
        } else {
          src.connect(this.sfxGain);
        }
        src.start();
      } catch (e) {}
    }

    async _openAudioDb() {
      if (typeof indexedDB === 'undefined') return null;
      return new Promise((resolve) => {
        try {
          const req = indexedDB.open('aurabeat_audio_db', 1);
          req.onupgradeneeded = (e) => {
            const db = e.target.result;
            if (!db.objectStoreNames.contains('tracks')) {
              db.createObjectStore('tracks', { keyPath: 'id' });
            }
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null);
        } catch (e) {
          resolve(null);
        }
      });
    }

    async _getCachedAudioBytes(trackKey) {
      try {
        const db = await this._openAudioDb();
        if (!db) return null;
        return await new Promise((resolve) => {
          try {
            const tx = db.transaction('tracks', 'readonly');
            const req = tx.objectStore('tracks').get(trackKey);
            req.onsuccess = () => {
              const row = req.result;
              resolve(row && row.buffer ? row.buffer : null);
            };
            req.onerror = () => resolve(null);
          } catch (e) {
            resolve(null);
          }
        });
      } catch (e) {
        return null;
      }
    }

    async _putCachedAudioBytes(trackKey, arrayBuffer) {
      try {
        if (!arrayBuffer || arrayBuffer.byteLength < 1024) return;
        const db = await this._openAudioDb();
        if (!db) return;
        await new Promise((resolve) => {
          try {
            const tx = db.transaction('tracks', 'readwrite');
            const store = tx.objectStore('tracks');
            store.put({ id: trackKey, buffer: arrayBuffer, ts: Date.now() });
            const allReq = store.getAll();
            allReq.onsuccess = () => {
              const rows = Array.isArray(allReq.result) ? allReq.result : [];
              if (rows.length > 10) {
                rows.sort((a, b) => (a.ts || 0) - (b.ts || 0));
                const excess = rows.length - 10;
                for (let i = 0; i < excess; i++) {
                  if (rows[i] && rows[i].id && rows[i].id !== trackKey) {
                    store.delete(rows[i].id);
                  }
                }
              }
            };
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
          } catch (e) {
            resolve();
          }
        });
      } catch (e) {}
    }

    _extractTrackCacheKey(url) {
      try {
        const parsed = new URL(url, global.location ? global.location.href : 'http://localhost');
        return parsed.searchParams.get('id') || url;
      } catch (e) {
        return url;
      }
    }

    async loadFromUrl(url, onProgress) {
      await this.initContext();
      const trackKey = this._extractTrackCacheKey(url);
      let arrayBuffer = await this._getCachedAudioBytes(trackKey);

      if (arrayBuffer) {
        if (onProgress) onProgress(arrayBuffer.byteLength, arrayBuffer.byteLength, 96);
      } else {
        const response = await fetch(url);
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}: Gagal mengunduh audio`);
        }

        const contentLength = Number(response.headers.get('Content-Length')) || 0;

        if (response.body && typeof response.body.getReader === 'function') {
          const reader = response.body.getReader();
          const chunks = [];
          let received = 0;
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(value);
            received += value.byteLength;
            if (onProgress) {
              const pct = contentLength > 0 ? Math.min(95, Math.round((received / contentLength) * 95)) : null;
              onProgress(received, contentLength, pct);
            }
          }
          const totalBytes = chunks.reduce((acc, c) => acc + c.byteLength, 0);
          const merged = new Uint8Array(totalBytes);
          let offset = 0;
          for (const c of chunks) {
            merged.set(c, offset);
            offset += c.byteLength;
          }
          arrayBuffer = merged.buffer;
        } else {
          arrayBuffer = await response.arrayBuffer();
        }

        // Persist in IndexedDB before decodeAudioData detaches the ArrayBuffer
        await this._putCachedAudioBytes(trackKey, arrayBuffer);
      }

      if (onProgress) onProgress(arrayBuffer.byteLength, arrayBuffer.byteLength, 98);
      const decoded = await this.audioCtx.decodeAudioData(arrayBuffer);
      if (onProgress) onProgress(arrayBuffer.byteLength, arrayBuffer.byteLength, 100);
      this.currentBuffer = decoded;
      return decoded;
    }

    async loadFromFile(file) {
      await this.initContext();
      const arrayBuffer = await file.arrayBuffer();
      const decoded = await this.audioCtx.decodeAudioData(arrayBuffer);
      this.currentBuffer = decoded;
      return decoded;
    }

    startSong(buffer, leadInSec = 2.0) {
      this.stopSong();
      if (!this.audioCtx || !buffer) return;

      this.currentBuffer = buffer;
      const src = this.audioCtx.createBufferSource();
      src.buffer = buffer;
      src.connect(this.musicInput);

      const now = this.audioCtx.currentTime;
      const scheduledStart = now + leadInSec;
      src.start(scheduledStart);

      this.sourceNode = src;
      this.startTime = scheduledStart;
      this.pauseOffset = 0;
      this.isPlaying = true;
      this.isPaused = false;
    }

    getSongTime() {
      if (!this.audioCtx) return 0;
      const hwLatency = Number(this.audioCtx.outputLatency || this.audioCtx.baseLatency || 0);
      const totalOffset = hwLatency + (this.offsetMs / 1000);
      if (this.isPaused) {
        return this.pauseOffset - totalOffset;
      }
      if (!this.isPlaying) return 0;
      return (this.audioCtx.currentTime - this.startTime) - totalOffset;
    }

    pauseSong() {
      if (!this.isPlaying || this.isPaused || !this.audioCtx) return;
      this.pauseOffset = this.audioCtx.currentTime - this.startTime;
      if (this.sourceNode) {
        try { this.sourceNode.stop(); } catch (e) {}
        this.sourceNode.disconnect();
        this.sourceNode = null;
      }
      this.isPaused = true;
      this.isPlaying = false;
    }

    resumeSong() {
      if (!this.isPaused || !this.audioCtx || !this.currentBuffer) return;
      const src = this.audioCtx.createBufferSource();
      src.buffer = this.currentBuffer;
      src.connect(this.musicInput);

      const resumeDelay = 0.35;
      const now = this.audioCtx.currentTime;
      if (this.pauseOffset < 0) {
        const remainingLead = -this.pauseOffset + resumeDelay;
        src.start(now + remainingLead);
        this.startTime = now + remainingLead;
      } else {
        const songPos = Math.min(this.pauseOffset, Math.max(0, this.currentBuffer.duration - 0.05));
        src.start(now + resumeDelay, songPos);
        this.startTime = (now + resumeDelay) - songPos;
      }
      this.sourceNode = src;
      this.isPaused = false;
      this.isPlaying = true;
    }

    stopSong() {
      if (this.sourceNode) {
        try { this.sourceNode.stop(); } catch (e) {}
        try { this.sourceNode.disconnect(); } catch (e) {}
        this.sourceNode = null;
      }
      this.isPlaying = false;
      this.isPaused = false;
      this.pauseOffset = 0;
    }

    setMusicVolume(vol) {
      this.musicVolume = Math.max(0, Math.min(1, Number(vol)));
      if (this.musicGain && this.audioCtx) {
        this.musicGain.gain.setTargetAtTime(this.musicVolume, this.audioCtx.currentTime, 0.02);
      }
      if (this.previewAudio && !this.previewSource) {
        this.previewAudio.volume = this.musicVolume * 0.7;
      }
    }

    setSfxVolume(vol) {
      this.sfxVolume = Math.max(0, Math.min(1, Number(vol)));
      if (this.sfxGain && this.audioCtx) {
        this.sfxGain.gain.setTargetAtTime(this.sfxVolume, this.audioCtx.currentTime, 0.02);
      }
    }

    setOffsetMs(ms) {
      this.offsetMs = Number(ms) || 0;
    }

    getEnergySpectrum() {
      if (!this.analyser || !this.freqData) return { bass: 0, mid: 0, avg: 0, bins: null };
      this.analyser.getByteFrequencyData(this.freqData);
      let bass = 0;
      let mid = 0;
      let total = 0;
      const len = this.freqData.length;
      for (let i = 0; i < len; i++) {
        const v = this.freqData[i] / 255;
        total += v;
        if (i < 10) bass += v;
        else if (i < 42) mid += v;
      }
      return {
        bass: bass / 10,
        mid: mid / 32,
        avg: total / len,
        bins: this.freqData
      };
    }

    async playPreview(url, onEnded) {
      this.stopPreview();
      try { await this.initContext(); } catch (e) {}

      const audio = new Audio();
      audio.crossOrigin = 'anonymous';
      audio.src = url;
      audio.volume = 0.85;

      try {
        if (this.audioCtx && this.musicInput) {
          const src = this.audioCtx.createMediaElementSource(audio);
          src.connect(this.musicInput);
          this.previewSource = src;
        }
      } catch (e) {
        audio.volume = this.musicVolume * 0.7;
      }

      audio.onended = () => {
        this.stopPreview();
        if (onEnded) onEnded();
      };
      audio.onerror = () => {
        this.stopPreview();
        if (onEnded) onEnded();
      };
      audio.play().catch(() => {
        if (onEnded) onEnded();
      });

      this.previewAudio = audio;
      this._previewTimer = setTimeout(() => {
        this.stopPreview();
        if (onEnded) onEnded();
      }, 28000);
    }

    stopPreview() {
      if (this._previewTimer) {
        clearTimeout(this._previewTimer);
        this._previewTimer = null;
      }
      if (this.previewSource) {
        try { this.previewSource.disconnect(); } catch (e) {}
        this.previewSource = null;
      }
      if (this.previewAudio) {
        try {
          this.previewAudio.pause();
          this.previewAudio.src = '';
        } catch (e) {}
        this.previewAudio = null;
      }
    }
  }

  global.SoundEngine = SoundEngine;
  global.soundEngine = new SoundEngine();
})(window);
