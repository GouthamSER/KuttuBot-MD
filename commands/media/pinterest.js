/**
 * Pinterest Downloader - Download images/videos from Pinterest
 */

const axios = require('axios');
const config = require('../../config');
const APIs = require('../../utils/api');

// Store processed message IDs to prevent duplicates
const processedMessages = new Set();

module.exports = {
  name: 'pinterest',
  aliases: ['pin', 'pindl', 'pinterestdl'],
  category: 'media',
  description: 'Download images/videos from Pinterest',
  usage: '.pinterest <Pinterest URL>',
  
  async execute(sock, msg, args, extra) {
    try {
      // Check if message has already been processed
      if (processedMessages.has(msg.key.id)) {
        return;
      }
      
      // Add message ID to processed set
      processedMessages.add(msg.key.id);
      
      // Clean up old message IDs after 5 minutes
      setTimeout(() => {
        processedMessages.delete(msg.key.id);
      }, 5 * 60 * 1000);
      
      const text = msg.message?.conversation || 
                   msg.message?.extendedTextMessage?.text ||
                   args.join(' ');
      
      if (!text) {
        return await extra.reply(
          '📌 *Pinterest Downloader*\n\n' +
          'Download images or videos from Pinterest.\n\n' +
          `Usage: ${config.prefix}pinterest <Pinterest URL>\n\n` +
          'Example:\n' +
          `${config.prefix}pinterest https://in.pinterest.com/pin/1109363320773690068/`
        );
      }
      
      // Extract URL from text - match Pinterest pin URLs (including pin.it shortened URLs)
      let urlMatch = text.match(/https?:\/\/[^\s]*pinterest[^\s]*\/pin\/[^\s]+/i);
      
      // Also match pin.it shortened URLs
      if (!urlMatch) {
        urlMatch = text.match(/https?:\/\/pin\.it\/[^\s]+/i);
      }
      
      // Match pin.it without https
      if (!urlMatch) {
        urlMatch = text.match(/pin\.it\/[^\s]+/i);
      }
      
      if (!urlMatch) {
        return await extra.reply('❌ Please provide a valid Pinterest pin URL!\n\nExamples:\n• https://in.pinterest.com/pin/1109363320773690068/\n• https://pin.it/dddddd\n• pin.it/dddddd');
      }
      
      const pinterestUrl = urlMatch[0];
      
      await sock.sendMessage(extra.from, {
        react: { text: '📥', key: msg.key }
      });
      
      // Primary: btch backend
      try {
        const { collectUrls } = require('../../utils/providers');
        const b = await APIs.btch.pinterest(pinterestUrl);
        if (b.status) {
          const urls = [...new Set(collectUrls(b))].filter((u) => u !== pinterestUrl);
          const vid = urls.find((u) => /\.(mp4|mov|webm|m3u8)(\?|$)/i.test(u));
          const img = urls.find((u) => /\.(jpe?g|png|webp|gif)(\?|$)/i.test(u)) || urls[0];
          const bcap = `📌 *${b.result?.title || 'Pinterest Pin'}*\n\n*DOWNLOADED BY ${config.botName.toUpperCase()}*`;
          if (vid) {
            const vr = await axios.get(vid, { responseType: 'arraybuffer', timeout: 120000, maxContentLength: 100 * 1024 * 1024, headers: { 'Referer': 'https://www.pinterest.com/' } });
            await sock.sendMessage(extra.from, { video: Buffer.from(vr.data), caption: bcap }, { quoted: msg });
            return;
          }
          if (img) {
            await sock.sendMessage(extra.from, { image: { url: img }, caption: bcap }, { quoted: msg });
            return;
          }
        }
      } catch (btchErr) {
        console.log('btch pinterest failed, falling back to Knight:', btchErr.message);
      }

      // Fallback: Knight API
      try {
        const k = await APIs.getKnightMedia('pinterest', pinterestUrl);
        const kvid = k.media.find(m => m.type === 'video');
        const kcap = `📌 *${k.title || 'Pinterest Pin'}*\n\n*Downloaded by ${config.botName}*`;
        if (kvid) {
          const vr = await axios.get(kvid.url, { responseType: 'arraybuffer', timeout: 120000, maxContentLength: 100 * 1024 * 1024, headers: { 'Referer': 'https://www.pinterest.com/' } });
          await sock.sendMessage(extra.from, { video: Buffer.from(vr.data), caption: kcap }, { quoted: msg });
        } else {
          await sock.sendMessage(extra.from, { image: { url: k.media[0].url }, caption: kcap }, { quoted: msg });
        }
        return;
      } catch (knightErr) {
        console.log('Knight pinterest failed:', knightErr.message);
      }

      return await extra.reply('❌ Failed to fetch Pinterest content. Please try again later.');
      
    } catch (error) {
      console.error('Error in pinterest command:', error);
      return await extra.reply(`❌ Error: ${error.message || 'Unknown error occurred'}`);
    }
  },
};

