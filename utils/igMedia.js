/**
 * Shared Instagram CDN helpers (stream to temp file, detect media type)
 */
const axios = require('axios');
const fs = require('fs');
const path = require('path');
const { pipeline } = require('stream/promises');
const { getTempDir } = require('./tempManager');

const MAX_BYTES = 100 * 1024 * 1024;

// Stream IG CDN media to a temp file (no full-buffer in RAM -> avoids OOM kill, exit 137).
// Referer/Origin needed or CDN returns HTML. Validate type/size before use.
async function fetchMediaFile(mediaUrl, isVideo, maxBytes = MAX_BYTES) {
  const dir = getTempDir();
  const filePath = path.join(dir, `ig_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${isVideo ? 'mp4' : 'jpg'}`);
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
  const accept = isVideo ? 'video/mp4,video/*,*/*;q=0.8' : 'image/avif,image/webp,image/*,*/*;q=0.8';
  // IG CDN wants an instagram Referer; proxy/third-party download hosts (samra etc) often reject it.
  // Try each header set until one returns real media instead of an HTML page.
  const headerSets = [
    { 'User-Agent': UA, Referer: 'https://www.instagram.com/', Origin: 'https://www.instagram.com', Accept: accept },
    { 'User-Agent': UA, Accept: accept },
    { 'User-Agent': 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36', Accept: '*/*' }
  ];

  let res = null;
  let lastErr = null;
  for (const headers of headerSets) {
    try {
      const r = await axios.get(mediaUrl, { responseType: 'stream', timeout: 30000, maxRedirects: 5, validateStatus: (s) => s >= 200 && s < 300, headers });
      const ct = (r.headers['content-type'] || '').toLowerCase();
      if (/text\/html|application\/json/.test(ct)) { r.data.destroy(); lastErr = new Error(`blocked: got HTML page instead of media (${new URL(mediaUrl).host} rejected request)`); continue; }
      res = r;
      break;
    } catch (e) { lastErr = e; }
  }
  if (!res) throw lastErr || new Error('download failed');

  try {
    const contentType = (res.headers['content-type'] || '').toLowerCase();
    const expectedPrefix = isVideo ? 'video/' : 'image/';
    if (contentType && !contentType.startsWith(expectedPrefix) && contentType !== 'application/octet-stream' && !/^(video|image)\//.test(contentType)) {
      throw new Error(`unexpected content-type: ${contentType}`);
    }
    const declared = parseInt(res.headers['content-length'] || '0', 10);
    if (declared > maxBytes) throw new Error(`file too large: ${(declared / 1048576).toFixed(1)}MB`);

    let received = 0;
    res.data.on('data', (c) => {
      received += c.length;
      if (received > maxBytes) res.data.destroy(new Error('file too large'));
    });
    await pipeline(res.data, fs.createWriteStream(filePath));

    if (fs.statSync(filePath).size < 512) throw new Error('suspiciously small file');
    return filePath;
  } catch (err) {
    fs.promises.unlink(filePath).catch(() => {});
    throw err;
  }
}

// IG CDN urls have no extension; ask the CDN what it is. Returns 'video' | 'image' | null
async function detectMediaType(mediaUrl) {
  try {
    const res = await fetch(mediaUrl, {
      method: 'HEAD',
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }
    });
    const contentType = res.headers.get('content-type') || '';
    if (contentType.startsWith('video/')) return 'video';
    if (contentType.startsWith('image/')) return 'image';
  } catch (e) { /* fall through */ }
  return null;
}

// Remux mp4 -> faststart, non-fragmented (file -> file, no RAM). IG/DASH CDNs often serve fragmented
// mp4 (or moov at the end) which WhatsApp shows as undownloadable/blurred. Copy streams, no re-encode.
// Returns new path (old file removed); on any failure returns the original path.
function remuxMp4(filePath) {
  return new Promise((resolve) => {
    const out = filePath.replace(/\.mp4$/i, '') + '_fs.mp4';
    let done = false;
    const finish = (p) => { if (!done) { done = true; resolve(p); } };
    try {
      const ff = require('child_process').spawn(require('./ffmpeg'), ['-y', '-i', filePath, '-map', '0:v:0?', '-map', '0:a:0?', '-c', 'copy', '-movflags', '+faststart', out]);
      const timer = setTimeout(() => { ff.kill('SIGKILL'); }, 60000);
      ff.on('error', () => { clearTimeout(timer); fs.promises.unlink(out).catch(() => {}); finish(filePath); });
      ff.on('close', (code) => {
        clearTimeout(timer);
        try {
          if (code === 0 && fs.statSync(out).size > 512) { fs.promises.unlink(filePath).catch(() => {}); return finish(out); }
        } catch {}
        fs.promises.unlink(out).catch(() => {});
        finish(filePath);
      });
    } catch { finish(filePath); }
  });
}

module.exports = { fetchMediaFile, detectMediaType, remuxMp4 };
