<div align="center">

<img src="https://capsule-render.vercel.app/api?type=waving&color=0:00c6ff,100:0072ff&height=200&section=header&text=KuttuBot%20MD&fontSize=48&fontColor=ffffff&fontAlignY=38&desc=WhatsApp%20Multi-Device%20Bot%20powered%20by%20Baileys&descAlignY=58" alt="KuttuBot MD" />

<img src="utils/bot_image.jpg" alt="KuttuBot MD logo" width="180" />

[![Version](https://img.shields.io/badge/Version-2.0.0-ff4081?style=for-the-badge)](#)
[![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933?style=for-the-badge&logo=node.js&logoColor=white)](https://nodejs.org/)
[![Baileys](https://img.shields.io/badge/Baileys-v7-00bcd4?style=for-the-badge)](https://github.com/WhiskeySockets/Baileys)
[![License](https://img.shields.io/badge/License-MIT-yellow?style=for-the-badge)](#-license)

**Fast · Lightweight · Modular**

[Features](#-features) • [Quick Start](#-quick-start) • [Deploy](#-deploy) • [Config](#%EF%B8%8F-configuration) • [Commands](#-commands) • [Support](#-support)

</div>

---

## ✨ Features

| | |
|---|---|
| 📥 **Downloaders** | YouTube, Instagram, TikTok, Facebook, Spotify and more, with automatic failover |
| 🛡️ **Group tools** | Anti-link, anti-tag, warnings, mute, welcome and goodbye |
| 🎨 **Creative** | Stickers, 18 text effects, video to MP3 |
| 🗄️ **MongoDB sync** | Optional: keeps settings, mods, warnings and users across hosts |
| ⚡ **Low RAM** | Media streamed to temp files, automatic cleanup and memory guard |
| 🧩 **Modular** | One file per command under `commands/` |

---

## 🚀 Quick Start

### 1. Fork

[![Fork](https://img.shields.io/badge/Fork%20on%20GitHub-181717?style=for-the-badge&logo=github)](https://github.com/GouthamSER/KuttuBot-MD/fork)

### 2. Get your session ID

[![Pair Code](https://img.shields.io/badge/Generate%20Pair%20Code-blueviolet?style=for-the-badge)](https://qrkuttubotmd.vercel.app/)

The string starts with `KuttuBotMD!`. Set it as the `SESSION_ID` environment variable.

> [!WARNING]
> Your session ID gives full access to your WhatsApp account. Never commit it to a public repo or share it.

### 3. Run

```bash
git clone https://github.com/GouthamSER/KuttuBot-MD.git
cd KuttuBot-MD
npm install
SESSION_ID='KuttuBotMD!xxxx' node index.js
```

Requires Node.js 20+ and `ffmpeg`. To log in by QR instead, leave `SESSION_ID` empty and scan from **WhatsApp → Linked Devices**.

---

## ☁️ Deploy

[![Heroku](https://img.shields.io/badge/Deploy%20on%20Heroku-430098?style=for-the-badge&logo=heroku)](https://heroku.com/deploy?template=https://github.com/GouthamSER/KuttuBot-MD)
[![Koyeb](https://img.shields.io/badge/Koyeb-1DC0A0?style=for-the-badge)](https://koyeb.com)
[![Katabump](https://img.shields.io/badge/Katabump-orange?style=for-the-badge)](https://dashboard.katabump.com/auth/login#d6b7d6)

<details>
<summary><b>Game / bot panels (Pterodactyl)</b></summary>

1. Upload the repo or clone it from the panel.
2. Set the main file to `index.js`.
3. Set `SESSION_ID`.
4. Start the server.

</details>

<details>
<summary><b>Docker (VPS)</b></summary>

```bash
docker build -t kuttubot .
docker run -d --name kuttubot --restart unless-stopped \
  -e SESSION_ID='KuttuBotMD!xxxx' \
  -v "$PWD/session:/app/session" \
  kuttubot
```

</details>

📺 [Video tutorial](https://youtu.be/4PQcn-qqrcE)

> To switch to a new `SESSION_ID`, delete the `session/` folder first.

---

## ⚙️ Configuration

### `config.js`

| Key | Description | Default |
|---|---|---|
| `ownerNumber` | Owner numbers, without `+` | change this |
| `botName` | Display name | `Kuttu Bot MD` |
| `prefix` | Command prefix | `.` |
| `selfMode` | Owner-only mode | `false` |
| `autoTyping` | Show typing indicator | `false` |
| `autoReact` | React to messages | `false` |
| `blockedGroups` | Group JIDs to ignore | `[]` |

### Environment variables

| Variable | Purpose |
|---|---|
| `SESSION_ID` | Login session |
| `MONGODB_URI` | Shared database (optional) |
| `KNIGHT_API_KEY` / `KNIGHT_API_BASE` | Primary downloader API |
| `REMOVEBG_API_KEY` | Needed for `.removebg` |
| `OCRSPACE_API_KEY` | For `.ocr` |
| `YT_VIDEO_QUALITY` | Default `360` |
| `MEM_SOFT_MB` | Memory warning limit, default `280` |

---

## 📜 Commands

Type `.menu` in chat for the list.

<details>
<summary><b>🛡️ Admin (21)</b></summary>

`antigroupmention` `antilink` `antitag` `autosticker` `clean` `delete` `demote` `goodbye` `grouplink` `groupstatus` `hidetag` `kick` `mute` `promote` `resetwarn` `setgoodbye` `setwelcome` `tagall` `unmute` `warn` `welcome`

</details>

<details>
<summary><b>🎬 Media (26)</b></summary>

`song` `video` `yts` `instagram` `story` `igs` `igsc` `igmp3` `tiktok` `facebook` `twitter` `threads` `pinterest` `spotify` `soundcloud` `mediafire` `gdrive` `capcut` `douyin` `snackvideo` `cocofun` `kuaishou` `rednote` `aio` `mp3` `lyrics`

</details>

<details>
<summary><b>⚙️ General (20)</b></summary>

`menu` `list` `ping` `uptime` `owner` `github` `jid` `groupinfo` `groupstats` `myactivity` `getpp` `viewonce` `sticker` `take` `crop` `simage` `attp` `tts` `qr` `ssweb`

</details>

<details>
<summary><b>👑 Owner (20)</b></summary>

`mode` `restart` `update` `broadcast` `setprefix` `setbotname` `setbotpp` `setmenuimage` `setnewsletter` `newsletter` `block` `unblock` `blockgroup` `unblockgroup` `listblockedgroups` `leave` `anticall` `autoreact` `apitest` `botstats`

</details>

<details>
<summary><b>✍️ Text Maker (18)</b></summary>

`1917` `arena` `blackpink` `devil` `fire` `glitch` `hacker` `ice` `impressive` `leaves` `light` `matrix` `metallic` `neon` `purple` `sand` `snow` `thunder`

</details>

<details>
<summary><b>🎉 Fun (13)</b></summary>

`truth` `dare` `tictactoe` `bomb` `ship` `joke` `meme` `quote` `fact` `wyr` `compliment` `insult` `gayrate`

</details>

<details>
<summary><b>🔧 Utility (7)</b></summary>

`calc` `weather` `translate` `reminder` `upscale` `removebg` `ocr`

</details>

---

## 🌐 Support

[![Telegram](https://img.shields.io/badge/Telegram-DM%20Me-0088cc?style=for-the-badge&logo=telegram&logoColor=white)](https://t.me/im_goutham_josh)
[![GPay](https://img.shields.io/badge/GPay-Support%20Dev-FF813F?style=for-the-badge&logo=googlepay&logoColor=white)](upi://pay?pa=gouthamjosh@sbi&pn=Goutham%20Josh&cu=INR)

<img src="https://i.ibb.co/xtsZZCMg/download.png" alt="Support QR" width="160" />

## 🙏 Credits

- **Goutham Josh** (GouthamSER): maintainer
- **Mr Unique Hacker**: original developer
- [WhiskeySockets/Baileys](https://github.com/WhiskeySockets/Baileys): WhatsApp Web API

## ⚠️ Disclaimer

Not an official WhatsApp product. Third-party bots may break WhatsApp's Terms of Service and get accounts banned. Use at your own risk. No spam, harassment or illegal use.

## 📄 License

MIT © 2026 Goutham Josh. Keep the license notice and credit the original authors.

<img src="https://capsule-render.vercel.app/api?type=waving&color=0:0072ff,100:00c6ff&height=100&section=footer" alt="" />
