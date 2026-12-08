/**
 * Song Downloader - Download audio from YouTube
 */

const ytSearch = require('../../utils/ytSearch');
const fs = require('fs');
const path = require('path');
const axios = require('axios');
const APIs = require('../../utils/api');
const { toAudio } = require('../../utils/converter');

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
      
      // Try multiple APIs with fallback chain
      let audioData;
      let audioBuffer;
      let downloadSuccess = false;
      
      // List of API methods to try
      const apiMethods = [
        { name: 'Btch', method: () => APIs.btchYtAudio(video.url) }, // primary
        { name: 'Knight', method: () => APIs.getKnightAudio(video.url) },
        { name: 'Multi', method: () => APIs.ytAudioMulti(video.url) }, // savetube / ymcdn / community APIs (breaker + hedged)
        { name: 'EliteProTech', method: () => APIs.getEliteProTechDownloadByUrl(video.url) },
        { name: 'RuhendScraper', method: () => APIs.getRuhendDownloadByUrl(video.url) },
        { name: 'Yupra', method: () => APIs.getYupraDownloadByUrl(video.url) },
        { name: 'Okatsu', method: () => APIs.getOkatsuDownloadByUrl(video.url) },
        { name: 'Izumi', method: () => APIs.getIzumiDownloadByUrl(video.url) }
      ];
      
      // Try each API until we successfully download audio
      for (const apiMethod of apiMethods) {
        try {
          audioData = await apiMethod.method();
          const audioUrl = audioData.download || audioData.dl || audioData.url;
          
          if (!audioUrl) {
            console.log(`${apiMethod.name} returned no download URL, trying next API...`);
            continue; // Try next API
          }
          
          // Try to download the audio file - arraybuffer first
          try {
            const audioResponse = await axios.get(audioUrl, {
              responseType: 'arraybuffer',
              timeout: 90000,
              maxContentLength: Infinity,
              maxBodyLength: Infinity,
              decompress: true,
              validateStatus: s => s >= 200 && s < 400,
              headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                'Accept': '*/*',
                'Accept-Encoding': 'identity',
                'Referer': 'https://savetube.me/'
              }
            });
            audioBuffer = Buffer.from(audioResponse.data);
            
            // Validate buffer
            if (audioBuffer && audioBuffer.length > 0) {
              downloadSuccess = true;
              break; // Success! Exit the loop
            }
          } catch (downloadErr) {
            // Check if it's a 451 error or other client/server error
            const statusCode = downloadErr.response?.status || downloadErr.status;
            if (statusCode === 451) {
              console.log(`Download blocked (451) from ${apiMethod.name}, trying next API...`);
              continue; // Try next API
            }
            
            // Try stream mode as fallback for this URL
            try {
              const audioResponse = await axios.get(audioUrl, {
                responseType: 'stream',
                timeout: 90000,
                maxContentLength: Infinity,
                maxBodyLength: Infinity,
                validateStatus: s => s >= 200 && s < 400,
                headers: {
                  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                  'Accept': '*/*',
                  'Accept-Encoding': 'identity',
                  'Referer': 'https://savetube.me/'
                }
              });
              const chunks = [];
              await new Promise((resolve, reject) => {
                audioResponse.data.on('data', c => chunks.push(c));
                audioResponse.data.on('end', resolve);
                audioResponse.data.on('error', reject);
              });
              audioBuffer = Buffer.concat(chunks);
              
              if (audioBuffer && audioBuffer.length > 0) {
                downloadSuccess = true;
                break; // Success! Exit the loop
              }
            } catch (streamErr) {
              // Stream mode also failed, try next API
              const streamStatusCode = streamErr.response?.status || streamErr.status;
              if (streamStatusCode === 451) {
                console.log(`Stream download blocked (451) from ${apiMethod.name}, trying next API...`);
              } else {
                console.log(`Stream download failed from ${apiMethod.name}:`, streamErr.message);
              }
              continue; // Try next API
            }
          }
        } catch (apiErr) {
          // API call failed, try next API
          console.log(`${apiMethod.name} API failed:`, apiErr.message);
          continue;
        }
      }
      
      // If all APIs failed, throw error
      if (!downloadSuccess || !audioBuffer) {
        throw new Error('All download sources failed. Download servers are busy or the video is unavailable.');
      }

      // Validate buffer
      if (!audioBuffer || audioBuffer.length === 0) {
        throw new Error('Downloaded audio buffer is empty');
      }

      // Detect actual file format from signature
      const firstBytes = audioBuffer.slice(0, 12);
      const hexSignature = firstBytes.toString('hex');
      const asciiSignature = firstBytes.toString('ascii', 4, 8);

      let actualMimetype = 'audio/mpeg';
      let fileExtension = 'mp3';
      let detectedFormat = 'unknown';

      // Check for MP4/M4A (ftyp box)
      if (asciiSignature === 'ftyp' || hexSignature.startsWith('000000')) {
        // Check if it's M4A (audio/mp4)
        const ftypBox = audioBuffer.slice(4, 8).toString('ascii');
        if (ftypBox === 'ftyp') {
          detectedFormat = 'M4A/MP4';
          actualMimetype = 'audio/mp4';
          fileExtension = 'm4a';
        }
      }
      // Check for MP3 (ID3 tag or MPEG frame sync)
      else if (audioBuffer.toString('ascii', 0, 3) === 'ID3' || 
               (audioBuffer[0] === 0xFF && (audioBuffer[1] & 0xE0) === 0xE0)) {
        detectedFormat = 'MP3';
        actualMimetype = 'audio/mpeg';
        fileExtension = 'mp3';
      }
      // Check for OGG/Opus
      else if (audioBuffer.toString('ascii', 0, 4) === 'OggS') {
        detectedFormat = 'OGG/Opus';
        actualMimetype = 'audio/ogg; codecs=opus';
        fileExtension = 'ogg';
      }
      // Check for WAV
      else if (audioBuffer.toString('ascii', 0, 4) === 'RIFF') {
        detectedFormat = 'WAV';
        actualMimetype = 'audio/wav';
        fileExtension = 'wav';
      }
      else {
        // Default to M4A since that's what the signature often suggests
        actualMimetype = 'audio/mp4';
        fileExtension = 'm4a';
        detectedFormat = 'Unknown (defaulting to M4A)';
      }

      // Convert to MP3 if not already MP3
      let finalBuffer = audioBuffer;
      let finalMimetype = 'audio/mpeg';
      let finalExtension = 'mp3';

      if (fileExtension !== 'mp3') {
        try {
          finalBuffer = await toAudio(audioBuffer, fileExtension);
          if (!finalBuffer || finalBuffer.length === 0) {
            throw new Error('Conversion returned empty buffer');
          }
          finalMimetype = 'audio/mpeg';
          finalExtension = 'mp3';
        } catch (convErr) {
          console.warn(`Failed to convert ${detectedFormat} to MP3: ${convErr.message}. Sending original audio format.`);
          finalBuffer = audioBuffer;
          finalMimetype = actualMimetype;
          finalExtension = fileExtension;
        }
      }

      // Send buffer as MP3
      await sock.sendMessage(chatId, {
        audio: finalBuffer,
        mimetype: finalMimetype,
        fileName: `${(audioData.title || video.title || 'song').replace(/[^\w\s-]/g, '')}.${finalExtension}`,
        ptt: false
      }, { quoted: msg });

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
