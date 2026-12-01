const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const os = require('os');
const ytSearch = require('yt-search');

const app = express();
const PORT = process.env.PORT || 3100;
const IS_SERVERLESS = Boolean(
  process.env.VERCEL ||
  process.env.AWS_LAMBDA_FUNCTION_NAME ||
  process.env.LAMBDA_TASK_ROOT ||
  process.env.NOW_REGION
);

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(cors());
app.use(express.json({ limit: '2mb' }));

// Serve static assets
app.use(express.static(path.join(__dirname, 'public'), {
  setHeaders: (res, filePath) => {
    if (/\.(jpg|jpeg|png|webp|svg|ico|mp3|wav|ogg)$/i.test(filePath)) {
      res.set('Cache-Control', 'public, max-age=604800, immutable');
    } else {
      res.set('Cache-Control', 'no-cache');
    }
  }
}));

// ---- Network Info Helper ----
function getNetworkIps() {
  const interfaces = os.networkInterfaces();
  const candidates = [];
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        if (iface.address.startsWith('169.254.')) continue;
        const isVirtual = /virtual|vbox|vmware|wsl/i.test(name) || iface.address.startsWith('192.168.56.');
        const isWifi = /wi-?fi|wireless|wlan/i.test(name);
        candidates.push({
          name,
          address: iface.address,
          isWifi,
          isVirtual,
          priority: isWifi ? 10 : (isVirtual ? 1 : 5)
        });
      }
    }
  }
  candidates.sort((a, b) => b.priority - a.priority);
  return candidates;
}

function getPrimaryIp() {
  const ips = getNetworkIps();
  return ips.length > 0 ? ips[0].address : 'localhost';
}

// ---- Health & Network Endpoints ----
let pkgVersion = '1.3.1';
try {
  pkgVersion = require('./package.json').version || pkgVersion;
} catch (e) {}

app.get('/api/health', (req, res) => {
  res.json({
    success: true,
    app: 'AuraBeat',
    version: pkgVersion,
    serverless: IS_SERVERLESS
  });
});

app.get('/api/network-info', (req, res) => {
  const primaryIp = getPrimaryIp();
  const allIps = getNetworkIps();
  res.json({
    success: true,
    primaryIp,
    allIps,
    port: PORT,
    accessUrl: `http://${primaryIp}:${PORT}`
  });
});

// ---- YouTube Music Innertube & Audio Extractor ----
let innertubeClient = null;
let innertubeInitPromise = null;

async function getInnertube() {
  if (innertubeClient) return innertubeClient;
  if (innertubeInitPromise) return innertubeInitPromise;

  innertubeInitPromise = (async () => {
    try {
      const { Innertube } = await import('youtubei.js');
      innertubeClient = await Innertube.create({ retrieve_player: false });
      return innertubeClient;
    } catch (e) {
      console.warn('[Innertube] init warning:', e.message);
      innertubeClient = null;
      return null;
    } finally {
      innertubeInitPromise = null;
    }
  })();

  return innertubeInitPromise;
}

let ytdlInstance = null;
let chooseFormatFn = null;

async function getYtdl() {
  if (!ytdlInstance) {
    try {
      const mod = await import('@distube/ytdl-core');
      const YtdlClass = mod.Ytdl || mod.default?.Ytdl;
      chooseFormatFn = mod.chooseFormat || mod.default?.chooseFormat;
      if (YtdlClass) {
        const clientList = mod.Client
          ? [mod.Client.VisionOS, mod.Client.WebEmbedded, mod.Client.Tv, mod.Client.Mweb].filter(Boolean)
          : undefined;
        ytdlInstance = clientList ? new YtdlClass({ clients: clientList }) : new YtdlClass();
      }
    } catch (err) {
      console.warn('[ytdl] Could not load @distube/ytdl-core:', err.message);
    }
  }
  return { ytdl: ytdlInstance, chooseFormat: chooseFormatFn };
}

function normalizeForCompare(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[\s\-_:–—|()（）[\]【】'"“”‘’·/.,]/g, '')
    .trim();
}

function isArtistFuzzyMatch(normA, normB) {
  if (!normA || !normB) return false;
  if (normA === normB) return true;
  if (normA.length <= 3 || normB.length <= 3) return normA === normB;
  return normA.includes(normB) || normB.includes(normA);
}

function normalizeTrackKey(title, artist) {
  let t = String(title || '').toLowerCase();
  t = t
    .replace(/\s*[(（\[【《].*?[)）\]】》]/g, '')
    .replace(/\s*[-_–—]\s*(?:official\s*(?:video|mv|audio|lyric\s*video)?|mv|m\/v|lyrics?|audio).*$/gi, '')
    .replace(/[^a-z0-9\u3040-\u30ff\u4e00-\u9faf\uac00-\ud7af]+/gi, '')
    .trim();
  const a = normalizeForCompare(artist);
  return a ? `${a}:::${t}` : t;
}

function formatDuration(sec) {
  const total = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

async function searchYouTubeMusicSongs(query, limit = 24) {
  try {
    const yt = await getInnertube();
    if (!yt || !yt.music) return [];

    const res = await yt.music.search(query, { type: 'song' });
    const shelf = res.contents?.find(c => c.contents && c.contents.some(item => item && item.id)) || res.contents?.[0];
    const items = shelf?.contents?.filter(item => item && item.id) || [];

    return items.slice(0, limit).map(s => {
      const id = s.id;
      const seconds = s.duration?.seconds || 0;
      if (!id || (seconds > 0 && (seconds < 30 || seconds > 600))) return null;

      const title = s.title || '';
      const artist = s.artists?.map(a => a.name).join(', ') || 'Unknown Artist';
      const duration = s.duration?.text || formatDuration(seconds);

      const fallbackThumbnail = `https://i.ytimg.com/vi_webp/${id}/mqdefault.webp`;
      let thumbnail = fallbackThumbnail;
      if (s.thumbnails && s.thumbnails.length > 0) {
        const bestThumb = s.thumbnails.reduce(
          (best, cur) => ((cur?.width || 0) >= (best?.width || 0) ? cur : best),
          s.thumbnails[0]
        );
        const rawUrl = bestThumb?.url || '';
        if (rawUrl.includes('googleusercontent.com')) {
          // Keep YouTube Music's pre-cached thumbnail parameters intact to avoid Google CDN 429 rate-limits.
          thumbnail = rawUrl;
        } else if (rawUrl) {
          thumbnail = rawUrl.includes('ytimg.com')
            ? rawUrl.replace(/\/vi\/([^/]+)\/(?:hqdefault|mqdefault|sddefault|maxresdefault)\.jpg.*/i, '/vi_webp/$1/mqdefault.webp')
            : rawUrl;
        }
      }

      return {
        id,
        title,
        artist,
        album: s.album?.name || '',
        duration,
        seconds,
        thumbnail,
        fallbackThumbnail,
        isOfficial: true,
        tag: 'YT MUSIC',
        source: 'ytmusic'
      };
    }).filter(Boolean);
  } catch (e) {
    console.warn('[Search] searchYouTubeMusicSongs error:', e.message);
    return [];
  }
}

const LABEL_CHANNEL_REGEX = /^(?:hybe\s*labels?|1thek(?:\s*\(.*?\))?|smtown|jyp\s*entertainment|yg\s*entertainment|stone\s*music(?:\s*entertainment)?|starshiptv|starship|woollim|pledis|cube|fnc|kq\s*entertainment|theblacklabel|wm\s*entertainment|rbw|wakeone|mnet(?:\s*k-pop)?|kbs\s*kpop|mbc\s*kpop|sbs\s*kpop|genie\s*music|warner\s*music(?:\s*\w+)?|sony\s*music(?:\s*\w+)?|universal\s*music(?:\s*\w+)?|vevo|youtube(?:\s*music)?|avex|king\s*records|ponycanyon|topic)$/i;

function applyVersionMismatchPenalty(score, candidateTitle, targetTitle) {
  const cTitle = (candidateTitle || '').toLowerCase();
  const tTitle = (targetTitle || '').toLowerCase();
  const checks = [
    /\b(?:japanese|jp)\s*(?:ver|version)?\b/i,
    /\b(?:english|en|eng)\s*(?:ver|version)?\b/i,
    /\b(?:korean|kr|kor)\s*(?:ver|version)?\b/i,
    /\bacoustic\b/i,
    /\bremix\b/i,
    /\bsped\s*up\b/i,
    /\bslowed\b/i,
    /\blive\b/i,
    /\binst(?:rumental)?\b/i,
    /\borchestra(?:\s*ver(?:sion)?)?\b/i,
    /\bmusic\s*box\b/i,
    /\bpiano(?:\s*ver(?:sion)?)?\b/i,
    /\bkaraoke\b/i,
    /\bcover\b/i
  ];
  for (const rx of checks) {
    if (rx.test(cTitle) && !rx.test(tTitle)) return -9999;
  }
  return score;
}

const studioTrackCache = new Map();

async function resolveStudioTrack(videoId, title, artist, expectedDuration = 0) {
  if (!videoId && !title) return null;
  if (videoId && studioTrackCache.has(videoId)) {
    return studioTrackCache.get(videoId);
  }
  try {
    const yt = await getInnertube();
    if (!yt || !yt.music) return null;

    let cleanTitle = (title || '')
      .replace(/^\s*\[[^\]]+\]\s*/g, '')
      .replace(/\s*[-_–—]\s*(?:official\s*(?:video|mv|film|audio)?|m\/v|mv).*$/gi, '')
      .replace(/\s*[(（\[【《](?:official\s*(?:video|mv|film|audio)?|m\/v|mv|hd|4k)[)）\]】》].*$/gi, '')
      .replace(/\b(?:official\s*(?:video|mv|film|audio)?|m\/v|mv)\b/gi, '')
      .trim();
    let cleanArtist = (artist || '').replace(/- topic\b/gi, '').trim();
    const isPublisher = !cleanArtist || LABEL_CHANNEL_REGEX.test(cleanArtist) || /1thek|starship|smtown|jyp|hybe|vevo|official|topic/i.test(cleanArtist);
    if (isPublisher) cleanArtist = '';

    if (cleanTitle.includes(' - ') && !cleanArtist) {
      const parts = cleanTitle.split(' - ');
      cleanArtist = parts[0].trim();
      cleanTitle = parts.slice(1).join(' - ').trim();
    }

    const q = `${cleanTitle} ${cleanArtist}`.trim();
    if (!q) return null;

    const res = await yt.music.search(q, { type: 'song' });
    const shelf = res.contents?.find(c => c.contents && c.contents.some(item => item && item.id)) || res.contents?.[0];
    const items = shelf?.contents?.filter(item => item && item.id) || [];
    if (!items.length) return null;

    const normQ = normalizeForCompare(cleanTitle);
    const normArtist = normalizeForCompare(cleanArtist);
    let bestItem = null;
    let bestScore = -99999;

    for (const item of items) {
      const itemTitle = item.title || '';
      const itemArtist = item.artists?.map(a => a.name).join(', ') || '';
      const itemDurationSec = item.duration?.seconds || 0;
      if (applyVersionMismatchPenalty(100, itemTitle, cleanTitle) <= 0) continue;

      let score = 100;
      const normItemTitle = normalizeForCompare(itemTitle);
      const normItemArtist = normalizeForCompare(itemArtist);
      const isExact = normItemTitle === normQ;
      const isSub = normItemTitle.includes(normQ) || normQ.includes(normItemTitle);
      if (!isExact && !isSub) continue;

      score += isExact ? 120 : 60;
      if (normArtist) {
        score += isArtistFuzzyMatch(normItemArtist, normArtist) ? 80 : -60;
      }
      if (expectedDuration > 0 && itemDurationSec > 0) {
        const diff = Math.abs(itemDurationSec - expectedDuration);
        if (diff <= 5) score += 50;
        else if (diff <= 15) score += 25;
        else if (diff > 35) score -= 300;
      }
      if (score > bestScore) {
        bestScore = score;
        bestItem = item;
      }
    }

    if (bestItem && bestScore >= 120) {
      const result = {
        id: bestItem.id,
        title: bestItem.title || cleanTitle,
        artist: bestItem.artists?.map(a => a.name).join(', ') || cleanArtist,
        duration: bestItem.duration?.text || '0:00',
        seconds: bestItem.duration?.seconds || 0
      };
      if (videoId) studioTrackCache.set(videoId, result);
      return result;
    }
  } catch (e) {
    console.warn('[StudioResolver] warning:', e.message);
  }
  return null;
}

function sortTracksByRelevance(tracks, query) {
  if (!query || !Array.isArray(tracks) || tracks.length <= 1) return tracks;
  const qClean = query.toLowerCase().trim();
  const qWords = qClean.split(/\s+/).filter(w => w.length > 1);
  const wantsAlt = /\b(karaoke|cover|remix|dj|instrumental|piano|sped up|slowed|live|acoustic|nightcore)\b/i.test(qClean);

  const scored = tracks.map((t, index) => {
    let score = (tracks.length - index) * 10;
    const title = (t.title || '').toLowerCase();
    const artist = (t.artist || '').toLowerCase();

    if (!wantsAlt && /\b(karaoke|originally performed by|tribute to|piano version|piano karaoke|dj remix)\b/i.test(title)) {
      score -= 800;
    }
    if (title === qClean) score += 200;
    if (artist === qClean) score += 120;
    for (const w of qWords) {
      if (title.includes(w)) score += 25;
      if (artist.includes(w)) score += 35;
    }
    if (t.source === 'ytmusic' || t.isOfficial) score += 30;
    if (title.includes('official audio') || artist.includes('- topic')) score += 40;
    if (/\b(?:mv|m\/v|official\s*music\s*video)\b/i.test(title) && !wantsAlt) score -= 20;
    return { track: t, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.map(s => s.track);
}

// ---- Search Endpoint ----
app.get('/api/search', async (req, res) => {
  const rawQuery = req.query.q;
  if (!rawQuery || typeof rawQuery !== 'string' || !rawQuery.trim()) {
    return res.status(400).json({ success: false, error: 'Query parameter q is required' });
  }
  const query = rawQuery.trim().slice(0, 150);

  try {
    const seenIds = new Set();
    const seenKeys = new Set();
    const tracks = [];

    const ytmSongs = await searchYouTubeMusicSongs(query, 24);
    for (const s of ytmSongs) {
      if (!s.id || seenIds.has(s.id)) continue;
      const key = normalizeTrackKey(s.title, s.artist);
      if (key && seenKeys.has(key)) continue;
      seenIds.add(s.id);
      if (key) seenKeys.add(key);
      tracks.push(s);
    }

    if (tracks.length < 6) {
      const results = await ytSearch(`${query} official audio`);
      const candidates = results.videos || [];
      for (const v of candidates) {
        if (!v.videoId || v.seconds < 30 || v.seconds > 600) continue;
        if (seenIds.has(v.videoId)) continue;
        const key = normalizeTrackKey(v.title, v.author?.name);
        if (key && seenKeys.has(key)) continue;

        seenIds.add(v.videoId);
        if (key) seenKeys.add(key);

        tracks.push({
          id: v.videoId,
          title: v.title,
          artist: v.author?.name || 'Unknown Artist',
          duration: v.timestamp || formatDuration(v.seconds),
          seconds: v.seconds || 0,
          thumbnail: `https://i.ytimg.com/vi_webp/${v.videoId}/mqdefault.webp`,
          fallbackThumbnail: `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg`,
          isOfficial: /topic|official/i.test(`${v.author?.name || ''} ${v.title || ''}`),
          tag: 'YOUTUBE',
          source: 'yt'
        });
        if (tracks.length >= 24) break;
      }
    }

    const sorted = sortTracksByRelevance(tracks, query);
    return res.json({ success: true, count: sorted.length, tracks: sorted, source: ytmSongs.length ? 'ytmusic' : 'yt' });
  } catch (err) {
    console.error('[Search] error:', err.message);
    return res.status(500).json({ success: false, error: 'Gagal mencari lagu di YouTube Music' });
  }
});

// ---- Trending / Curated Rhythm Game Genres ----
const trendingCache = new Map(); // genre -> { tracks, expiresAt }
const TRENDING_TTL_MS = 15 * 60 * 1000;

const GENRE_QUERIES = {
  anime: 'YOASOBI LiSA Ado Kenshi Yonezu anime opening hits',
  jpop: 'J-Pop rhythm game upbeat hits YOASOBI Eve Yorushika',
  kpop: 'K-Pop upbeat dance hits aespa NewJeans BLACKPINK IVE',
  edm: 'EDM rhythm game electronic upbeat festival hits',
  vocaloid: 'Hatsune Miku Vocaloid rhythm game hits Senbonzakura',
  rock: 'J-Rock anime rock high BPM hits ONE OK ROCK',
  indo: 'Lagu Indonesia populer hits upbeat 2026',
  hits: 'Top Global Rhythm Upbeat Pop Hits'
};

app.get('/api/trending', async (req, res) => {
  const genre = String(req.query.genre || 'anime').toLowerCase();
  const searchQuery = GENRE_QUERIES[genre] || GENRE_QUERIES.anime;

  const cached = trendingCache.get(genre);
  if (cached && Date.now() < cached.expiresAt) {
    return res.json({ success: true, genre, tracks: cached.tracks, cached: true });
  }

  try {
    let tracks = await searchYouTubeMusicSongs(searchQuery, 18);
    if (!tracks || tracks.length < 6) {
      const results = await ytSearch(searchQuery);
      tracks = (results.videos || [])
        .filter(v => v.videoId && v.seconds >= 30 && v.seconds <= 600)
        .slice(0, 18)
        .map(v => ({
          id: v.videoId,
          title: v.title,
          artist: v.author?.name || 'Popular Artist',
          duration: v.timestamp || formatDuration(v.seconds),
          seconds: v.seconds || 0,
          thumbnail: `https://i.ytimg.com/vi_webp/${v.videoId}/mqdefault.webp`,
          fallbackThumbnail: `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg`,
          isOfficial: true,
          tag: 'YT',
          source: 'yt'
        }));
    }

    trendingCache.set(genre, { tracks, expiresAt: Date.now() + TRENDING_TTL_MS });
    return res.json({ success: true, genre, tracks, cached: false });
  } catch (err) {
    console.error('[Trending] error:', err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
});

// ---- Artist Official Catalog & Profile Endpoint (Ported from AuraSound) ----
const artistCatalogCache = new Map(); // normName -> { data, timestamp }
const ARTIST_CATALOG_TTL_MS = 15 * 60 * 1000;

function parseDurationText(str) {
  if (typeof str === 'number' && Number.isFinite(str)) return Math.max(0, Math.floor(str));
  const parts = String(str || '').trim().split(':').map(n => parseInt(n, 10));
  if (parts.some(n => !Number.isFinite(n))) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

function pickBestThumbnail(thumbnails, fallback) {
  if (!Array.isArray(thumbnails) || thumbnails.length === 0) return fallback;
  const best = thumbnails.reduce(
    (acc, cur) => ((cur?.width || 0) >= (acc?.width || 0) ? cur : acc),
    thumbnails[0]
  );
  const rawUrl = best?.url || '';
  if (!rawUrl) return fallback;
  if (rawUrl.includes('googleusercontent.com')) return rawUrl;
  if (rawUrl.includes('ytimg.com')) {
    return rawUrl.replace(/\/vi\/([^/]+)\/(?:hqdefault|mqdefault|sddefault|maxresdefault)\.jpg.*/i, '/vi_webp/$1/mqdefault.webp');
  }
  return rawUrl;
}

function isStrictArtistMatch(targetArtist, trackArtist, trackTitle = '') {
  if (!targetArtist) return false;
  const targetKeywords = targetArtist.toLowerCase().split(/\s+/).filter(w => w.length >= 2);
  const art = (trackArtist || '').toLowerCase();
  const tit = (trackTitle || '').toLowerCase();
  if (targetKeywords.length === 0) {
    return art.includes(targetArtist.toLowerCase());
  }
  const matchesArtist = targetKeywords.some(kw => art.includes(kw));
  const matchesTitleFeat = /feat|ft\.|with|x\s/i.test(tit) && targetKeywords.some(kw => tit.includes(kw));
  return matchesArtist || matchesTitleFeat;
}

async function fetchArtistOfficialCatalog(rawArtistName) {
  const artistName = String(rawArtistName || '').replace(/\s*-\s*Topic$/i, '').trim();
  if (!artistName) {
    return {
      artistInfo: { name: '', subtitle: '', avatar: '/icons/icon.png', banner: '' },
      allOfficialTracks: [],
      hasOfficialPlaylist: false
    };
  }

  const cacheKey = normalizeForCompare(artistName) || artistName.toLowerCase();
  const cached = artistCatalogCache.get(cacheKey);
  if (cached && (Date.now() - cached.timestamp < ARTIST_CATALOG_TTL_MS)) {
    return cached.data;
  }

  const yt = await getInnertube();
  const artistInfo = {
    name: artistName,
    subtitle: 'Artis YouTube Music',
    avatar: '/icons/icon.png',
    banner: ''
  };

  let allOfficialTracks = [];
  let hasOfficialPlaylist = false;

  if (yt && yt.music) {
    try {
      const searchRes = await yt.music.search(artistName);
      const card = searchRes.contents?.find(c => c.type === 'MusicCardShelf');
      if (card) {
        if (card.title?.text) artistInfo.name = card.title.text;
        if (card.subtitle?.text) artistInfo.subtitle = card.subtitle.text;
        const avatarUrl = pickBestThumbnail(card.thumbnail?.contents, '');
        if (avatarUrl) {
          artistInfo.avatar = avatarUrl;
          artistInfo.banner = avatarUrl;
        }

        const artistBrowseId = card.title?.endpoint?.payload?.browseId || card.on_tap?.payload?.browseId;
        if (artistBrowseId) {
          try {
            const artistChannel = await yt.music.getArtist(artistBrowseId);
            const topSongsShelf = artistChannel.sections?.find(sec =>
              sec.type === 'MusicShelf' || /top songs|songs|lagu/i.test(sec.title?.text || sec.header?.title?.text || '')
            );

            const playlistBrowseId = topSongsShelf?.endpoint?.payload?.browseId;
            if (playlistBrowseId) {
              const pl = await yt.music.getPlaylist(playlistBrowseId);
              if (pl && Array.isArray(pl.items) && pl.items.length > 0) {
                hasOfficialPlaylist = true;
                allOfficialTracks = pl.items.map(item => {
                  const id = item.id;
                  if (!id) return null;
                  const fallbackThumbnail = `https://i.ytimg.com/vi_webp/${id}/mqdefault.webp`;
                  const itemThumbs = item.thumbnails || item.thumbnail?.contents || [];
                  const thumbnail = pickBestThumbnail(itemThumbs, artistInfo.avatar !== '/icons/icon.png' ? artistInfo.avatar : fallbackThumbnail);
                  const itemArtist = Array.isArray(item.artists)
                    ? item.artists.map(a => a.name).join(', ')
                    : (typeof item.author === 'string' ? item.author : artistInfo.name);
                  const durationStr = typeof item.duration === 'string' ? item.duration : (item.duration?.text || '3:30');
                  const seconds = Number(item.duration?.seconds) || parseDurationText(durationStr);
                  if (seconds > 0 && (seconds < 30 || seconds > 600)) return null;

                  return {
                    id,
                    title: item.title || 'Unknown Title',
                    artist: itemArtist || artistInfo.name,
                    duration: durationStr,
                    seconds,
                    thumbnail,
                    fallbackThumbnail,
                    isOfficial: true,
                    tag: 'YT MUSIC',
                    source: 'ytmusic'
                  };
                }).filter(Boolean);
              }
            }
          } catch (chanErr) {
            console.warn('[Artist] Official playlist fetch warning:', chanErr.message);
          }
        }
      }
    } catch (metaErr) {
      console.warn('[Artist] Metadata fetch warning:', metaErr.message);
    }
  }

  const data = { artistInfo, allOfficialTracks, hasOfficialPlaylist };
  if (allOfficialTracks.length > 0) {
    artistCatalogCache.set(cacheKey, { data, timestamp: Date.now() });
    if (artistCatalogCache.size > 100) {
      artistCatalogCache.delete(artistCatalogCache.keys().next().value);
    }
  }
  return data;
}

app.get('/api/artist/:name', async (req, res) => {
  const rawArtistName = String(req.params.name || '').trim();
  if (!rawArtistName) {
    return res.status(400).json({ success: false, error: 'Artist name required' });
  }

  const artistName = rawArtistName.replace(/\s*-\s*Topic$/i, '').trim();
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.max(10, Math.min(50, parseInt(req.query.limit, 10) || 20));

  try {
    const { artistInfo, allOfficialTracks, hasOfficialPlaylist } = await fetchArtistOfficialCatalog(artistName);

    let paginatedTracks = [];
    let hasMore = false;

    if (hasOfficialPlaylist && allOfficialTracks.length > 0) {
      const matched = allOfficialTracks.filter(t => isStrictArtistMatch(artistInfo.name, t.artist, t.title));
      const pool = matched.length > 0 ? matched : allOfficialTracks;
      const startIdx = (page - 1) * limit;
      paginatedTracks = pool.slice(startIdx, startIdx + limit);
      hasMore = pool.length > startIdx + limit;
    } else {
      let rawTracks = await searchYouTubeMusicSongs(artistName, 40);
      if (!rawTracks || rawTracks.length === 0) {
        const ytRes = await ytSearch(`${artistName} official audio`);
        rawTracks = (ytRes.videos || [])
          .filter(v => v.videoId && v.seconds >= 30 && v.seconds <= 600)
          .slice(0, 30)
          .map(v => ({
            id: v.videoId,
            title: v.title,
            artist: v.author?.name || artistInfo.name,
            duration: v.timestamp || formatDuration(v.seconds),
            seconds: v.seconds || 0,
            thumbnail: `https://i.ytimg.com/vi_webp/${v.videoId}/mqdefault.webp`,
            fallbackThumbnail: `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg`,
            isOfficial: /topic|official/i.test(`${v.author?.name || ''} ${v.title || ''}`),
            tag: 'YOUTUBE',
            source: 'yt'
          }));
      }

      const matched = (rawTracks || []).filter(t => isStrictArtistMatch(artistInfo.name, t.artist, t.title));
      const pool = matched.length > 0 ? matched : (rawTracks || []);
      const startIdx = (page - 1) * limit;
      paginatedTracks = pool.slice(startIdx, startIdx + limit);
      hasMore = pool.length > startIdx + limit;
    }

    if ((!artistInfo.avatar || artistInfo.avatar === '/icons/icon.png') && paginatedTracks.length > 0) {
      artistInfo.avatar = paginatedTracks[0].thumbnail;
      artistInfo.banner = paginatedTracks[0].thumbnail;
    }

    return res.json({
      success: true,
      artist: artistInfo,
      tracks: paginatedTracks,
      page,
      limit,
      hasMore
    });
  } catch (err) {
    console.error('[Artist] error:', err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
});

// ---- Direct Audio Streaming Endpoint ----
const streamUrlCache = new Map(); // videoId -> { format, mimeType, contentLength, expiresAt }

app.get('/api/stream-audio', async (req, res) => {
  let videoId = String(req.query.id || '').trim();
  if (!videoId) {
    return res.status(400).json({ success: false, error: 'Video ID is required' });
  }

  const title = String(req.query.title || '');
  const artist = String(req.query.artist || '');
  const duration = parseFloat(req.query.duration || 0);
  const preferStudio = req.query.preferStudio !== 'false';

  if (preferStudio && (title || videoId)) {
    try {
      const studioTrack = await resolveStudioTrack(videoId, title, artist, duration);
      if (studioTrack && studioTrack.id && studioTrack.id !== videoId) {
        videoId = studioTrack.id;
        res.setHeader('X-Resolved-Studio-Id', videoId);
      }
    } catch (e) {}
  }

  try {
    const { ytdl, chooseFormat } = await getYtdl();
    if (!ytdl) {
      return res.status(503).json({ success: false, error: 'Audio extractor not available' });
    }

    let cached = streamUrlCache.get(videoId);
    if (!cached || Date.now() > cached.expiresAt || !cached.format) {
      const info = await ytdl.getInfo(videoId);
      const audioOnlyFormats = (info.formats || []).filter(f => f.hasAudio && !f.hasVideo);
      let format = null;

      if (IS_SERVERLESS) {
        // Vercel function response cap is ~4.5MB; prefer compact ~96-128kbps audio under 4MB
        const underCap = audioOnlyFormats
          .filter(f => Number(f.contentLength) > 0 && Number(f.contentLength) <= 4_000_000)
          .sort((a, b) => (Number(b.audioBitrate) || 0) - (Number(a.audioBitrate) || 0));
        if (underCap.length > 0) {
          format = underCap[0];
        } else {
          const sortedAsc = [...audioOnlyFormats].sort((a, b) => (Number(a.contentLength) || 9e9) - (Number(b.contentLength) || 9e9));
          format = sortedAsc[0] || null;
        }
      }

      if (!format) {
        const opusFormats = audioOnlyFormats
          .filter(f => (f.mimeType || '').toLowerCase().includes('webm') || (f.codecs || '').toLowerCase().includes('opus'))
          .sort((a, b) => (Number(b.audioBitrate) || 0) - (Number(a.audioBitrate) || 0));
        if (opusFormats.length > 0) {
          format = opusFormats[0];
        } else if (chooseFormat) {
          try {
            format = chooseFormat(info.formats, { filter: f => f.hasAudio && !f.hasVideo, quality: 'highestaudio' });
          } catch (e) {
            format = audioOnlyFormats[0] || (info.formats || []).find(f => f.hasAudio);
          }
        } else {
          format = audioOnlyFormats[0] || (info.formats || []).find(f => f.hasAudio);
        }
      }

      if (!format) {
        return res.status(404).json({ success: false, error: 'Audio stream format not available' });
      }

      cached = {
        format,
        mimeType: format.mimeType || 'audio/webm',
        contentLength: Number(format.contentLength) || 0,
        expiresAt: Date.now() + 3 * 3600 * 1000
      };
      streamUrlCache.set(videoId, cached);
    }

    const rangeHeader = req.headers.range;
    const contentLength = cached.contentLength;
    const downloadOpts = { format: cached.format };

    if (rangeHeader && contentLength > 0) {
      const parts = rangeHeader.replace(/bytes=/, '').split('-');
      const start = parseInt(parts[0], 10);
      const rawEnd = parts[1] ? parseInt(parts[1], 10) : contentLength - 1;
      const end = Number.isFinite(rawEnd) ? Math.min(rawEnd, contentLength - 1) : contentLength - 1;

      if (!Number.isFinite(start) || start < 0 || start >= contentLength || end < start) {
        return res.status(416).set('Content-Range', `bytes */${contentLength}`).end();
      }

      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${contentLength}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': (end - start) + 1,
        'Content-Type': cached.mimeType,
        'Cache-Control': 'private, max-age=3600',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Expose-Headers': 'Content-Type, Content-Length, Content-Range, Accept-Ranges, X-Resolved-Studio-Id'
      });
      downloadOpts.range = { start, end };
    } else {
      const headers = {
        'Content-Type': cached.mimeType,
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'private, max-age=3600',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Expose-Headers': 'Content-Type, Content-Length, Content-Range, Accept-Ranges, X-Resolved-Studio-Id'
      };
      if (contentLength > 0) headers['Content-Length'] = contentLength;
      res.writeHead(200, headers);
    }

    const audioStream = await ytdl.download(videoId, downloadOpts);
    audioStream.on('error', (streamErr) => {
      console.warn('[Stream-Audio] pipe error:', streamErr.message);
      if (!res.headersSent) res.status(500).end();
      else res.end();
    });
    audioStream.pipe(res);

    req.on('close', () => {
      if (audioStream && typeof audioStream.destroy === 'function') {
        audioStream.destroy();
      }
    });
  } catch (err) {
    streamUrlCache.delete(videoId);
    console.warn(`[Stream-Audio] Error for ${videoId}:`, err.message);
    if (!res.headersSent) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }
});

// ---- App Version & Auto-Update Metadata API ----
app.get('/api/app-version', (req, res) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  const vPath = path.join(__dirname, 'public', 'version.json');
  if (fs.existsSync(vPath)) {
    return res.sendFile(path.resolve(vPath));
  }
  return res.json({
    version: '1.0.0',
    desktop: {
      version: '1.0.0',
      githubRepo: 'https://github.com/BizleeRav/Project-Aplikasi-Rythm-Music'
    },
    android: {
      versionCode: 5,
      versionName: pkgVersion,
      apkUrl: 'https://rythm-music-app.vercel.app/download/AuraBeat.apk'
    }
  });
});

// ---- Direct APK Download ----
app.get(['/download/apk', '/download/AuraBeat.apk'], (req, res) => {
  const p1 = path.join(__dirname, 'public', 'download', 'AuraBeat.apk');
  const p2 = path.join(__dirname, 'dist', 'AuraBeat.apk');
  const target = fs.existsSync(p1) ? p1 : (fs.existsSync(p2) ? p2 : null);
  if (target) {
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader('Content-Disposition', 'attachment; filename="AuraBeat.apk"');
    return res.sendFile(path.resolve(target));
  }
  return res.redirect(302, 'https://raw.githubusercontent.com/BizleeRav/Project-Aplikasi-Rythm-Music/main/public/download/AuraBeat.apk');
});

if (!process.env.VERCEL && !process.env.NO_SERVER_LISTEN) {
  const server = app.listen(PORT, '0.0.0.0', () => {
    const primaryIp = getPrimaryIp();
    console.log(`\n======================================================`);
    console.log(`🥁 AURABEAT SERVER BERJALAN!`);
    console.log(`💻 Laptop : http://localhost:${PORT}`);
    console.log(`📱 LAN HP : http://${primaryIp}:${PORT}`);
    console.log(`======================================================\n`);
  });
  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.log(`[Server] Port ${PORT} already in use, reusing existing server instance.`);
    } else {
      console.error('[Server] Listen error:', err);
    }
  });
}

module.exports = app;
