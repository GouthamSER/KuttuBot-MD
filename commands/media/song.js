/**
 * Song Downloader - Download audio from YouTube
 */

const ytSearch = require('../../utils/ytSearch');
const fs = require('fs');
const path = require('path');
const axios = require('axios');
const APIs = require('../../utils/api');

const AXIOS_DEFAULTS = {
  timeout: 60000,
  headers: {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Accept': 'application/json, text/plain, */*'
  }
};

module.exports = {
  name: 'song',
  aliases: ['play', 'music', 'yta'],
  category: 'media',
  description: 'Download audio from YouTube',
  usage: '.song <song name or YouTube link>',
  
  async execute(sock, msg, args) {
    try {
      const text = args.join(' ');
      const chatId = msg.key.remoteJid;
      
      if (!text) {
        return await sock.sendMessage(chatId, { 
          text: 'Usage: .song <song name or YouTube link>' 
        }, { quoted: msg });
      }
      
      let video;
      
      if (text.includes('youtube.com') || text.includes('youtu.be')) {
        video = { url: text.trim() };
        // Fill title/thumbnail so the preview message never gets undefined fields
        try {
          const idMatch = video.url.match(/(?:youtu\.be\/|v=|shorts\/|embed\/)([a-zA-Z0-9_-]{11})/);
          if (idMatch) {
            video.thumbnail = `https://i.ytimg.com/vi/${idMatch[1]}/hqdefault.jpg`;
            const info = await ytSearch.info(idMatch[1]);
            if (info) {
              video.title = info.title;
              video.timestamp = info.timestamp;
              video.thumbnail = info.thumbnail || video.thumbnail;
            }
          }
        } catch (e) {}
      } else {
        let search;
        try {
          search = await ytSearch.search(text);
        } catch (searchErr) {
          console.error('Song search failed:', searchErr.message);
        }
        if (!search || !search.videos.length) {
          return await sock.sendMessage(chatId, { 
            text: 'No results found.' 
          }, { quoted: msg });
        }
        video = search.videos[0];
      }
      
      // Inform user
      const previewCaption = `🎵 Downloading: *${video.title || 'audio'}*${video.timestamp ? `\n⏱ Duration: ${video.timestamp}` : ''}`;
      try {
        if (video.thumbnail) {
          await sock.sendMessage(chatId, { image: { url: video.thumbnail }, caption: previewCaption }, { quoted: msg });
        } else {
          await sock.sendMessage(chatId, { text: previewCaption }, { quoted: msg });
        }
      } catch (previewErr) {
        console.log('Song preview failed:', previewErr.message);
      }
      
      // Try multiple APIs with fallback chain. Audio is STREAMED to a temp file (hard size cap),
      // never held as a Buffer: whole-file buffers + ffmpeg + Baileys copies caused OOM kills (exit 137).
      const MAX_AUDIO_BYTES = parseInt(process.env.SONG_MAX_MB || '40', 10) * 1024 * 1024;
      const { pipeline } = require('stream/promises');
      const { spawn } = require('child_process');
      const tempDir = path.join(process.cwd(), 'temp');
      fs.mkdirSync(tempDir, { recursive: true });
      const base = path.join(tempDir, `song_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
      const rawFile = `${base}.raw`;
      const outFile = `${base}.mp3`;
      const cleanupFiles = () => { for (const f of [rawFile, outFile]) fs.promises.unlink(f).catch(() => {}); };

      const downloadToFile = async (audioUrl) => {
        const res = await axios.get(audioUrl, {
          responseType: 'stream',
          timeout: 90000,
          maxRedirects: 5,
          validateStatus: s => s >= 200 && s < 400,
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            'Accept': '*/*',
            'Accept-Encoding': 'identity',
            'Referer': 'https://savetube.me/'
          }
        });
        const declared = parseInt(res.headers['content-length'] || '0', 10);
        if (declared > MAX_AUDIO_BYTES) { res.data.destroy(); throw new Error(`file too large: ${(declared / 1048576).toFixed(1)}MB`); }
        let received = 0;
        res.data.on('data', (c) => {
          received += c.length;
          if (received > MAX_AUDIO_BYTES) res.data.destroy(new Error('file too large'));
        });
        await pipeline(res.data, fs.createWriteStream(rawFile));
        if (fs.statSync(rawFile).size < 1024) throw new Error('empty download');
      };

      let audioData;
      let downloadSuccess = false;
      const apiMethods = [
        { name: 'Btch', method: () => APIs.btchYtAudio(video.url) },
        { name: 'Knight', method: () => APIs.getKnightAudio(video.url) },
        { name: 'Multi', method: () => APIs.ytAudioMulti(video.url) },
        { name: 'EliteProTech', method: () => APIs.getEliteProTechDownloadByUrl(video.url) },
        { name: 'RuhendScraper', method: () => APIs.getRuhendDownloadByUrl(video.url) },
        { name: 'Yupra', method: () => APIs.getYupraDownloadByUrl(video.url) },
        { name: 'Okatsu', method: () => APIs.getOkatsuDownloadByUrl(video.url) },
        { name: 'Izumi', method: () => APIs.getIzumiDownloadByUrl(video.url) }
      ];
      for (const apiMethod of apiMethods) {
        try {
          audioData = await apiMethod.method();
          const audioUrl = audioData && (audioData.download || audioData.dl || audioData.url);
          if (!audioUrl) { console.log(`${apiMethod.name} returned no download URL, trying next API...`); continue; }
          await downloadToFile(audioUrl);
          downloadSuccess = true;
          break;
        } catch (apiErr) {
          const code = apiErr.response?.status || apiErr.status;
          console.log(`${apiMethod.name} failed${code ? ` (${code})` : ''}: ${apiErr.message}`);
          fs.promises.unlink(rawFile).catch(() => {});
        }
      }
      if (!downloadSuccess) throw new Error('All download sources failed. Download servers are busy or the video is unavailable.');

      // Detect container from first bytes (read 12 bytes only)
      const fd = fs.openSync(rawFile, 'r');
      const head = Buffer.alloc(12);
      fs.readSync(fd, head, 0, 12, 0);
      fs.closeSync(fd);
      const isMp3 = head.toString('ascii', 0, 3) === 'ID3' || (head[0] === 0xFF && (head[1] & 0xE0) === 0xE0);

      let sendFile = rawFile;
      let finalMimetype = 'audio/mpeg';
      let finalExtension = 'mp3';
      if (!isMp3) {
        // file -> file with ffmpeg: no audio data enters the Node heap
        try {
          await new Promise((resolve, reject) => {
            const ff = spawn(require('../../utils/ffmpeg'), ['-y', '-i', rawFile, '-vn', '-ac', '2', '-b:a', '128k', '-ar', '44100', '-f', 'mp3', outFile]);
            ff.on('error', reject);
            ff.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited with code ${code}`))));
          });
          fs.promises.unlink(rawFile).catch(() => {});
          sendFile = outFile;
        } catch (convErr) {
          console.warn(`Failed to convert to MP3: ${convErr.message}. Sending original audio.`);
          finalMimetype = 'audio/mp4';
          finalExtension = 'm4a';
        }
      }

      try {
        await sock.sendMessage(chatId, {
          audio: { url: sendFile },
          mimetype: finalMimetype,
          fileName: `${(audioData.title || video.title || 'song').replace(/[^\w\s-]/g, '')}.${finalExtension}`,
          ptt: false
        }, { quoted: msg });
      } finally {
        cleanupFiles();
      }

      // Cleanup: Delete temp files created during conversion
      try {
        const tempDir = path.join(__dirname, '../../temp');
        if (fs.existsSync(tempDir)) {
          const files = fs.readdirSync(tempDir);
          const now = Date.now();
          files.forEach(file => {
            const filePath = path.join(tempDir, file);
            try {
              const stats = fs.statSync(filePath);
              // Delete temp files older than 10 seconds (conversion temp files)
              if (now - stats.mtimeMs > 10000) {
                // Check if it's a temp audio file (mp3, m4a, or numeric timestamp files from converter)
                if (file.endsWith('.mp3') || file.endsWith('.m4a') || /^\d+\.(mp3|m4a)$/.test(file)) {
                  fs.unlinkSync(filePath);
                }
              }
            } catch (e) {
              // Ignore individual file errors
            }
          });
        }
      } catch (cleanupErr) {
        // Ignore cleanup errors
      }
      
    } catch (err) {
      console.error('Song command error:', err);
      
      // Provide more specific error messages
      let errorMessage = '❌ Failed to download song.';
      if (err.message && err.message.includes('All download sources failed')) {
        errorMessage = '❌ All download servers are busy or failed right now. Try again in a minute, or try a different song.';
      } else if (err.response?.status === 451 || err.status === 451 || (err.message && /451|legal/i.test(err.message))) {
        errorMessage = '❌ Content unavailable (451). This may be due to legal restrictions or regional blocking.';
      } else if (err.response?.status === 402 || err.response?.status === 429) {
        errorMessage = '❌ Download server is over its limit. Try again in a few minutes.';
      }

      await sock.sendMessage(msg.key.remoteJid, { 
        text: errorMessage 
      }, { quoted: msg });
    }
  }
};
