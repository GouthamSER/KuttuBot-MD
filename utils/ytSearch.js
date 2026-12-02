/**
 * YouTube search with fallback.
 *   1) yt-search (scrapes youtube.com, can break: header overflow, consent pages, IP blocks)
 *   2) btch backend /yts (no YouTube scraping from this host)
 * Returns { videos: [{ title, url, videoId, timestamp, thumbnail, author }] }
 */
const { btch } = require('./btch');

let ytsLib = null;
try { ytsLib = require('yt-search'); } catch {}

const ID_RE = /(?:youtu\.be\/|v=|shorts\/|embed\/|\/v\/)([a-zA-Z0-9_-]{11})/;
const pick = (o, keys) => { for (const k of keys) if (o?.[k]) return o[k]; return ''; };

function normalizeBtch(v) {
  const rawUrl = pick(v, ['url', 'link', 'videoUrl']);
  const id = v.videoId || v.id || (rawUrl.match(ID_RE) || [])[1] || '';
  const url = rawUrl || (id ? `https://youtu.be/${id}` : '');
  const dur = pick(v, ['timestamp', 'duration', 'length']);
  const who = pick(v, ['author', 'channel', 'channelTitle', 'uploader']);
  return {
    title: pick(v, ['title', 'name']) || 'audio',
    url,
    videoId: id,
    timestamp: typeof dur === 'object' ? (dur.timestamp || dur.text || '') : String(dur || ''),
    thumbnail: pick(v, ['thumbnail', 'image', 'thumb']) || (id ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : ''),
    author: typeof who === 'object' ? (who.name || who.title || '') : who
  };
}

async function search(query) {
  if (ytsLib) {
    try {
      const r = await ytsLib(query);
      if (r?.videos?.length) return { videos: r.videos, source: 'yt-search' };
    } catch (e) {
      console.log('[ytSearch] yt-search failed:', e.message, '-> btch');
    }
  }
  const b = await btch.yts(query);
  if (!b.status) throw new Error(b.message || 'btch yts failed');
  const d = b.result;
  const list = (Array.isArray(d) ? d : d?.videos || d?.result || d?.data || d?.items || [])
    .filter((x) => x && typeof x === 'object')
    .map(normalizeBtch)
    .filter((v) => v.url);
  return { videos: list, source: 'btch' };
}

/** best-effort metadata for a video id (null on failure) */
async function info(videoId) {
  if (!ytsLib) return null;
  try { return await ytsLib({ videoId }); } catch { return null; }
}

module.exports = { search, info };
