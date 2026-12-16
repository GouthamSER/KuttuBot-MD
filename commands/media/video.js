/**
 * Video Downloader - Download video from YouTube
 */

const ytSearch = require('../../utils/ytSearch');
const APIs = require('../../utils/api');
const config = require('../../config');

module.exports = {
  name: 'ytvideo',
  aliases: ['ytv', 'ytmp4', 'ytvid', 'video'],
  category: 'media',
  description: 'Download video from YouTube',
  usage: '.video <video name or URL>',

  async execute(sock, msg, args) {
    try {
      const text = args.join(' ');
      const chatId = msg.key.remoteJid;

      const searchQuery = text.trim();

      if (!searchQuery) {
        return await sock.sendMessage(chatId, {
          text: 'What video do you want to download?'
        }, { quoted: msg });
      }

      // Determine if input is a YouTube link
      let videoUrl = '';
      let videoTitle = '';
      let videoThumbnail = '';

      if (searchQuery.startsWith('http://') || searchQuery.startsWith('https://')) {
        videoUrl = searchQuery;
      } else {
        // Search YouTube for the video
        let videos = [];
        try {
          ({ videos } = await ytSearch.search(searchQuery));
        } catch (searchErr) {
          console.error('[VIDEO] search failed:', searchErr.message);
        }
        if (!videos || videos.length === 0) {
          return await sock.sendMessage(chatId, {
            text: 'No videos found!'
          }, { quoted: msg });
        }
        videoUrl = videos[0].url;
        videoTitle = videos[0].title;
        videoThumbnail = videos[0].thumbnail;
      }

      // Send thumbnail immediately
      try {
        const ytId = (videoUrl.match(/(?:youtu\.be\/|v=)([a-zA-Z0-9_-]{11})/) || [])[1];
        const thumb = videoThumbnail || (ytId ? `https://i.ytimg.com/vi/${ytId}/sddefault.jpg` : undefined);
        const captionTitle = videoTitle || searchQuery;
        if (thumb) {
          await sock.sendMessage(chatId, {
            image: { url: thumb },
            caption: `*${captionTitle}*\nDownloading...`
          }, { quoted: msg });
        }
      } catch (e) {
        console.error('[VIDEO] thumb error:', e?.message || e);
      }

      // Validate YouTube URL
      let urls = videoUrl.match(/(?:https?:\/\/)?(?:youtu\.be\/|(?:www\.|m\.)?youtube\.com\/(?:watch\?v=|v\/|embed\/|shorts\/|playlist\?list=)?)([a-zA-Z0-9_-]{11})/gi);
      if (!urls) {
        return await sock.sendMessage(chatId, {
          text: 'This is not a valid YouTube link!'
        }, { quoted: msg });
      }

      // Get video: try EliteProTech first, then RuhendScraper, then Yupra, then Okatsu fallback
      let videoData;
      try {
        videoData = await APIs.btchYtVideo(videoUrl); // btch primary
      } catch (eB) {
        console.log('[VIDEO] btch failed:', eB?.message);
      }
      if (!videoData || !videoData.download) {
        try {
          videoData = await APIs.getKnightVideo(videoUrl);
        } catch (e0) {
          console.log('[VIDEO] Knight failed:', e0?.message);
        }
      }
      if (!videoData || !videoData.download) {
        try {
          videoData = await APIs.ytVideoMulti(videoUrl); // savetube / ymcdn / community APIs
        } catch (eM) {
          console.log('[VIDEO] Multi failed:', eM?.message);
        }
      }
      if (!videoData || !videoData.download) try {
        videoData = await APIs.getEliteProTechVideoByUrl(videoUrl);
      } catch (e1) {
        try {
          videoData = await APIs.getRuhendVideoByUrl(videoUrl);
        } catch (e2) {
          try {
            videoData = await APIs.getYupraVideoByUrl(videoUrl);
          } catch (e3) {
            videoData = await APIs.getOkatsuVideoByUrl(videoUrl);
          }
        }
      }

      if (!videoData || !videoData.download) {
        throw new Error('All video download servers are busy or failed. Try again in a minute.');
      }

      // Send video directly using download URL, fallback to buffer if stream fetch is blocked
      const fileName = `${(videoData.title || videoTitle || 'video').replace(/[^\w\s-]/g, '')}.mp4`;
      const caption = `*${videoData.title || videoTitle || 'Video'}*\n\n> *_Downloaded by ${config.botName}_*`;

      try {
        await sock.sendMessage(chatId, {
          video: { url: videoData.download },
          mimetype: 'video/mp4',
          fileName,
          caption
        }, { quoted: msg });
      } catch (sendErr) {
        const axios = require('axios');
        const vidRes = await axios.get(videoData.download, {
          responseType: 'arraybuffer',
          timeout: 120000,
          maxContentLength: 64 * 1024 * 1024,
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
          }
        });
        await sock.sendMessage(chatId, {
          video: vidRes.data,
          mimetype: 'video/mp4',
          fileName,
          caption
        }, { quoted: msg });
      }

    } catch (error) {
      console.error('[VIDEO] Command Error:', error?.message || error);
      await sock.sendMessage(msg.key.remoteJid, {
        text: 'Download failed: ' + (error?.message || 'Unknown error')
      }, { quoted: msg });
    }
  }
};
