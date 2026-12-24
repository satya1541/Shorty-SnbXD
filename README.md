<div align="center">

<img src="assets/readme/icon.png" width="180" height="180" alt="Shorty Icon" style="border-radius: 32px; box-shadow: 0 12px 32px rgba(135,28,251,0.4);" />

  <h1>Shorty</h1>

  <p>
    <strong>An ad-free hybrid music player for Android built with Expo SDK 58 &amp; React Native.</strong><br>
    <em>YouTube Music + JioSaavn 320 kbps AAC + Monochrome Lossless FLAC + Local Audio + Word-by-Word Synced Lyrics.</em>
  </p>

  <p>
    <a href="#-showcase">Showcase</a> •
    <a href="#-key-features">Features</a> •
    <a href="#-architecture--tech-stack">Architecture</a> •
    <a href="#-download--installation">Download</a> •
    <a href="#-credits">Credits</a> •
    <a href="#-diagnostics--ota-updates">Updates &amp; Debug</a>
  </p>

  <div>
    <img src="https://img.shields.io/badge/Version-v0.1.5_(Build_6)-871cfb?style=for-the-badge&labelColor=111114" alt="Version v0.1.5" />
    <img src="https://img.shields.io/badge/Expo-SDK_58-491dfa?style=for-the-badge&logo=expo&logoColor=white&labelColor=111114" alt="Expo SDK 58" />
    <img src="https://img.shields.io/badge/Platform-Android_12%2B_(arm64--v8a)-3DDC84?style=for-the-badge&logo=android&logoColor=white&labelColor=111114" alt="Android 12+" />
    <img src="https://img.shields.io/badge/Audio-FLAC_%7C_AAC_320k_%7C_Opus-c614fa?style=for-the-badge&labelColor=111114" alt="Audio Quality" />
    <a href="https://snbxr1.github.io/Shorty/"><img src="https://img.shields.io/badge/Website-Live_Showcase-871cfb?style=for-the-badge&logo=googlechrome&logoColor=white&labelColor=111114" alt="Live Showcase" /></a>
    <img src="https://img.shields.io/badge/Ads-None-22c55e?style=for-the-badge&labelColor=111114" alt="No Ads" />
  </div>

</div>

---

## 🌟 About the Project

**Shorty** (`com.shorty.player`) is a fast, ad-free hybrid Android music player that brings **YouTube Music**, **JioSaavn 320 kbps AAC**, **Monochrome Lossless FLAC**, and **local device playback** together under a single smooth interface inspired by **YumaPlayer** and the **YDS 2.2** design system.

No subscriptions. No ads. No forced login. Your YouTube Music session stays strictly on-device in `SecureStore`, and Playback Debug Logs stay **OFF** by default with zero runtime overhead.

---

<div align="center">
  <img src="assets/readme/hero.png" alt="Shorty Mascot" width="320" />
</div>

---

> 🌐 **Interactive Web Showcase:** Explore the live violet-themed deck with looping video cover art, **Mexico** audio playback, word-by-word synced lyrics, and Aurora + Snow canvas at **[snbxr1.github.io/Shorty](https://snbxr1.github.io/Shorty/)** — no installation required.

---

## 📸 Showcase

<div align="center">
  <table>
    <tr>
      <td width="33%" align="center">
        <img src="assets/readme/screenshots/screen-1.jpg" alt="Home Song Mixes" width="100%" /><br />
        <sub><b>Home · Song Mixes</b></sub>
      </td>
      <td width="33%" align="center">
        <img src="assets/readme/screenshots/screen-2.jpg" alt="Home Discover Mode" width="100%" /><br />
        <sub><b>Home · Discover Mode</b></sub>
      </td>
      <td width="33%" align="center">
        <img src="assets/readme/screenshots/screen-3.jpg" alt="Now Playing" width="100%" /><br />
        <sub><b>Now Playing · AAC 320 kbps</b></sub>
      </td>
    </tr>
    <tr>
      <td width="33%" align="center">
        <img src="assets/readme/screenshots/screen-4.jpg" alt="Word-by-Word Lyrics" width="100%" /><br />
        <sub><b>Word-by-Word Synced Lyrics</b></sub>
      </td>
      <td width="33%" align="center">
        <img src="assets/readme/screenshots/screen-5.jpg" alt="Up Next Queue" width="100%" /><br />
        <sub><b>Live Up Next Queue</b></sub>
      </td>
      <td width="33%" align="center">
        <img src="assets/readme/screenshots/screen-6.jpg" alt="Lock Screen Media3" width="100%" /><br />
        <sub><b>Lock Screen &amp; Media3 Controls</b></sub>
      </td>
    </tr>
  </table>
</div>

---

## ✨ Key Features

### 🎛️ Hybrid Audio Engine & Smart Resolution
- **Lossless FLAC (Default On):** Powered by **Monochrome** with a visible in-app WebView Turnstile verification flow and a global expiry banner (`MonochromeSessionBanner`) that routes right back Home once verified.
- **Auto-Upgrade to JioSaavn AAC 320 kbps:** Verified parallel matching (`score >= 85`, `titleScore >= 0.85`, duration diff `<= 5s`, strips noisy `| ...` suffixes and rejects remixes/covers).
- **YouTube Music Fallback (InnerTube):** `VISIONOS`-led audio ladder with automatic visitor-data refresh on HTTP `400`, client cooldowns, and a 60s negative cache.
- **Preloaded Queue & Dual-Slot Playback:** Instant next/previous track switching with background stream preloading and smooth end-of-track handling.
- **Local Audio Files:** Play standalone audio stored on your device alongside streamed music.

### 🎧 Native Android Background & Lock-Screen Controls
- **Patched `expo-audio` Compiled from Source:** Uses Android **Media3** `AudioControlsService` with persistent `AUDIOFOCUS_GAIN`.
- **Full System Media Controls:** Cover art, working Previous / Play-Pause / Next buttons, Bluetooth skips, and real-time notification/lock-screen progress bar across Android 12–16.
- **Deep Links:** Supports `shorty://widget/*` and `shorty://tile/*` actions (toggle, next, prev, open, recognize).

### 🎤 Word-by-Word Synced Lyrics & Custom `.lrc`
- **Live Karaoke View:** Word-by-word synced scrolling, `±0.5s` timing offset, Translate, and Explain AI actions.
- **Custom Lyrics Upload & Paste:** Pick a local `.lrc` / `.txt` file (`expo-document-picker`) or paste lyrics directly from the clipboard; saved locally in SQLite so tracks without online lyrics still sing along.

### 🎨 YDS 2.2 Design & Fluid Motion
- **Doto + Poppins Typography:** Dot-matrix `Doto_800ExtraBold` **Shorty** Home wordmark paired with crisp `Poppins` UI typography.
- **Smooth Unified Player Sheet:** Reanimated 4.7.1 gesture transitions from mini-player to full-screen player with adaptive cover-matched backdrops.
- **Connectivity & Status UX:** Animated offline/back-online banner and global Monochrome session expiry pill.

### 🚀 More Built-in Features
- **Song Recognition:** Built-in microphone audio recognition (`src/app/recognize.tsx` + `shazam.ts`) to identify tracks playing around you.
- **In-App Music Video Player:** Seamless playback for music videos powered by `expo-video` (`src/app/video.tsx`).
- **AudioLab DSP & Equalizer:** Dedicated audio tuning controls and lossless provider management (`src/app/settings/audiolab.tsx`).
- **SponsorBlock Integration:** Automatically skips sponsored segments, intros, and non-music sections (`sponsorBlock.ts`).
- **Lyrics Romanization:** Transliterates non-Latin lyrics for easier sing-along (`lyrics/romanizer.ts`).
- **Shareable Lyric Story Cards:** Generate and share styled quote cards directly from synced lyrics (`LyricStoryCardModal.tsx`).
- **Listening Recap:** In-app listening stats and recap view (`src/app/recap.tsx`).
- **Scrobbling Integrations:** Automatic track scrobbling support (`scrobble.ts`, `settings/integrations.tsx`).
- **YouTube Music Account Sync:** Optional on-device WebView sign-in (`login.tsx` + `ytmSync.ts`) to sync your playlists and library.
- **Local Library Scanner:** Scans and plays audio files stored right on your device (`localScanner.ts`).
- **Playlist Import:** Bring existing playlists into Shorty (`playlistImport.ts`).
- **Backup & Restore:** Export and restore your library, settings, and playlists (`backupRestore.ts`).
- **Cache & Storage Manager:** Inspect and clean cached audio/artwork from Settings (`settings/storage.tsx` + `cacheManager.ts`).
- **Return YouTube Dislike (RYD):** Surfacing community ratings for YouTube tracks (`ryd.ts`).
- **Animated Canvas & Constellation Splash:** Motion backdrops and custom launch splash (`canvas.ts` + `ConstellationSplash.tsx`).

---

## 📥 Download & Installation

<div align="center">
  <a href="https://expo.dev/artifacts/eas/JunjJUJtHT3EKu4SnZo8ylDJKRyCraLk80tTm3E6aKM.apk">
    <img src="https://img.shields.io/badge/Download_APK-v0.1.5_(arm64--v8a)-871cfb?style=for-the-badge&logo=android&logoColor=white&labelColor=111114" height="44" alt="Download Shorty APK" />
  </a>
</div>

| Field | Value |
| --- | --- |
| **Package ID** | `com.shorty.player` |
| **Version** | `0.1.5` (`versionCode: 6`) |
| **ABI** | `arm64-v8a` |
| **EAS Project** | `devops69/shorty` (`1c1a8d91-6c49-426f-bd6b-192784bb748d`) |
| **OTA Channel** | `preview` (`runtimeVersion: 0.1.5`) |

### Local Development
```bash
npm install
npx expo start
```

### Typecheck & Lint
```bash
npx tsc --noEmit
npx expo lint
```

### Cloud Builds & OTA (EAS)
> Run builds/updates only when needed (native changes require a new APK; JS/asset changes ship via OTA).
```bash
npx eas-cli@latest build --profile preview --platform android
npx eas-cli@latest update --branch preview --message "Update message"
```

---

## 🏛️ Architecture & Tech Stack

- **Framework:** Expo SDK `~58.1.5` · Expo Router `~58.1.2` · React Native `0.88.2` · React `19.3.0` (TypeScript, React Compiler enabled)
- **Audio & Video:** Patched `expo-audio` (compiled from source, Media3) · `expo-video`
- **Animations & UI:** `react-native-reanimated` `4.7.1` · `react-native-gesture-handler` `~3.3.0` · `expo-blur` · `expo-image` · `expo-linear-gradient` · `lucide-react-native`
- **Fonts:** `@expo-google-fonts/poppins` · `@expo-google-fonts/doto`
- **Storage:** `expo-sqlite` (library, queue, cached/custom lyrics) · `expo-secure-store` (session cookies) · `@react-native-async-storage/async-storage`
- **Android Config Plugins:**
  - `./plugins/withShortyAndroidFeatures.js`
  - `./plugins/withExpoAudioBackgroundFix.js`
  - `scripts/patch-expo-audio.js` (`postinstall`)

### Key Directories
```text
src/
├── app/                # Expo Router screens ((tabs), settings, login, recognize)
├── components/
│   ├── player/         # UnifiedPlayerSheet, YumaKaraokeView, CustomLyricsModal
│   ├── settings/       # MonochromeVerifyModal, AudioLab controls
│   └── yds/            # Design system primitives, banners & splash
├── contexts/           # AudioContext, AuthContext, ThemeContext, VideoContext
├── db/                 # SQLite database schema & helpers
├── services/
│   ├── api/            # InnerTube, JioSaavn, Monochrome FLAC, Lyrics
│   ├── diagnostics/    # Opt-in playback debug logger (.json export)
│   └── media/          # AudioLab settings & DSP helpers
└── theme/              # YDS 2.2 tokens & font assets (Poppins + Doto)
shorty-web/             # Standalone HTML/CSS/JS showcase website
```

---

## 🔧 Diagnostics & OTA Updates

- **Check for Updates:** Built directly into **Settings** (top card) powered by `expo-updates` and EAS Update (`preview` channel).
- **Playback Debug Logs:** **OFF** by default for zero overhead. Toggle it ON inside Settings when troubleshooting to capture InnerTube, JioSaavn, FLAC, TTFS, and queue events, then export a structured `shorty-debug-v1` `.json` file.

---

## 🌐 Web Showcase

See [`shorty-web/README.md`](shorty-web/README.md) for details on the standalone showcase site (excluded from EAS builds via `.easignore`).

---

## 🙏 Credits

Style and design inspiration from **[YumaPlayer](https://github.com/MuwMx/YumaPlayer)** — rebuilt and crafted on **Expo / React Native** for Shorty.

Special thanks to these open-source projects and databases:

- **[ArchiveTune](https://github.com/rukamori/ArchiveTune)** for the playback foundation, settings base, and core layout.
- **[Meld](https://github.com/FrancescoGrazioso/Meld)** for the Spotify hybrid integration.
- **[Mochy Music](https://github.com/realidkroo/Mochy-Music)** for UI themes and visual components.
- **[Stash](https://github.com/rawnaldclark/Stash)** for lossless FLAC streaming and download ideas.
- **[Metrolist](https://github.com/mostafaalagamy/Metrolist)** and **[SimpMusic](https://github.com/maxrave-dev/SimpMusic)** for early lyrics parsing and UI ideas.
- **[PixelPlayer](https://github.com/theovilardo/PixelPlayer)** for swipe mechanics and queue design.
- **[QBDLX](https://github.com/ImAiiR/QobuzDownloaderX)** for the lossless streaming backend.
- **[LRCLIB](https://lrclib.net/)** and **[BetterLyrics](https://better-lyrics.boidu.dev/)** for open synced lyrics databases.

---

## ⚖️ Disclaimer

Shorty is an independent personal project and is **not affiliated with, endorsed by, or sponsored by Google LLC, YouTube Music, or JioSaavn**. All authentication tokens stay exclusively on your device.

<div align="center">
  Built with 💜 for smooth Android listening.
</div>
