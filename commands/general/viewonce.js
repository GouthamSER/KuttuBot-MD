/**
 * ViewOnce Command - Reveal view-once messages
 *
 * WhatsApp strips the media url/directPath/mediaKey from the quoted copy of a
 * view-once message, so downloading from the quote fails with
 * "No valid media URL or directPath present in message".
 * Fix: use the original media node cached by index.js store (store.viewOnce)
 * or the stored full message; the quote is only a last resort.
 */

const { downloadContentFromMessage } = require('@whiskeysockets/baileys');

const MEDIA_TYPES = ['imageMessage', 'videoMessage', 'audioMessage'];

// Find view-once media node in a message (wrapped in viewOnce* or flagged)
function findViewOnceNode(message) {
  if (!message) return null;
  const wrapped = message.viewOnceMessageV2Extension?.message
    || message.viewOnceMessageV2?.message
    || message.viewOnceMessage?.message;
  const m = wrapped || message;
  for (const t of MEDIA_TYPES) {
    if (m[t] && (wrapped || m[t].viewOnce)) return { mtype: t, node: m[t] };
  }
  return null;
}

const downloadable = (node) => !!(node && node.mediaKey && (node.directPath || node.url));

module.exports = {
  name: 'viewonce',
  aliases: ['readvo', 'read', 'vv', 'readviewonce'],
  category: 'general',
  description: 'Reveal view-once messages (images/videos/audio)',
  usage: '.viewonce (reply to view-once message)',

  async execute(sock, msg, args) {
    const chatId = msg.key.remoteJid;
    const reply = (text) => sock.sendMessage(chatId, { text }, { quoted: msg });

    try {
      const m = msg.message || {};
      const ctx = m.extendedTextMessage?.contextInfo
        || m.imageMessage?.contextInfo
        || m.videoMessage?.contextInfo
        || m.buttonsResponseMessage?.contextInfo
        || m.listResponseMessage?.contextInfo;

      if (!ctx?.quotedMessage || !ctx?.stanzaId) {
        return await reply('🗑️ Reply to a *view-once* message to reveal it.');
      }

      const quotedMsg = ctx.quotedMessage;
      const quotedId = ctx.stanzaId;

      // 1) Cached original (has url + mediaKey)
      let found = null;
      let store = null;
      try { ({ store } = require('../../index')); } catch {}

      if (store?.viewOnce?.has(quotedId)) {
        found = store.viewOnce.get(quotedId);
      }

      // 2) Full stored message
      if (!found && store?.loadMessage) {
        const orig = await store.loadMessage(chatId, quotedId);
        found = findViewOnceNode(orig?.message);
      }

      // 3) The quote itself (works only if WA kept the media fields)
      if (!found) {
        found = findViewOnceNode(quotedMsg);
      }

      if (!found) {
        return await reply('❌ This is not a view-once message!');
      }

      // Quote copy lost its media fields and no cached original
      if (!downloadable(found.node)) {
        return await reply(
          '❌ Cannot reveal: media data not available.\n' +
          'Bot only saves view-once messages it received *while online* (and not restarted since). ' +
          'Send a new view-once now, then reply with .vv'
        );
      }

      const { mtype, node } = found;
      const downloadType = mtype === 'imageMessage' ? 'image'
        : mtype === 'videoMessage' ? 'video' : 'audio';

      const stream = await downloadContentFromMessage(node, downloadType);
      const chunks = [];
      for await (const chunk of stream) chunks.push(chunk);
      const buffer = Buffer.concat(chunks);

      if (!buffer.length) {
        return await reply('❌ Media expired on WhatsApp servers.');
      }

      const caption = node.caption || '';

      if (mtype === 'videoMessage') {
        await sock.sendMessage(chatId, { video: buffer, caption, mimetype: node.mimetype || 'video/mp4' }, { quoted: msg });
      } else if (mtype === 'imageMessage') {
        await sock.sendMessage(chatId, { image: buffer, caption, mimetype: node.mimetype || 'image/jpeg' }, { quoted: msg });
      } else {
        await sock.sendMessage(chatId, { audio: buffer, ptt: true, mimetype: node.mimetype || 'audio/ogg; codecs=opus' }, { quoted: msg });
      }
    } catch (error) {
      console.error('Error in viewonce command:', error);
      await reply('❌ Error processing view-once message: ' + (error.message || 'Unknown error'));
    }
  }
};
