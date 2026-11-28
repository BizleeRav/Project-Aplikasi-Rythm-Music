/**
 * AuraBeat App Controller
 * Connects YT Music search/streaming, DSP beatmap generation, Taiko & Muse Dash gameplay,
 * offset calibration, and local high-score persistence.
 */
(function (global) {
  'use strict';

  const SETTINGS_KEY = 'aurabeat_settings_v1';
  const SCORES_KEY = 'aurabeat_scores_v1';

  const isMobileEnv = Boolean(global.AuraBeatAndroid) ||
    /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '') ||
    (window.innerWidth <= 920 && 'ontouchstart' in window);

  const defaultSettings = {
    offsetMs: 0,
    noteSpeed: 1.0,
    musicVolume: 85,
    sfxVolume: 85,
    swapTouch: false,
    noFail: false,
    serverUrl: ''
  };

  const state = {
    tracks: [],
    selectedTrack: null,
    mode: isMobileEnv ? 'musedash' : 'taiko',
    difficulty: 'normal',
    genre: 'anime',
    previewingId: null,
    engine: null,
    lastBuffer: null,
    lastTrackKey: null,
    settings: loadSettings(),
    scores: loadScores()
  };

  function loadSettings() {
    try {
      const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
      return { ...defaultSettings, ...saved };
    } catch (e) {
      return { ...defaultSettings };
    }
  }

  function saveSettings() {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings));
    } catch (e) {}
  }

  function loadScores() {
    try {
      return JSON.parse(localStorage.getItem(SCORES_KEY) || '{}');
    } catch (e) {
      return {};
    }
  }

  function saveScore(trackId, mode, diff, result) {
    const key = `${trackId}_${mode}_${diff}`;
    const prev = state.scores[key];
    const isNewBest = !prev || result.score > prev.score;
    if (isNewBest) {
      state.scores[key] = {
        score: result.score,
        accuracy: result.accuracy,
        maxCombo: result.maxCombo,
        grade: computeGrade(result.accuracy, result.failed)
      };
      try {
        localStorage.setItem(SCORES_KEY, JSON.stringify(state.scores));
      } catch (e) {}
    }
    return isNewBest;
  }

  function getBestScore(trackId, mode, diff) {
    return state.scores[`${trackId}_${mode}_${diff}`] || null;
  }

  function computeGrade(acc, failed) {
    if (failed) return 'F';
    if (acc >= 98) return 'S+';
    if (acc >= 93) return 'S';
    if (acc >= 85) return 'A';
    if (acc >= 75) return 'B';
    if (acc >= 60) return 'C';
    return 'D';
  }

  function getApiBase() {
    const custom = (state.settings.serverUrl || '').trim().replace(/\/+$/, '');
    if (custom && /^https?:\/\//i.test(custom)) return custom;
    return '';
  }

  function showToast(msg) {
    const container = document.getElementById('toast-container');
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    container.appendChild(el);
    setTimeout(() => { el.remove(); }, 2800);
  }

  // ---- DOM References ----
  const dom = {
    titlebar: document.getElementById('electron-titlebar'),
    lobby: document.getElementById('screen-lobby'),
    game: document.getElementById('screen-game'),
    canvas: document.getElementById('game-canvas'),
    trackList: document.getElementById('track-list'),
    searchForm: document.getElementById('search-form'),
    searchInput: document.getElementById('search-input'),
    genreTabs: document.getElementById('genre-tabs'),
    localInput: document.getElementById('local-file-input'),
    selCover: document.getElementById('sel-cover'),
    selTitle: document.getElementById('sel-title'),
    selArtist: document.getElementById('sel-artist'),
    selDuration: document.getElementById('sel-duration'),
    selBest: document.getElementById('sel-best'),
    btnPreview: document.getElementById('btn-preview-toggle'),
    btnPlay: document.getElementById('btn-play'),
    modeHint: document.getElementById('mode-controls-hint'),

    overlayAnalyzing: document.getElementById('overlay-analyzing'),
    anaCover: document.getElementById('ana-cover'),
    anaTitle: document.getElementById('ana-title'),
    anaStatus: document.getElementById('ana-status'),
    anaBar: document.getElementById('ana-progress-bar'),

    hudTitle: document.getElementById('hud-title'),
    hudBadge: document.getElementById('hud-mode-badge'),
    hudCombo: document.getElementById('hud-combo'),
    hudScore: document.getElementById('hud-score'),
    hudAcc: document.getElementById('hud-acc'),
    hudBars: document.getElementById('hud-musedash-bars'),
    hudHpFill: document.getElementById('hud-hp-fill'),
    hudFeverFill: document.getElementById('hud-fever-fill'),

    modalPause: document.getElementById('modal-pause'),
    modalResult: document.getElementById('modal-result'),
    modalSettings: document.getElementById('modal-settings')
  };

  function init() {
    // Electron titlebar integration
    if (global.electronAPI && global.electronAPI.isElectron) {
      document.body.classList.add('has-titlebar');
      dom.titlebar.classList.remove('hidden');
      document.getElementById('btn-win-min').onclick = () => global.electronAPI.minimize();
      document.getElementById('btn-win-max').onclick = () => global.electronAPI.maximize();
      document.getElementById('btn-win-close').onclick = () => global.electronAPI.close();
    }

    // Apply initial audio settings
    global.soundEngine.setMusicVolume(state.settings.musicVolume / 100);
    global.soundEngine.setSfxVolume(state.settings.sfxVolume / 100);
    global.soundEngine.setOffsetMs(state.settings.offsetMs);

    syncModeUI();
    bindEvents();
    loadTrending(state.genre);
    initAutoUpdater();
  }

  function syncModeUI() {
    document.querySelectorAll('#mode-selector .seg-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.mode === state.mode);
    });
    dom.modeHint.textContent = state.mode === 'taiko'
      ? 'Laptop Taiko: [F]/[J] Don (Merah) • [D]/[K] Ka (Biru)'
      : 'HP Muse Dash: Tap Kiri = Atas (Air) • Tap Kanan = Bawah (Ground)';
    updateBestDisplay();
  }

  function updateBestDisplay() {
    if (!state.selectedTrack) {
      dom.selBest.textContent = 'Best: -';
      return;
    }
    const best = getBestScore(state.selectedTrack.id, state.mode, state.difficulty);
    dom.selBest.textContent = best ? `Best: ${best.grade} (${best.score.toLocaleString()})` : 'Best: Belum ada';
  }

  function bindEvents() {
    dom.searchForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const q = dom.searchInput.value.trim();
      if (!q) return;
      searchTracks(q);
    });

    dom.genreTabs.addEventListener('click', (e) => {
      const btn = e.target.closest('.genre-pill');
      if (!btn) return;
      document.querySelectorAll('.genre-pill').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.genre = btn.dataset.genre;
      loadTrending(state.genre);
    });

    document.getElementById('mode-selector').addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      state.mode = btn.dataset.mode;
      syncModeUI();
    });

    document.getElementById('diff-selector').addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      document.querySelectorAll('#diff-selector .seg-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.difficulty = btn.dataset.diff;
      updateBestDisplay();
    });

    dom.btnPreview.addEventListener('click', togglePreview);
    dom.btnPlay.addEventListener('click', startSelectedTrack);

    // Local MP3/WAV upload
    dom.localInput.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        await global.soundEngine.initContext();
        dom.overlayAnalyzing.classList.remove('hidden');
        dom.anaCover.src = '/icons/icon.png';
        dom.anaTitle.textContent = file.name.replace(/\.[^.]+$/, '');
        dom.anaStatus.textContent = 'Membaca audio lokal...';
        dom.anaBar.style.width = '45%';

        const buffer = await global.soundEngine.loadFromFile(file);
        const localTrack = {
          id: `local_${file.name}_${file.size}`,
          title: file.name.replace(/\.[^.]+$/, ''),
          artist: 'Audio Lokal',
          duration: formatDuration(buffer.duration),
          seconds: Math.round(buffer.duration),
          thumbnail: '/icons/icon.png',
          isLocal: true
        };
        state.selectedTrack = localTrack;
        state.lastBuffer = buffer;
        state.lastTrackKey = localTrack.id;
        selectTrack(localTrack);
        await launchGameWithBuffer(localTrack, buffer);
      } catch (err) {
        dom.overlayAnalyzing.classList.add('hidden');
        showToast('Gagal memuat file audio: ' + err.message);
      } finally {
        dom.localInput.value = '';
      }
    });

    // Gameplay & Modals
    document.getElementById('btn-pause').onclick = togglePause;
    document.getElementById('btn-resume').onclick = resumeGame;
    document.getElementById('btn-retry-pause').onclick = retryGame;
    document.getElementById('btn-quit-pause').onclick = quitToLobby;
    document.getElementById('btn-retry-res').onclick = retryGame;
    document.getElementById('btn-back-lobby').onclick = quitToLobby;

    // Settings
    document.getElementById('btn-open-settings').onclick = openSettings;
    document.getElementById('btn-close-settings').onclick = closeSettings;
    setupSettingsControls();
  }

  function formatDuration(sec) {
    const t = Math.max(0, Math.floor(sec || 0));
    return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
  }

  async function loadTrending(genre) {
    dom.trackList.innerHTML = '<div class="loading-hint">Mengambil lagu dari YouTube Music...</div>';
    try {
      const res = await fetch(`${getApiBase()}/api/trending?genre=${encodeURIComponent(genre)}`);
      const data = await res.json();
      if (!data.success) throw new Error(data.error || 'Gagal memuat');
      renderTracks(data.tracks || []);
    } catch (err) {
      dom.trackList.innerHTML = `<div class="loading-hint">Gagal terhubung ke server: ${err.message}</div>`;
    }
  }

  async function searchTracks(query) {
    dom.trackList.innerHTML = '<div class="loading-hint">Mencari di YouTube Music...</div>';
    try {
      const res = await fetch(`${getApiBase()}/api/search?q=${encodeURIComponent(query)}`);
      const data = await res.json();
      if (!data.success) throw new Error(data.error || 'Gagal mencari');
      renderTracks(data.tracks || []);
    } catch (err) {
      dom.trackList.innerHTML = `<div class="loading-hint">Error pencarian: ${err.message}</div>`;
    }
  }

  function renderTracks(tracks) {
    state.tracks = tracks;
    if (!tracks.length) {
      dom.trackList.innerHTML = '<div class="loading-hint">Lagu tidak ditemukan. Coba kata kunci lain.</div>';
      return;
    }

    dom.trackList.innerHTML = '';
    for (const track of tracks) {
      const card = document.createElement('div');
      card.className = 'track-card';
      if (state.selectedTrack && state.selectedTrack.id === track.id) {
        card.classList.add('selected');
      }
      card.innerHTML = `
        <img class="track-thumb" src="${track.thumbnail}" alt="" loading="lazy" />
        <div class="track-info">
          <div class="track-title">${escapeHtml(track.title)}</div>
          <div class="track-artist">${escapeHtml(track.artist)}</div>
          <div class="track-meta">
            <span>${escapeHtml(track.tag || 'YT MUSIC')}</span>
            <span>${escapeHtml(track.duration || '0:00')}</span>
          </div>
        </div>
      `;
      card.onclick = () => {
        document.querySelectorAll('.track-card').forEach(c => c.classList.remove('selected'));
        card.classList.add('selected');
        selectTrack(track);
      };
      dom.trackList.appendChild(card);
    }

    if (!state.selectedTrack && tracks.length > 0) {
      const first = dom.trackList.querySelector('.track-card');
      if (first) first.classList.add('selected');
      selectTrack(tracks[0]);
    }
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function selectTrack(track) {
    if (state.previewingId && state.previewingId !== track.id) {
      stopPreview();
    }
    state.selectedTrack = track;
    dom.selCover.src = track.thumbnail || '/icons/icon.png';
    dom.selTitle.textContent = track.title;
    dom.selArtist.textContent = track.artist;
    dom.selDuration.textContent = track.duration || '0:00';
    dom.btnPlay.disabled = false;
    updateBestDisplay();
  }

  function getStreamUrl(track) {
    const params = new URLSearchParams({
      id: track.id,
      title: track.title || '',
      artist: track.artist || '',
      duration: String(track.seconds || 0),
      preferStudio: 'true'
    });
    return `${getApiBase()}/api/stream-audio?${params.toString()}`;
  }

  function togglePreview() {
    if (!state.selectedTrack || state.selectedTrack.isLocal) return;
    if (state.previewingId === state.selectedTrack.id) {
      stopPreview();
      return;
    }
    state.previewingId = state.selectedTrack.id;
    dom.btnPreview.textContent = '■ Stop';
    global.soundEngine.playPreview(getStreamUrl(state.selectedTrack), () => {
      state.previewingId = null;
      dom.btnPreview.textContent = '▶ Preview';
    });
  }

  function stopPreview() {
    global.soundEngine.stopPreview();
    state.previewingId = null;
    dom.btnPreview.textContent = '▶ Preview';
  }

  async function startSelectedTrack() {
    if (!state.selectedTrack) return;
    stopPreview();
    await global.soundEngine.initContext();

    const track = state.selectedTrack;
    if (track.isLocal && state.lastBuffer && state.lastTrackKey === track.id) {
      await launchGameWithBuffer(track, state.lastBuffer);
      return;
    }

    dom.overlayAnalyzing.classList.remove('hidden');
    dom.anaCover.src = track.thumbnail || '/icons/icon.png';
    dom.anaTitle.textContent = track.title;
    dom.anaStatus.textContent = 'Mengambil audio stream YouTube Music...';
    dom.anaBar.style.width = '12%';

    try {
      let buffer;
      if (state.lastBuffer && state.lastTrackKey === track.id) {
        buffer = state.lastBuffer;
        dom.anaBar.style.width = '80%';
      } else {
        buffer = await global.soundEngine.loadFromUrl(getStreamUrl(track), (rec, total, pct) => {
          if (pct !== null) {
            dom.anaBar.style.width = `${Math.max(12, Math.round(pct * 0.8))}%`;
          }
        });
        state.lastBuffer = buffer;
        state.lastTrackKey = track.id;
      }
      await launchGameWithBuffer(track, buffer);
    } catch (err) {
      dom.overlayAnalyzing.classList.add('hidden');
      showToast('Gagal memuat audio lagu: ' + err.message);
    }
  }

  async function launchGameWithBuffer(track, buffer) {
    dom.anaStatus.textContent = 'Menganalisis ketukan, BPM & membuat beatmap...';
    dom.anaBar.style.width = '90%';

    // Yield frame so UI updates cleanly before FFT runs
    await new Promise(r => setTimeout(r, 40));

    let chart = global.beatAnalyzer.getCachedChart(track.id, state.mode, state.difficulty);
    if (!chart) {
      const features = global.beatAnalyzer.analyzeAudioBuffer(buffer);
      chart = state.mode === 'taiko'
        ? global.beatAnalyzer.generateTaikoChart(features, state.difficulty)
        : global.beatAnalyzer.generateMuseDashChart(features, state.difficulty);
      global.beatAnalyzer.saveCachedChart(track.id, state.mode, state.difficulty, chart);
    }

    dom.anaBar.style.width = '100%';
    dom.overlayAnalyzing.classList.add('hidden');
    startGameplay(track, chart);
  }

  function startGameplay(track, chart) {
    if (state.engine) {
      state.engine.destroy();
      state.engine = null;
    }

    dom.lobby.classList.add('hidden');
    dom.modalPause.classList.add('hidden');
    dom.modalResult.classList.add('hidden');
    dom.game.classList.remove('hidden');

    dom.hudTitle.textContent = track.title;
    dom.hudBadge.textContent = `${state.mode.toUpperCase()} • ${state.difficulty.toUpperCase()} • ${chart.bpm} BPM`;
    dom.hudCombo.textContent = '0';
    dom.hudScore.textContent = '0000000';
    dom.hudAcc.textContent = '100.0%';
    dom.hudBars.classList.toggle('hidden', state.mode !== 'musedash');
    dom.hudHpFill.style.width = '100%';
    dom.hudFeverFill.style.width = '0%';

    const EngineClass = state.mode === 'taiko' ? global.TaikoEngine : global.MuseDashEngine;
    state.engine = new EngineClass({
      canvas: dom.canvas,
      soundEngine: global.soundEngine,
      chart,
      noteSpeed: state.settings.noteSpeed,
      swapTouch: state.settings.swapTouch,
      noFail: state.settings.noFail,
      onHudUpdate: updateHud,
      onPause: togglePause,
      onFinish: (results) => showResultModal(track, chart, results)
    });
    state.engine.start();
  }

  function updateHud(hud) {
    dom.hudCombo.textContent = String(hud.combo || 0);
    dom.hudScore.textContent = String(hud.score || 0).padStart(7, '0');
    dom.hudAcc.textContent = `${Number(hud.accuracy || 100).toFixed(1)}%`;
    if (state.mode === 'musedash') {
      const hpPct = Math.max(0, Math.min(100, ((hud.hp || 0) / (hud.maxHp || 250)) * 100));
      dom.hudHpFill.style.width = `${hpPct}%`;
      dom.hudFeverFill.style.width = `${Math.max(0, Math.min(100, hud.fever || 0))}%`;
    }
  }

  function togglePause() {
    if (!state.engine || state.engine.finished) return;
    if (state.engine.paused) {
      resumeGame();
    } else {
      state.engine.pause();
      dom.modalPause.classList.remove('hidden');
    }
  }

  function resumeGame() {
    dom.modalPause.classList.add('hidden');
    if (state.engine) state.engine.resume();
  }

  function retryGame() {
    dom.modalPause.classList.add('hidden');
    dom.modalResult.classList.add('hidden');
    startSelectedTrack();
  }

  function quitToLobby() {
    if (state.engine) {
      state.engine.destroy();
      state.engine = null;
    }
    dom.modalPause.classList.add('hidden');
    dom.modalResult.classList.add('hidden');
    dom.game.classList.add('hidden');
    dom.lobby.classList.remove('hidden');
    updateBestDisplay();
  }

  function showResultModal(track, chart, res) {
    const grade = computeGrade(res.accuracy, res.failed);
    const isNewBest = !res.failed && saveScore(track.id, state.mode, state.difficulty, res);

    document.getElementById('res-grade').textContent = grade;
    document.getElementById('res-status-pill').textContent = res.failed ? 'STAGE FAILED' : 'STAGE CLEAR';
    document.getElementById('res-title').textContent = track.title;
    document.getElementById('res-sub').textContent = `${state.mode === 'taiko' ? 'Taiko' : 'Muse Dash'} • ${state.difficulty.toUpperCase()} • ${chart.bpm} BPM`;
    document.getElementById('res-new-best').classList.toggle('hidden', !isNewBest);

    document.getElementById('res-score').textContent = res.score.toLocaleString();
    document.getElementById('res-acc').textContent = `${res.accuracy}%`;
    document.getElementById('res-combo').textContent = String(res.maxCombo);
    document.getElementById('res-perfect').textContent = String(res.perfect);
    document.getElementById('res-good').textContent = String(res.good);
    document.getElementById('res-miss').textContent = String(res.miss);

    dom.modalResult.classList.remove('hidden');
  }

  // ---- Settings & Tap-to-Beat Offset Calibration ----
  let calibTimer = null;
  let calibBeatTimes = [];
  let calibDeltas = [];

  function openSettings() {
    document.getElementById('inp-offset').value = state.settings.offsetMs;
    document.getElementById('val-offset').textContent = `${state.settings.offsetMs} ms`;
    document.getElementById('inp-speed').value = state.settings.noteSpeed;
    document.getElementById('val-speed').textContent = `${Number(state.settings.noteSpeed).toFixed(1)}x`;
    document.getElementById('inp-mvol').value = state.settings.musicVolume;
    document.getElementById('val-mvol').textContent = `${state.settings.musicVolume}%`;
    document.getElementById('inp-svol').value = state.settings.sfxVolume;
    document.getElementById('val-svol').textContent = `${state.settings.sfxVolume}%`;
    document.getElementById('inp-swap-touch').checked = state.settings.swapTouch;
    document.getElementById('inp-nofail').checked = state.settings.noFail;

    const currentBridgeUrl = global.AuraBeatAndroid?.getServerUrl?.() || '';
    document.getElementById('inp-server-url').value = state.settings.serverUrl || currentBridgeUrl;
    dom.modalSettings.classList.remove('hidden');
  }

  function closeSettings() {
    stopCalibration();
    dom.modalSettings.classList.add('hidden');
  }

  function setupSettingsControls() {
    const inpOffset = document.getElementById('inp-offset');
    const inpSpeed = document.getElementById('inp-speed');
    const inpMvol = document.getElementById('inp-mvol');
    const inpSvol = document.getElementById('inp-svol');

    inpOffset.oninput = () => {
      state.settings.offsetMs = Number(inpOffset.value);
      document.getElementById('val-offset').textContent = `${state.settings.offsetMs} ms`;
      global.soundEngine.setOffsetMs(state.settings.offsetMs);
      saveSettings();
    };
    inpSpeed.oninput = () => {
      state.settings.noteSpeed = Number(inpSpeed.value);
      document.getElementById('val-speed').textContent = `${state.settings.noteSpeed.toFixed(1)}x`;
      saveSettings();
    };
    inpMvol.oninput = () => {
      state.settings.musicVolume = Number(inpMvol.value);
      document.getElementById('val-mvol').textContent = `${state.settings.musicVolume}%`;
      global.soundEngine.setMusicVolume(state.settings.musicVolume / 100);
      saveSettings();
    };
    inpSvol.oninput = () => {
      state.settings.sfxVolume = Number(inpSvol.value);
      document.getElementById('val-svol').textContent = `${state.settings.sfxVolume}%`;
      global.soundEngine.setSfxVolume(state.settings.sfxVolume / 100);
      saveSettings();
    };
    document.getElementById('inp-swap-touch').onchange = (e) => {
      state.settings.swapTouch = e.target.checked;
      saveSettings();
    };
    document.getElementById('inp-nofail').onchange = (e) => {
      state.settings.noFail = e.target.checked;
      saveSettings();
    };
    document.getElementById('btn-save-url').onclick = () => {
      const url = document.getElementById('inp-server-url').value.trim();
      state.settings.serverUrl = url;
      saveSettings();
      if (url && global.AuraBeatAndroid && typeof global.AuraBeatAndroid.setServerUrl === 'function') {
        global.AuraBeatAndroid.setServerUrl(url);
      } else {
        showToast('URL server disimpan.');
      }
    };

    const btnStart = document.getElementById('btn-calib-start');
    const btnTap = document.getElementById('btn-calib-tap');
    const calibStatus = document.getElementById('calib-status');

    btnStart.onclick = async () => {
      await global.soundEngine.initContext();
      stopCalibration();
      calibBeatTimes = [];
      calibDeltas = [];
      btnStart.classList.add('hidden');
      btnTap.classList.remove('hidden');
      calibStatus.textContent = 'Ikuti bunyi ketukan... (0/8)';

      const intervalMs = 500; // 120 BPM
      const fireBeat = () => {
        calibBeatTimes.push(performance.now());
        global.soundEngine.playSfx('tick');
      };
      fireBeat();
      calibTimer = setInterval(fireBeat, intervalMs);
    };

    btnTap.onclick = () => {
      if (!calibBeatTimes.length) return;
      const now = performance.now();
      let closestDelta = Infinity;
      for (const bt of calibBeatTimes) {
        const d = now - bt;
        if (Math.abs(d) < Math.abs(closestDelta)) closestDelta = d;
      }
      if (Math.abs(closestDelta) < 250) {
        calibDeltas.push(closestDelta);
      }
      calibStatus.textContent = `Tap tercatat (${calibDeltas.length}/8)`;
      if (calibDeltas.length >= 8) {
        const avg = Math.round(calibDeltas.reduce((a, b) => a + b, 0) / calibDeltas.length / 5) * 5;
        const clamped = Math.max(-200, Math.min(200, avg));
        state.settings.offsetMs = clamped;
        inpOffset.value = clamped;
        document.getElementById('val-offset').textContent = `${clamped} ms`;
        global.soundEngine.setOffsetMs(clamped);
        saveSettings();
        stopCalibration();
        calibStatus.textContent = `Kalibrasi selesai: ${clamped} ms`;
      }
    };
  }

  function stopCalibration() {
    if (calibTimer) {
      clearInterval(calibTimer);
      calibTimer = null;
    }
    const btnStart = document.getElementById('btn-calib-start');
    const btnTap = document.getElementById('btn-calib-tap');
    if (btnStart && btnTap) {
      btnStart.classList.remove('hidden');
      btnTap.classList.add('hidden');
    }
  }

  // ---- Auto-Update (Electron Desktop & Android APK) ----
  let pendingAndroidApkUrl = null;
  let desktopUpdateReady = false;

  function showUpdateBanner({ title, desc, actionLabel, progressPct, onAction }) {
    const banner = document.getElementById('update-banner');
    const titleEl = document.getElementById('update-banner-title');
    const descEl = document.getElementById('update-banner-desc');
    const progWrap = document.getElementById('update-progress-wrap');
    const progBar = document.getElementById('update-progress-bar');
    const btnAct = document.getElementById('btn-update-action');
    const btnDismiss = document.getElementById('btn-update-dismiss');
    if (!banner) return;

    titleEl.textContent = title || 'Update Tersedia';
    descEl.textContent = desc || '';

    if (typeof progressPct === 'number') {
      progWrap.classList.remove('hidden');
      progBar.style.width = `${Math.max(0, Math.min(100, progressPct))}%`;
    } else {
      progWrap.classList.add('hidden');
    }

    if (actionLabel && typeof onAction === 'function') {
      btnAct.textContent = actionLabel;
      btnAct.classList.remove('hidden');
      btnAct.onclick = onAction;
    } else {
      btnAct.classList.add('hidden');
      btnAct.onclick = null;
    }

    btnDismiss.onclick = () => banner.classList.add('hidden');
    banner.classList.remove('hidden');
  }

  function resolveAndroidApkUrl(serverApkUrl) {
    const base = getApiBase() || (window.location.origin && window.location.origin.startsWith('http') ? window.location.origin : '');
    if (base && !base.includes('localhost') && !base.includes('127.0.0.1')) {
      return `${base}/download/AuraBeat.apk`;
    }
    if (serverApkUrl && /^https?:\/\//i.test(serverApkUrl)) {
      return serverApkUrl;
    }
    return base ? `${base}/download/AuraBeat.apk` : '/download/AuraBeat.apk';
  }

  async function checkAndroidUpdate(manual = false) {
    const statusEl = document.getElementById('update-status-text');
    if (manual && statusEl) statusEl.textContent = 'Memeriksa pembaruan APK...';
    try {
      const res = await fetch(`${getApiBase()}/api/app-version?_t=${Date.now()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const androidInfo = data?.android || {};
      const remoteCode = Number(androidInfo.versionCode) || 1;
      const remoteName = androidInfo.versionName || data.version || '1.0.0';
      const localCode = global.AuraBeatAndroid?.getVersionCode ? Number(global.AuraBeatAndroid.getVersionCode()) : 1;

      if (remoteCode > localCode) {
        pendingAndroidApkUrl = resolveAndroidApkUrl(androidInfo.apkUrl);
        if (statusEl) statusEl.textContent = `Versi baru v${remoteName} tersedia!`;
        showUpdateBanner({
          title: `Update APK v${remoteName} Tersedia`,
          desc: androidInfo.notes || 'Ketuk untuk mengunduh & memasang versi terbaru AuraBeat.',
          actionLabel: 'Unduh & Pasang',
          onAction: () => {
            if (global.AuraBeatAndroid && typeof global.AuraBeatAndroid.downloadAndInstallUpdate === 'function') {
              global.AuraBeatAndroid.downloadAndInstallUpdate(pendingAndroidApkUrl);
              showToast('Mengunduh APK pembaruan...');
            } else {
              window.open(pendingAndroidApkUrl, '_blank');
            }
          }
        });
      } else {
        if (statusEl) statusEl.textContent = `Sudah versi terbaru (v${remoteName})`;
        if (manual) showToast('APK sudah menggunakan versi terbaru.');
      }
    } catch (err) {
      if (statusEl) statusEl.textContent = 'Gagal memeriksa update: ' + err.message;
      if (manual) showToast('Gagal cek update: ' + err.message);
    }
  }

  async function initAutoUpdater() {
    const verEl = document.getElementById('val-app-version');
    const statusEl = document.getElementById('update-status-text');
    const btnCheck = document.getElementById('btn-check-update');

    if (global.electronAPI && global.electronAPI.isElectron) {
      try {
        const v = await global.electronAPI.getAppVersion();
        if (verEl && v) verEl.textContent = `v${v}`;
      } catch (e) {}

      if (typeof global.electronAPI.onUpdateStatus === 'function') {
        global.electronAPI.onUpdateStatus((data) => {
          if (!data) return;
          if (data.state === 'checking') {
            if (statusEl) statusEl.textContent = 'Memeriksa rilis desktop terbaru...';
          } else if (data.state === 'available') {
            if (statusEl) statusEl.textContent = `Mengunduh v${data.version}...`;
            showUpdateBanner({
              title: `Update Desktop v${data.version}`,
              desc: 'Mengunduh pembaruan di latar belakang...',
              progressPct: 5
            });
          } else if (data.state === 'downloading') {
            if (statusEl) statusEl.textContent = `Mengunduh update (${data.percent}%)...`;
            showUpdateBanner({
              title: 'Mengunduh Update AuraBeat',
              desc: `Progres unduhan: ${data.percent}%`,
              progressPct: data.percent
            });
          } else if (data.state === 'downloaded') {
            desktopUpdateReady = true;
            if (statusEl) statusEl.textContent = `v${data.version} siap dipasang!`;
            showUpdateBanner({
              title: `AuraBeat v${data.version} Siap Dipasang`,
              desc: 'Klik Restart & Update untuk menerapkan pembaruan sekarang.',
              actionLabel: 'Restart & Update',
              progressPct: 100,
              onAction: () => global.electronAPI.installUpdate()
            });
          } else if (data.state === 'up-to-date') {
            if (statusEl) statusEl.textContent = `Sudah versi terbaru (v${data.version})`;
          } else if (data.state === 'error') {
            if (statusEl) statusEl.textContent = 'Belum ada rilis atau offline.';
          }
        });
      }

      if (btnCheck) {
        btnCheck.onclick = async () => {
          if (desktopUpdateReady) {
            global.electronAPI.installUpdate();
            return;
          }
          if (statusEl) statusEl.textContent = 'Memeriksa pembaruan...';
          const res = await global.electronAPI.checkForUpdates();
          if (res && !res.supported) {
            if (statusEl) statusEl.textContent = res.message;
            showToast(res.message);
          } else if (res && res.error) {
            if (statusEl) statusEl.textContent = 'Gagal cek update: ' + res.error;
          }
        };
      }
      return;
    }

    if (global.AuraBeatAndroid && typeof global.AuraBeatAndroid.isAndroid === 'function') {
      try {
        const v = global.AuraBeatAndroid.getAppVersion();
        if (verEl && v) verEl.textContent = `v${v} (APK)`;
      } catch (e) {}

      setTimeout(() => checkAndroidUpdate(false), 2500);
      if (btnCheck) btnCheck.onclick = () => checkAndroidUpdate(true);
      return;
    }

    // Web browser fallback
    try {
      const res = await fetch(`${getApiBase()}/api/app-version?_t=${Date.now()}`);
      if (res.ok) {
        const data = await res.json();
        if (verEl && data?.version) verEl.textContent = `v${data.version} (Web)`;
      }
    } catch (e) {}
    if (btnCheck) {
      btnCheck.onclick = () => {
        if (statusEl) statusEl.textContent = 'Versi Web selalu memuat pembaruan terbaru saat refresh.';
        showToast('Versi Web selalu up-to-date.');
      };
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})(window);

