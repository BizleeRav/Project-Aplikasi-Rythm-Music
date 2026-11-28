/**
 * AuraBeat Sound Engine
 * Low-latency Web Audio API playback + synthesized instant hitsounds + preview audio.
 */
(function (global) {
  'use strict';

  class SoundEngine {
    constructor() {
      this.audioCtx = null;
      this.musicGain = null;
      this.sfxGain = null;
      this.analyser = null;
      this.freqData = null;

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
      this._previewTimer = null;
    }

    initContext() {
      if (!this.audioCtx) {
        const Ctx = global.AudioContext || global.webkitAudioContext;
        this.audioCtx = new Ctx({ latencyHint: 'interactive' });

        this.musicGain = this.audioCtx.createGain();
        this.musicGain.gain.value = this.musicVolume;

        this.analyser = this.audioCtx.createAnalyser();
        this.analyser.fftSize = 128;
        this.analyser.smoothingTimeConstant = 0.78;
        this.freqData = new Uint8Array(this.analyser.frequencyBinCount);

        this.sfxGain = this.audioCtx.createGain();
        this.sfxGain.gain.value = this.sfxVolume;

        this.musicGain.connect(this.analyser);
        this.analyser.connect(this.audioCtx.destination);
        this.sfxGain.connect(this.audioCtx.destination);

        this._buildHitsounds();
      }
      if (this.audioCtx.state === 'suspended') {
        return this.audioCtx.resume();
      }
      return Promise.resolve();
    }

    _buildHitsounds() {
      const sr = this.audioCtx.sampleRate;

      const makeBuffer = (durSec, fn) => {
        const len = Math.floor(sr * durSec);
        const buf = this.audioCtx.createBuffer(1, len, sr);
        const data = buf.getChannelData(0);
        fn(data, len, sr);
        return buf;
      };

      // Taiko DON (warm center skin thump)
      this.sfxBuffers.don = makeBuffer(0.14, (d, len, sr) => {
        let phase = 0;
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          const freq = 165 * Math.exp(-t * 28) + 56;
          phase += (2 * Math.PI * freq) / sr;
          const env = Math.exp(-t * 24);
          const click = t < 0.008 ? (1 - t / 0.008) * 0.45 * Math.sin(2 * Math.PI * 520 * t) : 0;
          d[i] = Math.tanh((Math.sin(phase) * 0.9 + click) * env * 1.3) * 0.75;
        }
      });

      // Taiko KA (crisp wooden rim snap)
      this.sfxBuffers.ka = makeBuffer(0.09, (d, len, sr) => {
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          const env = Math.exp(-t * 48);
          const wood = Math.sin(2 * Math.PI * 980 * t) * 0.55 + Math.sin(2 * Math.PI * 1620 * t) * 0.45;
          const noise = (Math.random() * 2 - 1) * Math.exp(-t * 90) * 0.45;
          d[i] = (wood + noise) * env * 0.68;
        }
      });

      // Big DON
      this.sfxBuffers.bigDon = makeBuffer(0.19, (d, len, sr) => {
        let phase = 0;
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          const freq = 185 * Math.exp(-t * 22) + 50;
          phase += (2 * Math.PI * freq) / sr;
          const env = Math.exp(-t * 18);
          d[i] = Math.tanh(Math.sin(phase) * env * 1.65) * 0.82;
        }
      });

      // Big KA
      this.sfxBuffers.bigKa = makeBuffer(0.12, (d, len, sr) => {
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          const env = Math.exp(-t * 36);
          const wood = Math.sin(2 * Math.PI * 920 * t) * 0.55 + Math.sin(2 * Math.PI * 1480 * t) * 0.55;
          const noise = (Math.random() * 2 - 1) * Math.exp(-t * 70) * 0.45;
          d[i] = Math.tanh((wood + noise) * env * 1.4) * 0.78;
        }
      });

      // Muse Dash Air Slash
      this.sfxBuffers.dashAir = makeBuffer(0.10, (d, len, sr) => {
        let phase = 0;
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          const freq = 1100 * Math.exp(-t * 24) + 380;
          phase += (2 * Math.PI * freq) / sr;
          const env = Math.exp(-t * 42);
          const shimmer = Math.sin(2 * Math.PI * 2200 * t) * 0.25;
          d[i] = (Math.sin(phase) * 0.75 + shimmer) * env * 0.55;
        }
      });

      // Muse Dash Ground Punch
      this.sfxBuffers.dashGround = makeBuffer(0.11, (d, len, sr) => {
        let phase = 0;
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          const freq = 260 * Math.exp(-t * 34) + 75;
          phase += (2 * Math.PI * freq) / sr;
          const env = Math.exp(-t * 30);
          const snap = Math.sin(2 * Math.PI * 760 * t) * Math.exp(-t * 75) * 0.35;
          d[i] = Math.tanh((Math.sin(phase) * 0.85 + snap) * env * 1.35) * 0.72;
        }
      });

      // Metronome Tick (Calibration & Lead-in)
      this.sfxBuffers.tick = makeBuffer(0.06, (d, len, sr) => {
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          d[i] = Math.sin(2 * Math.PI * 1200 * t) * Math.exp(-t * 65) * 0.55;
        }
      });

      // Fever Activation Chime
      this.sfxBuffers.fever = makeBuffer(0.32, (d, len, sr) => {
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          const env = Math.exp(-t * 9);
          const chord = Math.sin(2 * Math.PI * 523.25 * t) +
                        Math.sin(2 * Math.PI * 659.25 * t) +
                        Math.sin(2 * Math.PI * 783.99 * t) +
                        Math.sin(2 * Math.PI * 1046.5 * t);
          d[i] = (chord / 4) * env * 0.55;
        }
      });

      // UI Click
      this.sfxBuffers.uiClick = makeBuffer(0.045, (d, len, sr) => {
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          d[i] = Math.sin(2 * Math.PI * 840 * t) * Math.exp(-t * 85) * 0.35;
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

    async loadFromUrl(url, onProgress) {
      await this.initContext();
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: Gagal mengunduh audio`);
      }

      const contentLength = Number(response.headers.get('Content-Length')) || 0;
      let arrayBuffer;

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

    startSong(buffer, leadInSec = 2.2) {
      this.stopSong();
      if (!this.audioCtx || !buffer) return;

      this.currentBuffer = buffer;
      const src = this.audioCtx.createBufferSource();
      src.buffer = buffer;
      src.connect(this.musicGain);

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
      const offsetSec = this.offsetMs / 1000;
      if (this.isPaused) {
        return this.pauseOffset - offsetSec;
      }
      if (!this.isPlaying) return 0;
      return (this.audioCtx.currentTime - this.startTime) - offsetSec;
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
      src.connect(this.musicGain);

      const resumeDelay = 0.35;
      const now = this.audioCtx.currentTime;

      if (this.pauseOffset < 0) {
        // Still during lead-in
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
      if (this.previewAudio) {
        this.previewAudio.volume = this.musicVolume * 0.65;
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
        if (i < 6) bass += v;
        else if (i < 24) mid += v;
      }
      return {
        bass: bass / 6,
        mid: mid / 18,
        avg: total / len,
        bins: this.freqData
      };
    }

    playPreview(url, onEnded) {
      this.stopPreview();
      const audio = new Audio();
      audio.crossOrigin = 'anonymous';
      audio.src = url;
      audio.volume = this.musicVolume * 0.65;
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

