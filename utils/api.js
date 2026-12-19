/**
 * API Integration Utilities
 */

const axios = require('axios');
const config = require('../config');
const providers = require('./providers');

const api = axios.create({
  timeout: 30000,
  headers: {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
  }
});


// ---------------------------------------------------------------------------
// Knight API - primary downloader. Every command tries this FIRST, then falls
// back to the older APIs/scrapers. Response: { success:true, result:{ download } }
// ---------------------------------------------------------------------------
// Config-safe: works even if config.js is an old copy without knight keys,
// or env base has no protocol / trailing slash.
const knightBase = () => {
  let b = String(config.knightApiBase || process.env.KNIGHT_API_BASE || 'https://knightbotapi.stream').trim();
  if (!/^https?:\/\//i.test(b)) b = 'https://' + b;
  return b.replace(/\/+$/, '');
};
const knightKey = () => String(config.knightApiKey || process.env.KNIGHT_API_KEY || 'knight').trim();

const knightGet = (path, params = {}, timeout = 60000) => providers.guarded('knight', () => knightGetRaw(path, params, timeout));
const knightGetRaw = async (path, params = {}, timeout = 60000) => {
  const res = await axios.get(`${knightBase()}${path}`, {
    params: { apikey: knightKey(), ...params },
    headers: {
      'X-API-Key': knightKey(),
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      'Accept': 'application/json, text/plain, */*'
    },
    timeout
  });
  const data = res.data;
  if (!data || data.success === false || !data.result) {
    throw new Error(`Knight API ${path} returned no result`);
  }
  return data.result;
};

// Pull every media url out of a Knight result (string, array, or nested fields)
const knightExtractMedia = (result) => {
  const out = [];
  const seen = new Set();
  const push = (u, type) => {
    if (typeof u !== 'string' || !/^https?:\/\//i.test(u) || seen.has(u)) return;
    seen.add(u);
    out.push({ url: u, type: type || (/\.(mp4|mov|webm|mkv)(\?|$)/i.test(u) ? 'video' : (/\.(jpe?g|png|webp|gif)(\?|$)/i.test(u) ? 'image' : undefined)) });
  };
  const walk = (v, type) => {
    if (!v) return;
    if (typeof v === 'string') return push(v, type);
    if (Array.isArray(v)) return v.forEach(x => walk(x, type));
    if (typeof v === 'object') {
      const t = v.type === 'video' || v.type === 'image' ? v.type : type;
      const direct = v.download || v.url || v.link || v.video || v.image;
      if (direct) walk(direct, t);
    }
  };
  walk(result.download);
  if (!out.length) { walk(result.items); walk(result.medias); walk(result.media); walk(result.video); walk(result.url); }
  return out;
};

const { btch, btchGet } = require('./btch'); // all btch-downloader endpoints, no npm package

const knightMeta = (result) => ({
  title: result.title || result.caption || result.desc || '',
  thumbnail: result.thumbnail || result.thumb || result.cover || '',
  author: result.author || result.username || result.owner?.username || result.user?.username || ''
});

// API Endpoints
const APIs = {
  knightGet,
  knightExtractMedia,
  btchGet,
  btch,
  // btch youtube (primary for song/video). -> { download, title, thumbnail }
  btchYtAudio: (url) => providers.btchYt(url, 'mp3'),
  btchYtVideo: (url) => providers.btchYt(url, 'mp4'),
  ytAudioMulti: (url) => providers.ytAudio(url),
  ytVideoMulti: (url) => providers.ytVideo(url),

  // Translate
  translate: async (text, to = 'en') => {
    try {
      const response = await api.get(`https://api.siputzx.my.id/api/tools/translate`, {
        params: { text, to }
      });
      const translation = response.data?.data?.translatedText || response.data?.translation || '';
      return { ...response.data, translation };
    } catch (error) {
      throw new Error('Translation failed');
    }
  },
  
  // Random Meme
  getMeme: async () => {
    try {
      const response = await api.get('https://meme-api.com/gimme');
      return response.data;
    } catch (error) {
      throw new Error('Failed to fetch meme');
    }
  },
  
  // Random Joke
  getJoke: async () => {
    try {
      const response = await api.get('https://official-joke-api.appspot.com/random_joke');
      return response.data;
    } catch (error) {
      throw new Error('Failed to fetch joke');
    }
  },
  
  // Shorten URL
  shortenUrl: async (url) => {
    try {
      const response = await api.get(`https://tinyurl.com/api-create.php`, {
        params: { url }
      });
      return response.data;
    } catch (error) {
      throw new Error('Failed to shorten URL');
    }
  },
  
  // Wikipedia Search
  wikiSearch: async (query) => {
    try {
      const response = await api.get(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(query)}`);
      return response.data;
    } catch (error) {
      throw new Error('Wikipedia search failed');
    }
  },
  

  // ---- Knight API (primary) ----
  getKnightAudio: async (youtubeUrlOrQuery) => {
    const isUrl = /^https?:\/\//i.test(youtubeUrlOrQuery);
    const result = await knightGet('/api/download/ytaudio', {
      format: '128kbps',
      ...(isUrl ? { url: youtubeUrlOrQuery } : { query: youtubeUrlOrQuery })
    });
    const media = knightExtractMedia(result);
    if (!media.length) throw new Error('Knight ytaudio returned no download');
    return { download: media[0].url, ...knightMeta(result) };
  },

  getKnightVideo: async (youtubeUrlOrQuery, format = '720p') => {
    const isUrl = /^https?:\/\//i.test(youtubeUrlOrQuery);
    const result = await knightGet('/api/download/ytmp4', {
      format,
      ...(isUrl ? { url: youtubeUrlOrQuery } : { query: youtubeUrlOrQuery })
    });
    const media = knightExtractMedia(result);
    if (!media.length) throw new Error('Knight ytmp4 returned no download');
    return { download: media[0].url, ...knightMeta(result) };
  },

  // service: tiktok | instagram | facebook | pinterest | twitter
  // returns { media:[{url,type}], title, thumbnail }
  getKnightMedia: async (service, url, timeout) => {
    const result = await knightGet(`/api/download/${service}`, { url }, timeout);
    const media = knightExtractMedia(result);
    if (!media.length) throw new Error(`Knight ${service} returned no download`);
    return { media, ...knightMeta(result) };
  },

  // Strip tracking params (?igsh=, ?knvt=, ?utm_*) and extract the bare IG url from message text.
  // Returns null if no Instagram url found.
  cleanInstagramUrl: (text) => {
    const m = String(text || '').match(/https?:\/\/(?:www\.)?(?:instagram\.com|instagr\.am)\/[^\s]+/i);
    if (!m) return null;
    try {
      const u = new URL(m[0]);
      u.search = '';
      u.hash = '';
      let out = u.toString();
      if (!out.endsWith('/')) out += '/';
      return out;
    } catch {
      return null;
    }
  },

  // Drop-in for ruhend igdl(): samra (primary) -> btch -> Knight -> multi-provider -> ruhend. Returns { data:[{url,type}] }
  // Every provider's output is filtered: snapsave-based scrapers sometimes return junk like
  // "https://snapsave.app&dl=1" (no real media host) -> ENOTFOUND.
  // Throws Error with .code = 'RATE_LIMIT' | 'TIMEOUT' | 'NO_MEDIA'.
  igdlWithKnight: async (rawUrl) => {
    const url = APIs.cleanInstagramUrl(rawUrl) || rawUrl;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const isRealMediaUrl = (u) => {
      try {
        const x = new URL(u);
        if (!/^https?:$/.test(x.protocol)) return false;
        if (!x.hostname.includes('.') || /[&=?]/.test(x.hostname)) return false;
        if (/^(www\.)?snapsave\.app$/i.test(x.hostname) && (x.pathname === '/' || x.pathname === '')) return false;
        return true;
      } catch {
        return false;
      }
    };
    const clean = (arr) => (Array.isArray(arr) ? arr : []).filter((m) => m && isRealMediaUrl(m.url));
    let rateLimited = false;
    let timedOut = false;
    const note = (e) => {
      const msg = `${e && e.code || ''} ${e && e.message || ''}`;
      if (/429|402/.test(msg)) rateLimited = true;
      if (/timeout|ETIMEDOUT|ECONNABORTED/i.test(msg)) timedOut = true;
    };

    // 0) apisamra (primary)
    try {
      const r = await providers.samraMedia('instagram', url);
      const data = clean(r.data);
      if (data.length) return { data, title: r.title };
      console.log('samra instagram returned no valid media');
    } catch (e) {
      note(e);
      console.log('samra instagram failed:', e.message);
    }

    // 1) Knight: 10s timeout, 1 retry (only for 429 / timeout)
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const k = await APIs.getKnightMedia('instagram', url, 10000);
        const data = clean(k.media);
        if (data.length) return { data, title: k.title, author: k.author };
        break;
      } catch (e) {
        note(e);
        console.log(`Knight instagram failed (try ${attempt + 1}/2): ${e.message}`);
        if (e.skipped || e.response?.status === 402 || attempt === 1 || !(rateLimited || timedOut)) break;
        await sleep(1000);
      }
    }

    // 2) btch igdl
    try {
      const b = await btch.igdl(url);
      const data = b.status ? clean((b.result || []).filter((x) => x.url).map((x) => ({ url: x.url }))) : [];
      if (data.length) return { data };
      console.log('btch igdl returned no valid media:', b.message || '');
    } catch (e) {
      note(e);
      console.log('btch igdl failed:', e.message);
    }

    // Multi-provider layer: SaveIG-style scrapers + community REST APIs (circuit breaker + hedging)
    try {
      const r = await providers.instagram(url);
      const data = clean(r.data);
      if (data.length) return { data, title: r.title };
      console.log('providers.instagram returned no valid media');
    } catch (e) {
      note(e);
      (e.errors || []).forEach((x) => note({ message: x.message, response: { status: x.status } }));
      console.log('providers.instagram failed:', e.message);
    }

    // ruhend-scraper (snapsave based)
    try {
      const res = await require('ruhend-scraper').igdl(url);
      const data = clean(res && res.data);
      if (data.length) return { ...res, data };
      console.log('ruhend igdl returned no valid media');
    } catch (e) {
      note(e);
      console.log('ruhend igdl failed:', e.message);
    }

    const err = new Error('Instagram download failed: all providers failed');
    err.code = rateLimited ? 'RATE_LIMIT' : timedOut ? 'TIMEOUT' : 'NO_MEDIA';
    throw err;
  },

  // Song/Video fallback: ruhend-scraper

  getRuhendDownloadByUrl: async (youtubeUrl) => {
    try {
      const ruhend = require('ruhend-scraper');
      const fn = ruhend.ytmp3 || ruhend.yta;
      if (typeof fn === 'function') {
        const res = await fn(youtubeUrl);
        const download = res?.audio || res?.download || res?.url || res?.link || (typeof res === 'string' ? res : null);
        if (download) {
          return {
            download,
            title: res?.title || ''
          };
        }
      }
    } catch (e) {
      // continue to throw
    }
    throw new Error('ruhend-scraper returned no audio download');
  },

  getRuhendVideoByUrl: async (youtubeUrl) => {
    try {
      const ruhend = require('ruhend-scraper');
      const fn = ruhend.ytmp4 || ruhend.ytv;
      if (typeof fn === 'function') {
        const res = await fn(youtubeUrl);
        const download = res?.video || res?.download || res?.url || res?.link || (typeof res === 'string' ? res : null);
        if (download) {
          return {
            download,
            title: res?.title || ''
          };
        }
      }
    } catch (e) {
      // continue to throw
    }
    throw new Error('ruhend-scraper returned no video download');
  },
  
  // TikTok Download API
  getTikTokDownload: async (url) => {
    // 1) Knight (primary)
    try {
      const k = await APIs.getKnightMedia('tiktok', url);
      const vid = k.media.find(m => m.type !== 'image') || k.media[0];
      return { videoUrl: vid.url, title: k.title || 'TikTok Video' };
    } catch (e) {
      console.log('Knight tiktok failed, falling back to btch:', e.message);
    }
    // 2) btch ttdl (fallback)
    try {
      const t = await btch.ttdl(url);
      const v = t.status && Array.isArray(t.video) ? t.video.find((x) => typeof x === 'string' && /^https?:/.test(x)) : null;
      if (v) return { videoUrl: v, title: t.title || 'TikTok Video' };
      console.log('btch ttdl returned no video:', t.message || '');
    } catch (e) {
      console.log('btch ttdl failed:', e.message);
    }
    throw new Error('TikTok download failed');
  },
  
  // Screenshot Website API
  screenshotWebsite: async (url) => {
    try {
      const apiUrl = `https://api.siputzx.my.id/api/tools/ssweb?url=${encodeURIComponent(url)}`;
      const response = await axios.get(apiUrl, {
        timeout: 30000,
        responseType: 'arraybuffer',
        headers: {
          'accept': '*/*',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
        }
      });
      
      // Return the image buffer directly (API returns PNG binary)
      if (response.headers['content-type']?.includes('image')) {
        return Buffer.from(response.data);
      }
      
      // If API returns JSON with URL, try to parse it
      try {
        const data = JSON.parse(Buffer.from(response.data).toString());
        return data.url || data.data?.url || data.image || apiUrl;
      } catch (e) {
        // If not JSON, assume it's image data and return buffer
        return Buffer.from(response.data);
      }
    } catch (error) {
      throw new Error('Failed to take screenshot');
    }
  },
  
  // Text to Speech API (Google Translate TTS - no key required)
  textToSpeech: async (text, lang = 'en') => {
    const chunk = text.length > 200 ? text.slice(0, 200) : text;
    return `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${encodeURIComponent(lang)}&q=${encodeURIComponent(chunk)}`;
  }
};

module.exports = APIs;
