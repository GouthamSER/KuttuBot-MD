/**
 * Lyrics Finder
 */

const axios = require('axios');
const config = require('../../config');

module.exports = {
  name: 'lyrics',
  aliases: ['lyric', 'lirik'],
  category: 'media',
  description: 'Get lyrics of a song',
  usage: '<song name>',
  
  async execute(sock, msg, args) {
    try {
      if (args.length === 0) {
        return await sock.sendMessage(msg.key.remoteJid, { 
          text: `❌ Please provide a song name!\n\nExample: ${config.prefix}lyrics Despacito` 
        });
      }
      
      const query = args.join(' ');
      
      let lyricsData = null;
      
      // API: LRCLIB (free, open, no API key required)
      try {
        const response = await axios.get(`https://lrclib.net/api/search?q=${encodeURIComponent(query)}`, {
          timeout: 15000,
          headers: { 'User-Agent': `${config.botName || 'KuttuBot-MD'}` }
        });
        const hits = Array.isArray(response.data) ? response.data : [];
        const match = hits.find((h) => h && (h.plainLyrics || h.syncedLyrics));
        if (match) {
          lyricsData = {
            title: match.trackName || match.name || query,
            artist: match.artistName || 'Unknown',
            lyrics: match.plainLyrics || match.syncedLyrics.replace(/\[\d{2}:\d{2}\.\d+\]\s*/g, ''),
            thumbnail: null
          };
        }
      } catch (err) {
        console.log('LRCLIB API failed:', err.message);
      }
      
      if (!lyricsData) {
        return await sock.sendMessage(msg.key.remoteJid, { 
          text: '❌ Could not find lyrics for this song!' 
        });
      }
      
      // Format lyrics (limit to prevent message too long)
      let lyrics = lyricsData.lyrics;
      if (lyrics.length > 4000) {
        lyrics = lyrics.substring(0, 4000) + '...\n\n_Lyrics too long, showing first part only_';
      }
      
      const caption = `🎵 *${lyricsData.title}*\n` +
                     `👤 *Artist:* ${lyricsData.artist}\n\n` +
                     `📝 *Lyrics:*\n${lyrics}\n\n` +
                     `_Fetched by ${config.botName}_`;
      
      if (lyricsData.thumbnail) {
        await sock.sendMessage(msg.key.remoteJid, {
          image: { url: lyricsData.thumbnail },
          caption: caption
        });
      } else {
        await sock.sendMessage(msg.key.remoteJid, { text: caption });
      }
      
    } catch (error) {
      console.error('Lyrics command error:', error);
      await sock.sendMessage(msg.key.remoteJid, { 
        text: '❌ An error occurred while fetching lyrics!' 
      });
    }
  }
};
