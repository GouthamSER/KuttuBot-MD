/**
 * Translate Command - Translate text to different languages
 */

const fetch = require('node-fetch');

module.exports = {
  name: 'translate',
  aliases: ['trt', 'tr'],
  category: 'utility',
  description: 'Translate text to different languages',
  usage: '.translate <text> <lang> or .translate <lang> (reply to message)',
  
  async execute(sock, msg, args) {
    try {
      const chatId = msg.key.remoteJid;
      
      // Show typing indicator
      await sock.sendPresenceUpdate('composing', chatId);
      
      let textToTranslate = '';
      let lang = '';
      
      // Check if it's a reply
      const quotedMessage = msg.message?.extendedTextMessage?.contextInfo?.quotedMessage;
      
      if (quotedMessage) {
        // Get text from quoted message
        textToTranslate = quotedMessage.conversation || 
                         quotedMessage.extendedTextMessage?.text || 
                         quotedMessage.imageMessage?.caption || 
                         quotedMessage.videoMessage?.caption || 
                         '';
        
        // Get language from command
        lang = args.join(' ').trim();
      } else {
        // Parse command arguments for direct message
        if (args.length < 2) {
          return await sock.sendMessage(chatId, {
            text: `*TRANSLATOR*\n\n` +
            `Usage:\n` +
            `1. Reply to a message with: .translate <lang> or .trt <lang>\n` +
            `2. Or type: .translate <text> <lang> or .trt <text> <lang>\n\n` +
            `Example:\n` +
            `.translate hello fr\n` +
            `.trt hello fr\n\n` +
            `Language codes:\n` +
            `fr - French, es - Spanish, de - German, it - Italian\n` +
            `pt - Portuguese, ru - Russian, ja - Japanese, ko - Korean\n` +
            `zh - Chinese, ar - Arabic, hi - Hindi`
          }, { quoted: msg });
        }
        
        lang = args.pop(); // Get language code
        textToTranslate = args.join(' '); // Get text to translate
      }
      
      if (!textToTranslate) {
        return await sock.sendMessage(chatId, { 
          text: '❌ No text found to translate. Please provide text or reply to a message.' 
        }, { quoted: msg });
      }
      
      if (!lang) {
        return await sock.sendMessage(chatId, { 
          text: '❌ Please specify a language code.\n\nExample: .translate hello fr' 
        }, { quoted: msg });
      }
      
      // Try multiple translation APIs in sequence
      let translatedText = null;
      
      // Try API 1 (Google Translate API)
      try {
        const response = await fetch(`https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(lang)}&dt=t&q=${encodeURIComponent(textToTranslate)}`);
        if (response.ok) {
          const data = await response.json();
          if (Array.isArray(data?.[0])) {
            translatedText = data[0].map((part) => part?.[0] || '').join('').trim();
          }
        }
      } catch (e) {
        // Continue to next API
      }
      
      // If API 1 fails, try API 2 (Siputzx Translate - supports auto source language)
      if (!translatedText) {
        try {
          const response = await fetch(`https://api.siputzx.my.id/api/tools/translate?text=${encodeURIComponent(textToTranslate)}&to=${encodeURIComponent(lang)}`);
          if (response.ok) {
            const data = await response.json();
            if (data && data.status && data.data && data.data.translatedText) {
              translatedText = data.data.translatedText;
            }
          }
        } catch (e) {
          // Continue to next API
        }
      }
      
      // If API 2 fails, try API 3 (MyMemory - requires explicit source lang, default en)
      if (!translatedText) {
        try {
          const response = await fetch(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(textToTranslate)}&langpair=en|${encodeURIComponent(lang)}`);
          if (response.ok) {
            const data = await response.json();
            if (data && data.responseStatus === 200 && data.responseData && data.responseData.translatedText) {
              translatedText = data.responseData.translatedText;
            }
          }
        } catch (e) {
          // All APIs failed
        }
      }
      
      if (!translatedText) {
        return await sock.sendMessage(chatId, { 
          text: '❌ Failed to translate text. Please try again later.' 
        }, { quoted: msg });
      }
      
      // Send translation
      await sock.sendMessage(chatId, {
        text: `${translatedText}`
      }, { quoted: msg });
      
    } catch (error) {
      console.error('❌ Error in translate command:', error);
      await sock.sendMessage(msg.key.remoteJid, { 
        text: '❌ Failed to translate text. Please try again later.' 
      }, { quoted: msg });
    }
  }
};
