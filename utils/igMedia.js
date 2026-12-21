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

// ffmpeg -i <file> (no ffprobe needed): parse streams from stderr
function probeMedia(filePath) {
  return new Promise((resolve) => {
    let err = '';
    try {
      const ff = require('child_process').spawn(require('./ffmpeg'), ['-hide_banner', '-i', filePath]);
      ff.stderr.on('data', (d) => { if (err.length < 20000) err += d; });
      ff.on('error', () => resolve({}));
      ff.on('close', () => {
        const v = err.match(/Video:\s*([a-z0-9_]+)[^\n]*?(\d{2,5})x(\d{2,5})/i);
        const a = err.match(/Audio:\s*([a-z0-9_]+)/i);
        const d = err.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
        resolve({
          video: v ? v[1].toLowerCase() : null,
          width: v ? parseInt(v[2], 10) : 0,
          height: v ? parseInt(v[3], 10) : 0,
          audio: a ? a[1].toLowerCase() : null,
          duration: d ? (+d[1]) * 3600 + (+d[2]) * 60 + parseFloat(d[3]) : 0,
          yuv420p: /yuv420p/.test(err)
        });
      });
    } catch { resolve({}); }
  });
}

// Re-encode to baseline-safe H.264/AAC (only when codec is not WhatsApp friendly). file -> file.
function transcodeMp4(filePath) {
  return new Promise((resolve) => {
    const out = filePath.replace(/\.mp4$/i, '') + '_h264.mp4';
    try {
      const ff = require('child_process').spawn(require('./ffmpeg'), ['-y', '-i', filePath, '-map', '0:v:0', '-map', '0:a:0?', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28', '-pix_fmt', 'yuv420p', '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', out]);
      const timer = setTimeout(() => ff.kill('SIGKILL'), 120000);
      ff.on('error', () => { clearTimeout(timer); resolve(filePath); });
      ff.on('close', (code) => {
        clearTimeout(timer);
        try { if (code === 0 && fs.statSync(out).size > 512) { fs.promises.unlink(filePath).catch(() => {}); return resolve(out); } } catch {}
        fs.promises.unlink(out).catch(() => {});
        resolve(filePath);
      });
    } catch { resolve(filePath); }
  });
}

module.exports = { fetchMediaFile, detectMediaType, remuxMp4, probeMedia, transcodeMp4 };
