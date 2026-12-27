/**
 * AuraBeat App Controller v1.1.0
 * Strict Platform Isolation:
 *   - Desktop (.exe / PC) -> Desktop Lobby + OrbitalEngine (360° Orbital Vinyl Deflector)
 *   - Mobile (.apk / Phone) -> Mobile Landscape Carousel Lobby + MuseDashEngine
 */
(function (global) {
  'use strict';

  const SETTINGS_KEY = 'aurabeat_settings_v2';
  const SCORES_KEY = 'aurabeat_scores_v2';

  const urlParams = new URLSearchParams(window.location.search);
  const isMobilePlatform = Boolean(global.AuraBeatAndroid) ||
    /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '') ||
    urlParams.get('platform') === 'mobile';

  const defaultSettings = {
    offsetMs: 0,
    noteSpeed: 1.0,
    musicVolume: 85,
    sfxVolume: 85,
    dspPreset: 'dolby',
    swapTouch: false,
    noFail: false,
    mobileMode: 'musedash',
    gyroSensitivity: 1.0,
    rotaenoDebug: false,
    sideMode: 'default',
    serverUrl: ''
  };

  const MOBILE_MODE_META = {
    musedash: { label: 'DASH', hint: 'Tap Kiri = Atas • Kanan = Bawah • Hindari Gergaji Merah!' },
    rotaeno: { label: 'ROTAENO', hint: 'Tap Sisi Kiri/Kanan • Miringkan HP agar not Merah masuk panah ◀ ▶' },
    dreams: { label: 'DREAMS', hint: '6 Jalur Idol Stage • Swipe bebas untuk panah Flick' }
  };

  const initialSettings = loadSettings();

  const state = {
    isMobile: isMobilePlatform,
    mode: isMobilePlatform
      ? (MOBILE_MODE_META[initialSettings.mobileMode] ? initialSettings.mobileMode : 'musedash')
      : 'orbital',
    difficulty: 'medium',
    genre: 'anime',
    tracks: [],
    previousTracks: [],
    artistView: null,
    artistHistoryStack: [],
    selectedTrack: null,
    previewingId: null,
    engine: null,
    lastBuffer: null,
    lastTrackKey: null,
    settings: initialSettings,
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

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatDuration(sec) {
    const t = Math.max(0, Math.floor(sec || 0));
    return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
  }

  const dom = {
    ambientBg: document.getElementById('ambient-bg'),
    titlebar: document.getElementById('electron-titlebar'),
    lobbyDesktop: document.getElementById('lobby-desktop'),
    lobbyMobile: document.getElementById('lobby-mobile'),
    game: document.getElementById('screen-game'),
    canvas: document.getElementById('game-canvas'),
    localInput: document.getElementById('local-file-input'),

    deskTrackList: document.getElementById('desk-track-list'),
    deskArtistHeader: document.getElementById('desk-artist-header'),
    deskArtistPagination: document.getElementById('desk-artist-pagination'),
    deskSearchForm: document.getElementById('desk-search-form'),
    deskSearchInput: document.getElementById('desk-search-input'),
    deskSelCover: document.getElementById('desk-sel-cover'),
    deskSelTitle: document.getElementById('desk-sel-title'),
    deskSelArtist: document.getElementById('desk-sel-artist'),
    deskSelDuration: document.getElementById('desk-sel-duration'),
    deskSelBest: document.getElementById('desk-sel-best'),
    btnDeskPreview: document.getElementById('btn-desk-preview'),
    btnDeskPlay: document.getElementById('btn-desk-play'),

    mobTrackGrid: document.getElementById('mob-track-grid'),
    mobArtistHeader: document.getElementById('mob-artist-header'),
    mobSearchForm: document.getElementById('mob-search-form'),
    mobSearchInput: document.getElementById('mob-search-input'),
    mobSelCover: document.getElementById('mob-sel-cover'),
    mobSelTitle: document.getElementById('mob-sel-title'),
    mobSelSub: document.getElementById('mob-sel-sub'),
    mobModeHint: document.getElementById('mob-mode-hint'),
    btnMobPreview: document.getElementById('btn-mob-preview'),
    btnMobPlay: document.getElementById('btn-mob-play'),
    btnMobDsp: document.getElementById('btn-mob-dsp'),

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
    hudOdBar: document.getElementById('hud-overdrive-bar'),
    hudDeskHpFill: document.getElementById('hud-desk-hp-fill'),
    hudOdFill: document.getElementById('hud-od-fill'),
    hudBars: document.getElementById('hud-musedash-bars'),
    hudHpFill: document.getElementById('hud-hp-fill'),
    hudFeverFill: document.getElementById('hud-fever-fill'),

    modalPause: document.getElementById('modal-pause'),
    modalResult: document.getElementById('modal-result'),
    modalSettings: document.getElementById('modal-settings')
  };

  function init() {
    document.body.classList.add(state.isMobile ? 'platform-mobile' : 'platform-desktop');

    if (!state.isMobile && global.electronAPI && global.electronAPI.isElectron) {
      document.body.classList.add('has-titlebar');
      dom.titlebar.classList.remove('hidden');
      document.getElementById('btn-win-min').onclick = () => global.electronAPI.minimize();
      document.getElementById('btn-win-max').onclick = () => global.electronAPI.maximize();
      document.getElementById('btn-win-close').onclick = () => global.electronAPI.close();
    }

    global.soundEngine.setMusicVolume(state.settings.musicVolume / 100);
    global.soundEngine.setSfxVolume(state.settings.sfxVolume / 100);
    global.soundEngine.setOffsetMs(state.settings.offsetMs);
    syncDspUI(state.settings.dspPreset);
    syncMobileModeUI();

    bindEvents();
    loadTrending(state.genre);
    initAutoUpdater();
  }

  function syncMobileModeUI() {
    if (!state.isMobile) return;
    const meta = MOBILE_MODE_META[state.mode] || MOBILE_MODE_META.musedash;
    document.querySelectorAll('#mob-mode-selector .seg-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.mode === state.mode);
    });
    if (dom.mobModeHint) dom.mobModeHint.textContent = meta.hint;
  }

  function syncDspUI(presetKey) {
    const table = global.soundEngine.getPresetTable();
    const key = table[presetKey] ? presetKey : 'dolby';
    state.settings.dspPreset = key;
    global.soundEngine.applyPreset(key);

    document.querySelectorAll('#desk-dsp-pills .dsp-chip').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.preset === key);
    });
    const label = table[key]?.label || 'Dolby Atmos';
    if (dom.btnMobDsp) dom.btnMobDsp.textContent = `DSP: ${label.split(' ')[0]}`;
    const valDsp = document.getElementById('val-dsp-preset');
    const selDsp = document.getElementById('inp-dsp-preset');
    if (valDsp) valDsp.textContent = label;
    if (selDsp) selDsp.value = key;
  }

  function updateBestDisplay() {
    if (!state.selectedTrack) {
      dom.deskSelBest.textContent = 'Best: -';
      return;
    }
    const best = getBestScore(state.selectedTrack.id, state.mode, state.difficulty);
    const label = best ? `${best.grade} • ${best.score.toLocaleString()}` : 'Belum ada';
    dom.deskSelBest.textContent = `Best: ${label}`;
    if (state.isMobile) {
      dom.mobSelSub.innerHTML = `${renderArtistLinks(state.selectedTrack.artist)} • ${escapeHtml(state.selectedTrack.duration || '0:00')}${best ? ` • Best ${escapeHtml(best.grade)}` : ''}`;
    }
  }

  function bindEvents() {
    // Difficulty selectors (shared across Desktop & Mobile)
    document.querySelectorAll('.diff-selector').forEach(group => {
      group.addEventListener('click', (e) => {
        const btn = e.target.closest('.seg-btn');
        if (!btn) return;
        state.difficulty = btn.dataset.diff;
        document.querySelectorAll('.diff-selector .seg-btn').forEach(b => {
          b.classList.toggle('active', b.dataset.diff === state.difficulty);
        });
        updateBestDisplay();
      });
    });

    const mobModeSel = document.getElementById('mob-mode-selector');
    if (mobModeSel) {
      mobModeSel.addEventListener('click', (e) => {
        const btn = e.target.closest('.seg-btn');
        if (!btn || !MOBILE_MODE_META[btn.dataset.mode]) return;
        state.mode = btn.dataset.mode;
        state.settings.mobileMode = state.mode;
        saveSettings();
        syncMobileModeUI();
        renderTracks(state.tracks);
        updateBestDisplay();
      });
    }

    // Desktop events
    dom.deskSearchForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const q = dom.deskSearchInput.value.trim();
      if (q) searchTracks(q);
    });

    document.getElementById('desk-genre-list').addEventListener('click', (e) => {
      const btn = e.target.closest('.nav-item');
      if (!btn) return;
      document.querySelectorAll('#desk-genre-list .nav-item').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.genre = btn.dataset.genre;
      loadTrending(state.genre);
    });

    document.getElementById('desk-dsp-pills').addEventListener('click', (e) => {
      const btn = e.target.closest('.dsp-chip');
      if (!btn) return;
      syncDspUI(btn.dataset.preset);
      saveSettings();
      showToast(`Audio DSP: ${global.soundEngine.getPresetTable()[state.settings.dspPreset].label}`);
    });

    document.getElementById('btn-desk-local').onclick = () => dom.localInput.click();
    document.getElementById('btn-desk-settings').onclick = openSettings;
    dom.btnDeskPreview.onclick = togglePreview;
    dom.btnDeskPlay.onclick = startSelectedTrack;

    // Mobile events
    dom.mobSearchForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const q = dom.mobSearchInput.value.trim();
      if (q) searchTracks(q);
    });

    document.getElementById('mob-genre-row').addEventListener('click', (e) => {
      const btn = e.target.closest('.genre-pill');
      if (!btn) return;
      document.querySelectorAll('#mob-genre-row .genre-pill').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.genre = btn.dataset.genre;
      loadTrending(state.genre);
    });

    dom.btnMobDsp.onclick = () => {
      const list = global.soundEngine.getPresetList();
      const idx = list.findIndex(p => p.key === state.settings.dspPreset);
      const next = list[(idx + 1) % list.length];
      syncDspUI(next.key);
      saveSettings();
      showToast(`DSP: ${next.label}`);
    };

    document.getElementById('btn-mob-local').onclick = () => dom.localInput.click();
    document.getElementById('btn-mob-settings').onclick = openSettings;
    dom.btnMobPreview.onclick = togglePreview;
    dom.btnMobPlay.onclick = startSelectedTrack;

    // Local MP3 upload
    dom.localInput.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        await global.soundEngine.initContext();
        global.soundEngine.applyPreset(state.settings.dspPreset);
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
    document.getElementById('btn-close-settings').onclick = closeSettings;

    // Delegated click handler for clickable artist links across Desktop & Mobile
    document.addEventListener('click', (e) => {
      const artistEl = e.target.closest('.aura-artist-clickable');
      if (!artistEl) return;
      e.preventDefault();
      e.stopPropagation();
      const name = artistEl.dataset.artist;
      if (name) openArtistDetail(name);
    });

    setupSettingsControls();
  }

  function cleanArtistName(str) {
    return String(str || '').replace(/\s*-\s*Topic\b/gi, '').replace(/\s+/g, ' ').trim();
  }

  function renderArtistLinks(artistStr) {
    const raw = cleanArtistName(artistStr);
    if (!raw) return 'YouTube Music';
    if (/^(audio lokal|unknown artist|popular artist|youtube music)$/i.test(raw)) {
      return escapeHtml(raw);
    }
    const parts = raw.split(/(\s*,\s*|\s+&\s+|\s+[Ff]eat\.?\s+|\s+[Ff]t\.?\s+|\s+[Ww]ith\s+|\s+x\s+)/);
    return parts.map(part => {
      const trimmed = part.trim();
      if (!trimmed || /^([,&]|feat\.?|ft\.?|with|x)$/i.test(trimmed)) {
        return `<span class="artist-sep">${escapeHtml(part)}</span>`;
      }
      return `<a href="javascript:void(0)" class="aura-artist-clickable" data-artist="${escapeHtml(trimmed)}" title="Lihat profil ${escapeHtml(trimmed)}">${escapeHtml(trimmed)}</a>`;
    }).join('');
  }

  function clearArtistView() {
    state.artistView = null;
    state.artistHistoryStack = [];
    if (dom.deskArtistHeader) {
      dom.deskArtistHeader.classList.add('hidden');
      dom.deskArtistHeader.innerHTML = '';
    }
    if (dom.deskArtistPagination) {
      dom.deskArtistPagination.classList.add('hidden');
      dom.deskArtistPagination.innerHTML = '';
    }
    if (dom.mobArtistHeader) {
      dom.mobArtistHeader.classList.add('hidden');
      dom.mobArtistHeader.innerHTML = '';
    }
  }

  function renderArtistChrome(viewData) {
    const artist = viewData.artist || { name: viewData.name, subtitle: 'Artis YouTube Music', avatar: '/icons/icon.png' };
    const totalCount = (viewData.tracks || []).length;
    const filteredCount = viewData.filteredTracks ? viewData.filteredTracks.length : totalCount;
    const page = viewData.page || 1;
    const hasMore = Boolean(viewData.hasMore);
    const avatarSrc = artist.avatar || '/icons/icon.png';

    if (dom.deskArtistHeader) {
      dom.deskArtistHeader.classList.remove('hidden');
      dom.deskArtistHeader.innerHTML = `
        <div class="artist-header-top">
          <button type="button" class="artist-btn-back" id="btn-desk-artist-back">← Kembali</button>
          <div class="artist-filter-wrap">
            <input type="text" class="artist-filter-input" id="inp-artist-filter" placeholder="Cari di lagu ${escapeHtml(artist.name)}..." value="${escapeHtml(viewData.filteredQuery || '')}" />
          </div>
        </div>
        <div class="artist-hero-row">
          <img class="artist-hero-avatar" id="desk-artist-avatar" src="${escapeHtml(avatarSrc)}" alt="${escapeHtml(artist.name)}" referrerpolicy="no-referrer" />
          <div class="artist-hero-meta">
            <div class="artist-verified-pill">✓ Artis YouTube Music</div>
            <div class="artist-hero-name-row">
              <div class="artist-hero-name">${escapeHtml(artist.name)}</div>
              <span class="artist-count-pill" id="desk-artist-count">${filteredCount} lagu</span>
            </div>
            <div class="artist-hero-sub">${escapeHtml(artist.subtitle || 'Katalog Lagu Resmi')}</div>
          </div>
        </div>
      `;
      const deskAv = document.getElementById('desk-artist-avatar');
      applyImgFallback(deskAv, { id: '', thumbnail: avatarSrc, fallbackThumbnail: '/icons/icon.png' });
      document.getElementById('btn-desk-artist-back').onclick = closeArtistDetail;
      const filterInp = document.getElementById('inp-artist-filter');
      if (filterInp) {
        filterInp.oninput = (ev) => filterArtistTracks(ev.target.value);
      }
    }

    if (dom.deskArtistPagination) {
      if (page > 1 || hasMore) {
        dom.deskArtistPagination.classList.remove('hidden');
        dom.deskArtistPagination.innerHTML = `
          <button type="button" class="artist-pagination-btn" id="btn-desk-artist-prev" ${page <= 1 ? 'disabled' : ''}>← Sebelumnya</button>
          <span class="artist-page-indicator">Halaman ${page}</span>
          <button type="button" class="artist-pagination-btn" id="btn-desk-artist-next" ${!hasMore ? 'disabled' : ''}>Berikutnya →</button>
        `;
        document.getElementById('btn-desk-artist-prev').onclick = () => openArtistDetail(viewData.name, page - 1, true);
        document.getElementById('btn-desk-artist-next').onclick = () => openArtistDetail(viewData.name, page + 1, true);
      } else {
        dom.deskArtistPagination.classList.add('hidden');
        dom.deskArtistPagination.innerHTML = '';
      }
    }

    if (dom.mobArtistHeader) {
      dom.mobArtistHeader.classList.remove('hidden');
      dom.mobArtistHeader.innerHTML = `
        <button type="button" class="artist-btn-back" id="btn-mob-artist-back">←</button>
        <img class="artist-hero-avatar" id="mob-artist-avatar" src="${escapeHtml(avatarSrc)}" alt="${escapeHtml(artist.name)}" referrerpolicy="no-referrer" />
        <div class="artist-hero-meta">
          <div class="artist-hero-name">${escapeHtml(artist.name)}</div>
          <div class="artist-hero-sub">${filteredCount} lagu • Hal ${page}</div>
        </div>
        <div class="artist-compact-actions">
          ${(page > 1 || hasMore) ? `
            <button type="button" class="artist-pagination-btn" id="btn-mob-artist-prev" ${page <= 1 ? 'disabled' : ''}>◀</button>
            <button type="button" class="artist-pagination-btn" id="btn-mob-artist-next" ${!hasMore ? 'disabled' : ''}>▶</button>
          ` : ''}
        </div>
      `;
      const mobAv = document.getElementById('mob-artist-avatar');
      applyImgFallback(mobAv, { id: '', thumbnail: avatarSrc, fallbackThumbnail: '/icons/icon.png' });
      document.getElementById('btn-mob-artist-back').onclick = closeArtistDetail;
      const btnMobPrev = document.getElementById('btn-mob-artist-prev');
      const btnMobNext = document.getElementById('btn-mob-artist-next');
      if (btnMobPrev) btnMobPrev.onclick = () => openArtistDetail(viewData.name, page - 1, true);
      if (btnMobNext) btnMobNext.onclick = () => openArtistDetail(viewData.name, page + 1, true);
    }
  }

  function filterArtistTracks(query) {
    if (!state.artistView) return;
    const q = String(query || '').trim().toLowerCase();
    state.artistView.filteredQuery = query || '';
    const sourceTracks = state.artistView.tracks || [];
    const filtered = q
      ? sourceTracks.filter(t =>
          (t.title || '').toLowerCase().includes(q) ||
          (t.artist || '').toLowerCase().includes(q)
        )
      : sourceTracks;
    state.artistView.filteredTracks = filtered;
    const countEl = document.getElementById('desk-artist-count');
    if (countEl) countEl.textContent = `${filtered.length} lagu`;
    renderTracks(filtered);
  }

  async function openArtistDetail(artistName, page = 1, fromHistory = false) {
    const cleanName = cleanArtistName(artistName);
    if (!cleanName) return;

    if (!state.artistView) {
      state.previousTracks = Array.isArray(state.tracks) ? [...state.tracks] : [];
      state.artistHistoryStack = [];
    } else if (!fromHistory && page === 1 && state.artistView.name.toLowerCase() !== cleanName.toLowerCase()) {
      state.artistHistoryStack.push(state.artistView.name);
    }

    state.artistView = {
      name: cleanName,
      artist: { name: cleanName, subtitle: 'Memuat profil artis...', avatar: '/icons/icon.png' },
      tracks: [],
      filteredTracks: [],
      filteredQuery: '',
      page,
      hasMore: false
    };
    renderArtistChrome(state.artistView);

    const htmlLoading = `<div class="loading-hint">Memuat profil & lagu ${escapeHtml(cleanName)}...</div>`;
    if (state.isMobile) dom.mobTrackGrid.innerHTML = htmlLoading;
    else dom.deskTrackList.innerHTML = htmlLoading;

    try {
      const res = await fetch(`${getApiBase()}/api/artist/${encodeURIComponent(cleanName)}?page=${page}&limit=20`);
      const data = await res.json();
      if (!data.success) throw new Error(data.error || 'Gagal memuat profil artis');

      const artist = data.artist || { name: cleanName, subtitle: 'Artis YouTube Music', avatar: '/icons/icon.png' };
      const tracks = data.tracks || [];
      state.artistView = {
        name: artist.name || cleanName,
        artist,
        tracks,
        filteredTracks: tracks,
        filteredQuery: '',
        page: data.page || page,
        hasMore: Boolean(data.hasMore)
      };

      renderArtistChrome(state.artistView);
      renderTracks(tracks);
    } catch (err) {
      const errHtml = `<div class="loading-hint">Gagal memuat artis: ${escapeHtml(err.message)}</div>`;
      if (state.isMobile) dom.mobTrackGrid.innerHTML = errHtml;
      else dom.deskTrackList.innerHTML = errHtml;
    }
  }

  function closeArtistDetail() {
    if (state.artistHistoryStack && state.artistHistoryStack.length > 0) {
      const prevArtist = state.artistHistoryStack.pop();
      openArtistDetail(prevArtist, 1, true);
      return;
    }
    const prevTracks = Array.isArray(state.previousTracks) ? [...state.previousTracks] : [];
    clearArtistView();
    if (prevTracks.length > 0) {
      renderTracks(prevTracks);
    } else {
      loadTrending(state.genre);
    }
  }

  async function loadTrending(genre) {
    clearArtistView();
    const htmlLoading = '<div class="loading-hint">Mengambil lagu dari YouTube Music...</div>';
    if (state.isMobile) dom.mobTrackGrid.innerHTML = htmlLoading;
    else dom.deskTrackList.innerHTML = htmlLoading;

    try {
      const res = await fetch(`${getApiBase()}/api/trending?genre=${encodeURIComponent(genre)}`);
      const data = await res.json();
      if (!data.success) throw new Error(data.error || 'Gagal memuat');
      renderTracks(data.tracks || []);
    } catch (err) {
      const errHtml = `<div class="loading-hint">Gagal terhubung: ${escapeHtml(err.message)}</div>`;
      if (state.isMobile) dom.mobTrackGrid.innerHTML = errHtml;
      else dom.deskTrackList.innerHTML = errHtml;
    }
  }

  async function searchTracks(query) {
    clearArtistView();
    const htmlLoading = '<div class="loading-hint">Mencari di YouTube Music...</div>';
    if (state.isMobile) dom.mobTrackGrid.innerHTML = htmlLoading;
    else dom.deskTrackList.innerHTML = htmlLoading;

    try {
      const res = await fetch(`${getApiBase()}/api/search?q=${encodeURIComponent(query)}`);
      const data = await res.json();
      if (!data.success) throw new Error(data.error || 'Gagal mencari');
      renderTracks(data.tracks || []);
    } catch (err) {
      const errHtml = `<div class="loading-hint">Error: ${escapeHtml(err.message)}</div>`;
      if (state.isMobile) dom.mobTrackGrid.innerHTML = errHtml;
      else dom.deskTrackList.innerHTML = errHtml;
    }
  }

  function applyImgFallback(imgEl, track) {
    if (!imgEl) return;
    imgEl.referrerPolicy = 'no-referrer';
    if (!track || track.isLocal) {
      imgEl.onerror = null;
      return;
    }
    const primary = track.thumbnail || '';
    const candidates = [
      track.fallbackThumbnail,
      track.id ? `https://i.ytimg.com/vi_webp/${track.id}/mqdefault.webp` : null,
      track.id ? `https://i.ytimg.com/vi/${track.id}/hqdefault.jpg` : null,
      '/icons/icon.png'
    ];
    const queue = [];
    for (const url of candidates) {
      if (url && url !== primary && !queue.includes(url)) {
        queue.push(url);
      }
    }
    let idx = 0;
    imgEl.onerror = () => {
      while (idx < queue.length) {
        const nextUrl = queue[idx++];
        if (nextUrl && imgEl.getAttribute('src') !== nextUrl) {
          imgEl.src = nextUrl;
          return;
        }
      }
      imgEl.onerror = null;
    };
  }

  function renderTracks(tracks) {
    state.tracks = tracks;
    if (!tracks.length) {
      const empty = '<div class="loading-hint">Lagu tidak ditemukan.</div>';
      if (state.isMobile) dom.mobTrackGrid.innerHTML = empty;
      else dom.deskTrackList.innerHTML = empty;
      return;
    }

    if (state.isMobile) {
      dom.mobTrackGrid.innerHTML = '';
      for (const track of tracks) {
        const best = getBestScore(track.id, state.mode, state.difficulty);
        const card = document.createElement('div');
        card.className = 'mob-song-tile';
        if (state.selectedTrack && state.selectedTrack.id === track.id) card.classList.add('selected');
        card.innerHTML = `
          <div class="mob-tile-thumb-wrap">
            <img src="${track.thumbnail}" alt="" loading="lazy" referrerpolicy="no-referrer" />
            <span class="mob-tile-dur">${escapeHtml(track.duration || '0:00')}</span>
          </div>
          <div class="mob-tile-meta">
            <div class="mob-tile-title">${escapeHtml(track.title)}</div>
            <div class="mob-tile-artist">${renderArtistLinks(track.artist)}</div>
          </div>
          ${best ? `<span class="mob-tile-grade">${best.grade}</span>` : ''}
        `;
        applyImgFallback(card.querySelector('img'), track);
        card.onclick = () => {
          document.querySelectorAll('.mob-song-tile').forEach(c => c.classList.remove('selected'));
          card.classList.add('selected');
          selectTrack(track);
        };
        dom.mobTrackGrid.appendChild(card);
      }
      if (!state.selectedTrack && tracks[0]) {
        const first = dom.mobTrackGrid.querySelector('.mob-song-tile');
        if (first) first.classList.add('selected');
        selectTrack(tracks[0]);
      }
      return;
    }

    // Desktop track list
    dom.deskTrackList.innerHTML = '';
    for (const track of tracks) {
      const best = getBestScore(track.id, state.mode, state.difficulty);
      const row = document.createElement('div');
      row.className = 'track-row';
      if (state.selectedTrack && state.selectedTrack.id === track.id) row.classList.add('selected');
      row.innerHTML = `
        <img class="track-thumb" src="${track.thumbnail}" alt="" loading="lazy" referrerpolicy="no-referrer" />
        <div class="track-info">
          <div class="track-title">${escapeHtml(track.title)}</div>
          <div class="track-artist">${renderArtistLinks(track.artist)}</div>
        </div>
        <div class="track-right-meta">
          ${best ? `<span class="grade-pill">${best.grade}</span>` : ''}
          <span>${escapeHtml(track.duration || '0:00')}</span>
        </div>
      `;
      applyImgFallback(row.querySelector('.track-thumb'), track);
      row.onclick = () => {
        document.querySelectorAll('.track-row').forEach(r => r.classList.remove('selected'));
        row.classList.add('selected');
        selectTrack(track);
      };
      dom.deskTrackList.appendChild(row);
    }

    if (!state.selectedTrack && tracks[0]) {
      const first = dom.deskTrackList.querySelector('.track-row');
      if (first) first.classList.add('selected');
      selectTrack(tracks[0]);
    }
  }

  function selectTrack(track) {
    if (state.previewingId && state.previewingId !== track.id) {
      stopPreview();
    }
    state.selectedTrack = track;
    const cover = track.thumbnail || '/icons/icon.png';
    if (dom.ambientBg) dom.ambientBg.style.backgroundImage = `url("${cover}")`;

    if (state.isMobile) {
      if (dom.mobSelCover) {
        applyImgFallback(dom.mobSelCover, track);
        dom.mobSelCover.src = cover;
      }
      dom.mobSelTitle.textContent = track.title;
      dom.btnMobPlay.disabled = false;
    } else {
      applyImgFallback(dom.deskSelCover, track);
      dom.deskSelCover.src = cover;
      dom.deskSelTitle.textContent = track.title;
      dom.deskSelArtist.innerHTML = renderArtistLinks(track.artist);
      dom.deskSelDuration.textContent = track.duration || '0:00';
      dom.btnDeskPlay.disabled = false;
    }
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

  const PREVIEW_EQ_HTML = '<span class="eq-bars"><i></i><i></i><i></i></span> Stop';

  function togglePreview() {
    if (!state.selectedTrack || state.selectedTrack.isLocal) return;
    if (state.previewingId === state.selectedTrack.id) {
      stopPreview();
      return;
    }
    state.previewingId = state.selectedTrack.id;
    dom.btnDeskPreview.innerHTML = PREVIEW_EQ_HTML;
    dom.btnMobPreview.innerHTML = '<span class="eq-bars"><i></i><i></i><i></i></span>';
    global.soundEngine.playPreview(getStreamUrl(state.selectedTrack), () => {
      state.previewingId = null;
      dom.btnDeskPreview.textContent = '▶ Preview';
      dom.btnMobPreview.textContent = '▶';
    });
  }

  function stopPreview() {
    global.soundEngine.stopPreview();
    state.previewingId = null;
    dom.btnDeskPreview.textContent = '▶ Preview';
    dom.btnMobPreview.textContent = '▶';
  }

  async function startSelectedTrack() {
    if (!state.selectedTrack) return;
    stopPreview();
    await global.soundEngine.initContext();
    global.soundEngine.applyPreset(state.settings.dspPreset);

    const track = state.selectedTrack;
    if (track.isLocal && state.lastBuffer && state.lastTrackKey === track.id) {
      await launchGameWithBuffer(track, state.lastBuffer);
      return;
    }

    dom.overlayAnalyzing.classList.remove('hidden');
    applyImgFallback(dom.anaCover, track);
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
    dom.anaStatus.textContent = 'Menyelaraskan beat-grid & membuat beatmap...';
    dom.anaBar.style.width = '90%';

    await new Promise(r => setTimeout(r, 40));

    let chart = global.beatAnalyzer.getCachedChart(track.id, state.mode, state.difficulty);
    if (!chart) {
      const features = global.beatAnalyzer.analyzeAudioBuffer(buffer);
      if (state.mode === 'orbital') {
        chart = global.beatAnalyzer.generateOrbitalChart(features, state.difficulty);
      } else if (state.mode === 'rotaeno') {
        chart = global.beatAnalyzer.generateRotaenoChart(features, state.difficulty);
      } else if (state.mode === 'dreams') {
        chart = global.beatAnalyzer.generateDreamsChart(features, state.difficulty);
      } else {
        chart = global.beatAnalyzer.generateMuseDashChart(features, state.difficulty);
      }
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

    dom.lobbyDesktop.classList.add('hidden');
    dom.lobbyMobile.classList.add('hidden');
    dom.modalPause.classList.add('hidden');
    dom.modalResult.classList.add('hidden');
    dom.game.classList.remove('hidden');

    dom.hudTitle.textContent = track.title;
    const modeMeta = state.isMobile && MOBILE_MODE_META[state.mode] ? `${MOBILE_MODE_META[state.mode].label} • ` : '';
    dom.hudBadge.textContent = `${modeMeta}${state.difficulty.toUpperCase()} • ${chart.bpm} BPM`;
    dom.hudCombo.textContent = '0';
    dom.hudCombo.classList.remove('combo-tier-1', 'combo-tier-2', 'combo-pop');
    dom.hudScore.textContent = '0000000';
    dom.hudAcc.textContent = '100.0%';
    dom.hudOdBar.classList.toggle('hidden', state.mode !== 'orbital');
    if (dom.hudDeskHpFill) dom.hudDeskHpFill.style.width = '100%';
    dom.hudOdFill.style.width = '0%';
    dom.hudOdFill.classList.remove('od-ready');
    dom.hudBars.classList.toggle('hidden', state.mode === 'orbital');
    dom.hudHpFill.style.width = '100%';
    dom.hudFeverFill.style.width = '0%';

    let EngineClass = global.MuseDashEngine;
    if (state.mode === 'orbital') EngineClass = global.OrbitalEngine;
    else if (state.mode === 'rotaeno') EngineClass = global.RotaenoEngine;
    else if (state.mode === 'dreams') EngineClass = global.DreamsEngine;

    state.engine = new EngineClass({
      canvas: dom.canvas,
      soundEngine: global.soundEngine,
      chart,
      coverUrl: track.thumbnail,
      noteSpeed: state.settings.noteSpeed,
      swapTouch: state.settings.swapTouch,
      noFail: state.settings.noFail,
      sideMode: state.settings.sideMode || 'default',
      gyroSensitivity: state.settings.gyroSensitivity,
      debugOverlay: Boolean(state.settings.rotaenoDebug),
      onHudUpdate: updateHud,
      onPause: togglePause,
      onFinish: (results) => showResultModal(track, chart, results)
    });
    state.engine.start();
  }

  let lastRenderedCombo = 0;

  function updateHud(hud) {
    const comboVal = hud.combo || 0;
    dom.hudCombo.textContent = String(comboVal);
    dom.hudCombo.classList.toggle('combo-tier-1', comboVal >= 25 && comboVal < 50 && !hud.overdriveActive && !hud.feverActive);
    dom.hudCombo.classList.toggle('combo-tier-2', comboVal >= 50 || Boolean(hud.overdriveActive) || Boolean(hud.feverActive));
    if (comboVal > lastRenderedCombo) {
      dom.hudCombo.classList.remove('combo-pop');
      requestAnimationFrame(() => dom.hudCombo.classList.add('combo-pop'));
    }
    lastRenderedCombo = comboVal;

    dom.hudScore.textContent = String(hud.score || 0).padStart(7, '0');
    dom.hudAcc.textContent = `${Number(hud.accuracy || 100).toFixed(1)}%`;
    if (state.mode === 'orbital') {
      if (dom.hudDeskHpFill) {
        const deskHpPct = Math.max(0, Math.min(100, ((hud.hp !== undefined ? hud.hp : 250) / (hud.maxHp || 250)) * 100));
        dom.hudDeskHpFill.style.width = `${deskHpPct}%`;
      }
      dom.hudOdFill.style.width = `${Math.max(0, Math.min(100, hud.overdrive || 0))}%`;
      dom.hudOdFill.classList.toggle('od-ready', Boolean(hud.overdriveReady && !hud.overdriveActive));
    } else {
      const hpPct = Math.max(0, Math.min(100, ((hud.hp || 0) / (hud.maxHp || 250)) * 100));
      dom.hudHpFill.style.width = `${hpPct}%`;
      dom.hudFeverFill.style.width = `${Math.max(0, Math.min(100, hud.fever || 0))}%`;
    }
  }

  function togglePause() {
    if (!state.engine || state.engine.finished) return;
    if (state.engine.paused) resumeGame();
    else {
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
    if (state.isMobile) dom.lobbyMobile.classList.remove('hidden');
    else dom.lobbyDesktop.classList.remove('hidden');
    renderTracks(state.tracks);
    updateBestDisplay();
  }

  function showResultModal(track, chart, res) {
    const grade = computeGrade(res.accuracy, res.failed);
    const isNewBest = !res.failed && saveScore(track.id, state.mode, state.difficulty, res);

    const gradeEl = document.getElementById('res-grade');
    gradeEl.textContent = grade;
    gradeEl.classList.remove('grade-stamp');
    void gradeEl.offsetWidth;
    gradeEl.classList.add('grade-stamp');
    document.getElementById('res-status-pill').textContent = res.failed
      ? 'STAGE FAILED'
      : (res.isFullCombo ? 'STAGE CLEAR • FULL COMBO!' : 'STAGE CLEAR');
    document.getElementById('res-title').textContent = track.title;
    document.getElementById('res-sub').textContent = `${state.difficulty.toUpperCase()} • ${chart.bpm} BPM`;
    document.getElementById('res-new-best').classList.toggle('hidden', !isNewBest);

    document.getElementById('res-score').textContent = res.score.toLocaleString();
    document.getElementById('res-acc').textContent = `${res.accuracy}%`;
    document.getElementById('res-combo').textContent = String(res.maxCombo);
    document.getElementById('res-perfect').textContent = String(res.perfect);
    document.getElementById('res-good').textContent = String(res.good);
    document.getElementById('res-miss').textContent = String(res.miss);

    const timingWrap = document.getElementById('res-timing-wrap');
    if (timingWrap) {
      const ts = res.timingStats;
      if (ts && ts.total > 0) {
        timingWrap.classList.remove('hidden');
        document.getElementById('res-early-cnt').textContent = String(ts.earlyCount);
        document.getElementById('res-perf-cnt').textContent = String(ts.perfectCount);
        document.getElementById('res-late-cnt').textContent = String(ts.lateCount);
        document.getElementById('res-avg-ms').textContent = `${ts.avgOffsetMs > 0 ? '+' : ''}${ts.avgOffsetMs}ms`;
        document.getElementById('res-bar-early').style.width = `${(ts.earlyCount / ts.total) * 100}%`;
        document.getElementById('res-bar-perf').style.width = `${(ts.perfectCount / ts.total) * 100}%`;
        document.getElementById('res-bar-late').style.width = `${(ts.lateCount / ts.total) * 100}%`;
      } else {
        timingWrap.classList.add('hidden');
      }
    }

    dom.modalResult.classList.remove('hidden');
  }

  // ---- Settings & Tap-to-Beat Offset Calibration ----
  let calibTimer = null;
  let calibBeatTimes = [];
  let calibDeltas = [];

  function openSettings() {
    document.getElementById('inp-dsp-preset').value = state.settings.dspPreset;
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
    const inpGyro = document.getElementById('inp-gyro');
    const valGyro = document.getElementById('val-gyro');
    if (inpGyro) inpGyro.value = state.settings.gyroSensitivity || 1.0;
    if (valGyro) valGyro.textContent = `${Number(state.settings.gyroSensitivity || 1.0).toFixed(1)}x`;
    const inpRotaenoDbg = document.getElementById('inp-rotaeno-debug');
    if (inpRotaenoDbg) inpRotaenoDbg.checked = Boolean(state.settings.rotaenoDebug);
    const inpSideMode = document.getElementById('inp-side-mode');
    const valSideMode = document.getElementById('val-side-mode');
    if (inpSideMode) {
      const sm = ['default', 'lenient', 'automatic'].includes(state.settings.sideMode) ? state.settings.sideMode : 'default';
      inpSideMode.value = sm;
      if (valSideMode) valSideMode.textContent = sm.charAt(0).toUpperCase() + sm.slice(1);
    }

    const currentBridgeUrl = global.AuraBeatAndroid?.getServerUrl?.() || '';
    document.getElementById('inp-server-url').value = state.settings.serverUrl || currentBridgeUrl;
    dom.modalSettings.classList.remove('hidden');
  }

  function closeSettings() {
    stopCalibration();
    dom.modalSettings.classList.add('hidden');
  }

  function setupSettingsControls() {
    const selDsp = document.getElementById('inp-dsp-preset');
    const inpOffset = document.getElementById('inp-offset');
    const inpSpeed = document.getElementById('inp-speed');
    const inpMvol = document.getElementById('inp-mvol');
    const inpSvol = document.getElementById('inp-svol');

    selDsp.onchange = () => {
      syncDspUI(selDsp.value);
      saveSettings();
    };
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
    const inpGyro = document.getElementById('inp-gyro');
    if (inpGyro) {
      inpGyro.oninput = () => {
        state.settings.gyroSensitivity = Number(inpGyro.value);
        document.getElementById('val-gyro').textContent = `${state.settings.gyroSensitivity.toFixed(1)}x`;
        saveSettings();
      };
    }
    const inpRotaenoDbg = document.getElementById('inp-rotaeno-debug');
    if (inpRotaenoDbg) {
      inpRotaenoDbg.onchange = (e) => {
        state.settings.rotaenoDebug = Boolean(e.target.checked);
        saveSettings();
      };
    }
    const inpSideMode = document.getElementById('inp-side-mode');
    if (inpSideMode) {
      inpSideMode.onchange = (e) => {
        const val = ['default', 'lenient', 'automatic'].includes(e.target.value) ? e.target.value : 'default';
        state.settings.sideMode = val;
        const valEl = document.getElementById('val-side-mode');
        if (valEl) valEl.textContent = val.charAt(0).toUpperCase() + val.slice(1);
        saveSettings();
      };
    }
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

      const fireBeat = () => {
        calibBeatTimes.push(performance.now());
        global.soundEngine.playSfx('tick');
      };
      fireBeat();
      calibTimer = setInterval(fireBeat, 500);
    };

    btnTap.onclick = () => {
      if (!calibBeatTimes.length) return;
      const now = performance.now();
      let closestDelta = Infinity;
      for (const bt of calibBeatTimes) {
        const d = now - bt;
        if (Math.abs(d) < Math.abs(closestDelta)) closestDelta = d;
      }
      if (Math.abs(closestDelta) < 250) calibDeltas.push(closestDelta);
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
  const GITHUB_RAW_VERSION_URL = 'https://raw.githubusercontent.com/BizleeRav/Project-Aplikasi-Rythm-Music/main/public/version.json';
  const GITHUB_RELEASE_APK_URL = 'https://github.com/BizleeRav/Project-Aplikasi-Rythm-Music/releases/latest/download/AuraBeat.apk';
  let pendingAndroidApkUrl = null;
  let desktopUpdateReady = false;
  let checkingDesktopUpdate = false;

  function formatBytesMB(bytes) {
    return (Math.max(0, Number(bytes) || 0) / (1024 * 1024)).toFixed(1);
  }

  function hideUpdateBanner() {
    const banner = document.getElementById('update-banner');
    if (banner) banner.classList.add('hidden');
  }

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
    if (serverApkUrl && /^https?:\/\//i.test(serverApkUrl)) return serverApkUrl;
    return GITHUB_RELEASE_APK_URL;
  }

  async function checkAndroidUpdate(manual = false) {
    const statusEl = document.getElementById('update-status-text');
    if (manual && statusEl) statusEl.textContent = 'Memeriksa pembaruan APK...';
    try {
      let data = null;
      try {
        const ghRes = await fetch(`${GITHUB_RAW_VERSION_URL}?_t=${Date.now()}`, { cache: 'no-store' });
        if (ghRes.ok) data = await ghRes.json();
      } catch (e) {}

      if (!data) {
        const res = await fetch(`${getApiBase()}/api/app-version?_t=${Date.now()}`, { cache: 'no-store' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        data = await res.json();
      }

      const androidInfo = data?.android || {};
      const remoteCode = Number(androidInfo.versionCode) || 1;
      const remoteName = androidInfo.versionName || data.version || '1.0.0';
      const localCode = global.AuraBeatAndroid?.getVersionCode ? Number(global.AuraBeatAndroid.getVersionCode()) : 1;

      if (remoteCode > localCode) {
        pendingAndroidApkUrl = resolveAndroidApkUrl(androidInfo.apkUrl);
        if (statusEl) statusEl.textContent = `Versi baru v${remoteName} tersedia!`;
        const hasNativeUpdater = typeof global.AuraBeatAndroid?.hasNativeAutoUpdater === 'function' &&
          global.AuraBeatAndroid.hasNativeAutoUpdater();
        if (manual || !hasNativeUpdater) {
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
        }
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
            const pct = Math.max(0, Math.min(100, Math.round(data.percent || 0)));
            let detail = `${pct}%`;
            if (data.total > 0) {
              const speedMb = formatBytesMB(data.bytesPerSecond);
              detail = `${pct}% • ${formatBytesMB(data.transferred)} / ${formatBytesMB(data.total)} MB${data.bytesPerSecond > 0 ? ` (${speedMb} MB/s)` : ''}`;
            }
            if (statusEl) statusEl.textContent = `Mengunduh update (${detail})...`;
            showUpdateBanner({
              title: 'Mengunduh Update AuraBeat',
              desc: `Progres unduhan: ${detail}`,
              progressPct: pct
            });
          } else if (data.state === 'downloaded') {
            checkingDesktopUpdate = false;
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
            checkingDesktopUpdate = false;
            if (statusEl) statusEl.textContent = `Sudah versi terbaru (v${data.version})`;
          } else if (data.state === 'error') {
            checkingDesktopUpdate = false;
            const shortMsg = String(data.message || 'Gagal memeriksa update').split('\n')[0].slice(0, 110);
            console.warn('[AutoUpdater]', data.message || shortMsg);
            if (statusEl) statusEl.textContent = `Gagal cek/unduh update: ${shortMsg}`;
            hideUpdateBanner();
          }
        });
      }

      if (btnCheck) {
        btnCheck.onclick = async () => {
          if (desktopUpdateReady) {
            global.electronAPI.installUpdate();
            return;
          }
          if (checkingDesktopUpdate) return;
          checkingDesktopUpdate = true;
          if (statusEl) statusEl.textContent = 'Memeriksa pembaruan...';
          try {
            const res = await global.electronAPI.checkForUpdates();
            if (res && !res.supported) {
              checkingDesktopUpdate = false;
              if (statusEl) statusEl.textContent = res.message;
              showToast(res.message);
            } else if (res && res.error) {
              checkingDesktopUpdate = false;
              const shortErr = String(res.error).split('\n')[0].slice(0, 110);
              if (statusEl) statusEl.textContent = `Gagal cek/unduh update: ${shortErr}`;
            }
          } catch (err) {
            checkingDesktopUpdate = false;
            if (statusEl) statusEl.textContent = `Gagal cek/unduh update: ${err?.message || err}`;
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
