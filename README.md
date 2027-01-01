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
    <a href="#-release-notes">Release Notes</a> •
    <a href="#-architecture--tech-stack">Architecture</a> •
    <a href="#-download--installation">Download</a> •
    <a href="#-credits">Credits</a> •
    <a href="#-ota-updates--apk-updater">Updates</a>
  </p>

  <div>
    <img src="https://img.shields.io/badge/Version-v3.8_(Build_9)-871cfb?style=for-the-badge&labelColor=111114" alt="Version v3.8" />
    <img src="https://img.shields.io/badge/Expo-SDK_58-491dfa?style=for-the-badge&logo=expo&logoColor=white&labelColor=111114" alt="Expo SDK 58" />
    <img src="https://img.shields.io/badge/Platform-Android_12%2B_(arm64--v8a)-3DDC84?style=for-the-badge&logo=android&logoColor=white&labelColor=111114" alt="Android 12+" />
    <img src="https://img.shields.io/badge/Audio-FLAC_%7C_AAC_320k_%7C_MP3_%7C_Opus-c614fa?style=for-the-badge&labelColor=111114" alt="Audio Quality" />
    <a href="https://snbxr1.github.io/Shorty/"><img src="https://img.shields.io/badge/Website-Live_Showcase-871cfb?style=for-the-badge&logo=googlechrome&logoColor=white&labelColor=111114" alt="Live Showcase" /></a>
    <img src="https://img.shields.io/badge/Ads-None-22c55e?style=for-the-badge&labelColor=111114" alt="No Ads" />
  </div>

</div>

---

## 🌟 About the Project

**Shorty** (`com.shorty.player`) is a fast, ad-free hybrid Android music player that brings **YouTube Music**, **JioSaavn 320 kbps AAC**, **Monochrome Lossless FLAC**, and **local device playback** together under a single smooth interface inspired by **YumaPlayer** and the **YDS 2.2** design system.

No subscriptions. No ads. No forced login. Your YouTube Music session stays strictly on-device in `SecureStore`.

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
- **Lossless FLAC (Default On):** Powered by **Monochrome** (`conductor.monochrome.st/catalog` + `/stream` with `tracks` fallback), with a visible in-app WebView verification flow and a global expiry banner (`MonochromeSessionBanner`).
- **Monochrome Lossy AAC & MP3 Playback:** When Monochrome serves `audio/mp4` (AAC) or `audio/mpeg` (MP3), Shorty verifies the container/magic bytes, estimates real bitrate via `Content-Range`, and plays them with honest **`AAC | <kbps> kbps | LOSSY`** or **`MP3 | <kbps> kbps | LOSSY`** badges (never a fake `FLAC` label).
- **Auto-Upgrade to JioSaavn AAC 320 kbps:** Verified parallel matching (`score >= 85`, `titleScore >= 0.85`, duration diff `<= 5s`, rejects remixes/covers).
- **YouTube Music Fallback (InnerTube):** `VISIONOS 1.02` minimal anonymous handshake with automatic visitor-data refresh on HTTP `400`, client cooldowns, and negative-cache protection.
- **Smart Search Query Cleanup:** `buildSearchQuery()` strips YouTube label channels (`T-Series`, `Zee Music Company`, `Sony Music India`, etc.), `- Topic`/`VEVO` suffixes, bracketed release/video noise tags, and duplicated artist prefixes/suffixes without altering displayed metadata.
- **Raw Uncompressed Playback by Default:** Zero DSP/EQ processing attached on Android (`Song Rate` or `Bit-Perfect USB DAC` routing on Android 14+), quality locked to `Lossless`, crossfade off, and speed locked to `1.0x`.
- **Preloaded Queue & Dual-Slot Playback:** Instant next/previous track switching (`300–780ms`) with background stream preloading (`6s` prewarm probe cap) and gapless transitions.
- **Local Audio Files:** Play standalone audio stored on your device alongside streamed music.

### 🎧 Native Android Background & Lock-Screen Controls
- **Patched `expo-audio` Compiled from Source:** Uses Android **Media3** `AudioControlsService` with persistent `AUDIOFOCUS_GAIN`.
- **Full System Media Controls:** Cover art, working Previous / Play-Pause / Next buttons, Bluetooth skips, and real-time notification/lock-screen progress bar across Android 12–16.
- **Deep Links:** Supports `shorty://widget/*` and `shorty://tile/*` actions (toggle, next, prev, open).

### 🎤 Word-by-Word Synced Lyrics & Custom `.lrc`
- **7-Provider Waterfall:** **`lrc.red`** (ISRC word-synced TTML with clickable `Lyrics by lrc.red` attribution) → **YouLy+** (`binimum.org`) → **BetterLyrics** (cached) → **Unison** → **LRCLIB** → **KuGou** → **YouTube Music**.
- **Word-by-Word Full Player & Karaoke View:** Smooth 60fps word-by-word sweep highlight both in the **inline lyrics strip above the title** on the full player and in the full karaoke view, with explicit word spacing, `±0.5s` timing offset, and Romanization.
- **Custom Lyrics Upload & Paste:** Pick a local `.lrc` / `.txt` file (`expo-document-picker`) or paste lyrics directly from the clipboard; saved locally in SQLite so tracks without online lyrics still sing along.

### 🎨 YDS 2.2 Design & Fluid Motion
- **Doto + Poppins Typography:** Dot-matrix `Doto_800ExtraBold` **Shorty** Home wordmark paired with crisp `Poppins` UI typography.
- **YumaPlayer-Inspired Ambient Backgrounds:** Smooth UI-thread SVG/Reanimated themes (`Solid`, `Aurora`, `Mesh` wireframe, `Lava` soft radial metaballs, and `Particles` constellation) that pause automatically in the background or with Reduce Motion.
- **Seamless Hero Blend:** Multi-stop feather dissolve smoothly blends the Home hero banner directly into the animated background with no hard seam.
- **Unified Mini-Player & Auto-Collapse:** Circular playback progress ring wraps the spinning circular thumbnail in the mini-player; navigating to Artist, Album, or AudioLab from the full player smoothly auto-collapses (`260ms`) down to the mini-player.
- **Connectivity & Status UX:** Animated offline/back-online banner and global Monochrome session expiry pill.

### 🚀 More Built-in Features
- **Real Spotify Canvas Looping Video:** Streams 9:16 `.cnvs.mp4` looping visuals from `artwork.boidu.dev/canvas` (`canvaz.scdn.co`) with Apple Music fallback, `textureView` smooth crossfade on Play/Pause, shared instance behind Lyrics (no duplicate fetch), and a `250 MB` LRU cache cap (`canvas.ts`, `UnifiedPlayerSheet.tsx`).
- **Responsive Tablet UI & Rotation:** Dynamic `useTabletLayout()` layouts across player (two-pane landscape & lyrics), browse, detail, stats, recap, and settings screens (`width >= 600dp`), with free tablet rotation while keeping phones locked to portrait.
- **Stable Android 16 Lock-Screen `MediaSession`:** Reuses a single `MediaSession` instance & token across player swaps via `existingSession.setPlayer(sessionPlayer)`.
- **Skia Stardust Progress Bar:** GPU-rendered 48-particle progress bar with always-visible native base track and 4 pause guards (`YumaSkiaStardustBar.tsx`).
- **Listening Stats & Yuma-Style Recap:** Local SQLite stats dashboard (`stats.tsx`) and animated story recap (`recap.tsx`) with tilt motion, snippet previews, and PNG card sharing.
- **SponsorBlock Integration:** Automatically skips sponsored segments, intros, and non-music sections with privacy-safe 4-char SHA-256 prefix lookup (`sponsorBlock.ts`).
- **Lyrics Romanization:** Transliterates non-Latin lyrics for easier sing-along (`lyrics/romanizer.ts`).
- **Shareable Lyric Story Cards:** Generate and share styled quote cards directly from synced lyrics (`LyricStoryCardModal.tsx`).
- **YouTube Music Account Sync:** Optional on-device WebView sign-in (`login.tsx` + `ytmSync.ts`) to sync your liked songs and playlists.
- **Offline Downloads with Progress:** Save tracks offline with live `%` progress inside the Track Actions menu.
- **Local Library Scanner:** Scans and indexes audio files stored on your device (`localScanner.ts`).
- **Playlist Import:** Import YouTube, JioSaavn, CSV, or M3U/M3U8 playlists (`playlistImport.ts`).
- **Backup & Restore:** Portable `.shorty-backup.json` export and non-destructive merge restore (`backupRestore.ts`).
- **In-App APK Updater:** Automatically checks `https://api.sevennova.in/v1/releases/latest?channel=preview` for new native APK releases.
- **Clean OTA Versioning:** `3.0` at native build → `3.1`, `3.2`, `3.3`, ... managed in `src/constants/version.ts` without breaking `runtimeVersion`.

---

## 📋 Release Notes

### `v3.8` *(Latest OTA — `preview`, Android)*
- **Fixed Canvas video lag on Android:** disabled `renderToHardwareTextureAndroid` while Canvas video is active, paused the hidden `YumaSkiaAmbientLayer` shader behind playing Canvas videos, and switched `<VideoView>` to `surfaceType="textureView"` for smooth opacity fades.

### `v3.7`
- **Removed all debug diagnostics** (`src/services/diagnostics/playbackDebugLog.ts`, `src/app/settings/debug.tsx`, Settings row, all Recap/API/Queue/AudioContext hooks, and leftover `ttfsStartRef` / `resolveCallStart` tracking).

### `v3.6`
- **Fixed Canvas cover flash when closing Lyrics:** kept `canvasCoverOpacitySV` at `0` while Lyrics is open on Canvas tracks so closing Lyrics returns directly to the looping video.

### `v3.3`–`v3.5`
- **Always-visible progress bar fix:** rendered the base capsule track as a native `<View>` and gated the Skia `<Canvas>` on `isExpanded && isAppActive && width > 0` so Android never loses the GPU surface.
- **Shared Canvas behind Lyrics:** kept the exact same `<CanvasVideoLayer />` mounted across Player ↔ Lyrics with a deeper dim behind Lyrics (no duplicate requests, stays visible when paused on Lyrics).
- **250 MB LRU cache cap** for `expo-video` (`setVideoCacheSizeAsync` at startup) instead of the `1 GB` default.
- **Seamless Canvas ↔ square cover crossfade** on play/pause without moving controls.

### `v3.2`
- **Real Spotify Canvas integration:** added `artwork.boidu.dev/canvas` (`canvaz.scdn.co` 9:16 `.cnvs.mp4`), removed dead Tidal (`401`) call, added Apple album-level `editorialVideo` check, in-flight deduplication, Apple JWT 5-min failure cooldown, and background/disabled skip guards.
- **Simplified Settings copy** across all 8 Settings screens into plain, everyday language for non-tech users.

### `v3.0` *(Base Native APK — `versionCode: 9`)*
- **Fixed Android 16 expanded lock-screen Next/Previous bug:** reused a single stable `MediaSession` instance & token in `AudioControlsService.kt` via `existingSession.setPlayer(sessionPlayer)`.
- **Responsive tablet UI optimization** across player, browse, detail, stats, recap, and settings screens (mobile UI untouched).
- **Unlocked tablet screen rotation** (`"orientation": "default"` + phone portrait lock / tablet unlock via `expo-screen-orientation`).
- **Removed unused `expo-web-browser`** dependency.

### `v2.1.0` *(Previous Native APK — `versionCode: 8`)*
- Added **Yuma-style Recap Phases 1–4**, **Skia Stardust progress bar** (`@shopify/react-native-skia`), **Listening Stats** (`stats.tsx`), dynamic cover color fix, JioSaavn **Top Charts & Top Artists**, font bundle trim (`56 → 34` assets), and group-1 playback/battery fixes.

### `v0.1.5.32` *(Archive)*
- **Smoother Home scrolling (~5× less GPU RAM):** right-sized `MediaCard` artwork decodes (`clamp(size * 3, 360, 640)`, `transition={0}` on Android) and lowered `HeroCarousel`'s pre-blurred cross-fade copy to `480px` while keeping the sharp Hero image at `1200px`.

### `v0.1.5.31`
- **Hardened `CanvasVideoLayer` (`UnifiedPlayerSheet.tsx`) for background battery & cache safety:** pauses looping `expo-video` playback immediately on `AppState` background/lock-screen or audio pause, enables `useCaching: true` with `audioMixingMode = 'mixWithOthers'` and a `12 MB` buffer cap, respects `reduceMotion`, and ensures only one active Canvas decoder runs at a time (unmounting behind Lyrics and when collapsed/expanded).

### `v0.1.5.30`
- Replaced the **Shorty header icon** on both **Home** (`index.tsx`) and **Search** (`search.tsx`) with a crisp transparent music-note **S** emblem (`assets/images/home-header-icon.png`).

### `v0.1.5.29`
- Upgraded **Album Hero** (`album/[id].tsx`) to match the full-bleed Artist Hero layout with scroll-linked parallax, overscroll stretch, pre-blurred GPU cross-fade, readability scrim, and sticky top bar.
- Fixed **missing playlist icons/covers** (`MediaCard.tsx` `upscaled → raw → PlaceholderIcon` error fallback; `dao.ts` `getPlaylists()` falls back to the first song's cover art).
- Added **lazy persistent artist photo backfilling** in **Library → Artists** (`library.tsx`), caching fetched avatars in SQLite via `songDao.upsertArtist()`.
- Removed the dead **`Audio Stream Cache`** card (`0 MB / 200 MB`) and dead **`Cached`** overview tile from `library.tsx`.

### `v0.1.5.28`
- **Removed Manual Cookie Sign-In** UI and unused code from `login.tsx` while keeping the WebView token capture flow intact.
- Shrunk **Monochrome verification modal** (`MonochromeVerifyModal.tsx`) into an ultra-compact centered card (`120px` WebView, single-line header, tap outside or `X` to close).

### `v0.1.5.27`
- Redesigned **Google Sign-In** (`login.tsx`) into a clean **Account** screen with a full-screen **dark-mode WebView modal** (`forceDarkOn`, `color-scheme: dark`, minimal `< Login` header).
- Fixed **auto-relogin after logout** by enabling `incognito`, `sharedCookiesEnabled={false}`, `cacheEnabled={false}`, and resetting captured auth refs on logout.
- Removed stale `segments[0] === 'video'` check in `UnifiedPlayerSheet.tsx`.

### `v0.1.5.26`
- Fixed **duplicated Listening History**: `recordPlayEvent()` now merges same-song flushes within 5 minutes (preserving Recap play time & counts), `getHistory()` deduplicates by `song_id` keeping the most recent entry, and `library.tsx` updates the count label.

### `v0.1.5.25`
- **Lint & runtime safety cleanup:** fixed `react-hooks/static-components` in `login.tsx` (hoisted WebView loader to module scope), `react-hooks/purity` in `AudioContext.tsx`, duplicate type re-exports in `db/dao.ts`, `import/first` reordering in `UnifiedPlayerSheet.tsx`, `import/no-duplicates` in `_layout.tsx`, and removed 22 unused variables/imports (`npx expo lint` `220 → 171` total issues, `tsc --noEmit` exits `0`).

### `v0.1.5.24`
- Softened **player backdrop blur** (`blurRadius` `18 → 7` player / `14 → 11` lyrics on Android; `34 → 16` / `26 → 24` on iOS) and lightened the non-canvas scrim so album artwork stays recognizable behind the player.

### `v0.1.5.23`
- **Background battery & timer optimization:** paused `HeroCarousel` auto-advance and `MonochromeSessionBanner` polling when the app leaves `'active'`, and throttled the `AudioContext` fallback tick from `250ms` → `1500ms` in background (skipping UI `progressStore` fan-out while keeping EOF auto-advance, lock-screen controls, notifications, and thumbnails active).
- **Removed splash screen video** (`assets/videos/splash.mp4`) and restored the lightweight static-icon `ConstellationSplash` over `#361047`.

### `v0.1.5.22`
- Added **focus-pull blur cross-fade** on `HeroCarousel` (`scrollX`-driven GPU opacity transition).
- Tuned `AmbientBackdrop` blur source (`240px → 600px`) and added a stronger lower fade over Canvas videos while keeping Canvas hidden behind Lyrics.

### `v0.1.5.21`
- Fixed **ExoPlayer AAC error fallback** in `AudioContext.tsx` (falls back with `flacEnabled: false, preferredQuality: 'very_high'` and preserves clamped resume position).
- Fixed **Hero radio queue bug** in `queueManager.ts` so the playing `preload` track stays at index `0` when Watch Next omits or re-IDs it.
- Upgraded **Artist Hero** (`artist/[id].tsx`) to full-bleed portrait with pre-blurred GPU scroll cross-fade, overscroll stretch, and sticky top bar.

### `v0.1.5.20`
- Improved **Output Routing & USB DAC** honesty (`audioLab.ts`, `AudioContext.tsx`, `settings/audiolab.tsx`): accurate Android `< 14` capability handling, startup `bit_perfect` re-apply race fix, and clear status toasts/descriptions.

### `v0.1.5.19`
- Added **animated GIF/WebP support** for Google / YouTube Music account profile photos (`accountPhoto`) by preserving animation (`preserveAnimation` skips `-rj` only on account DPs; album art stays crisp static JPEGs).
- Added a one-time `-rj` strip on hydrate in `AuthContext` so already-logged-in accounts animate automatically without logging out.

### `v0.1.5.18`
- Fixed **Google / YouTube Music profile photo (DP)** parsing by adding direct `{ thumbnails: [...] }` fallback to `extractBestThumbnail()` (previously `accountPhoto` always parsed as `null`).
- Added one-time `avatarUrl` auto-refresh on launch for already-signed-in accounts.

### `v0.1.5.17`
- Fixed **empty artist pages** by preferring exact-match artist-search `browseId` in `ArtistPickerSheet` and adding automatic YouTube Music / JioSaavn name-search fallback in `artist/[id].tsx`.
- Fixed **Search autocomplete race condition** (stale suggestions reappearing after hitting keyboard Search) and deduplicated suggestion rows.

### `v0.1.5.16`
- Added **inline lyrics waiting dots (`• • • >`)** for intros (`≥ 1.5s`) and instrumental gaps (`≥ 5s`) above the song title, reusing the existing `clockMs` shared value with zero extra battery cost.

### `v0.1.5.15`
- Added **YumaPlayer-style shared-element player morph** (`CoverMorphLayer` + shrinking clipped backdrop + staggered chrome fade + vinyl rotation unwind) for swipe-down/expand transitions.
- Added **tappable artist name & `Artists` bottom sheet** (`ArtistPickerSheet`) on the full player with lazy ID/avatar resolution.

### `v0.1.5.14`
- Fixed **quick-action card text overflow** in `TrackActionsSheet` (`AudioLab & Lossless` / `Interface & Visuals`).
- Hardened **`VERSION_MODIFIER_PATTERNS`** across Vocal, Composition, Recording, Musical style, and Mix & editing categories with hard mismatch rejection (`score <= 40`) and soft preference for `original`/`studio`/`remastered`.

### `v0.1.5.13`
- Added **word-by-word animated sweep** to the inline lyrics strip right above the song title on the full player whenever word-synced lyrics are available.
- Fixed word spacing/overlap in the full karaoke view (`YumaKaraokeView`) on Android by switching from trailing spaces to explicit `marginRight` gaps.

### `v0.1.5.12`
- Blended the **Home hero banner** seamlessly into the animated background with a softer 5-stop dissolve and a `96px` bottom feather gradient (no hard horizontal line).
- Moved the **mini-player circular progress ring** onto the spinning circular artwork thumbnail and simplified the Play/Pause button.

### `v0.1.5.11`
- Added automatic smooth **`260ms` collapse** from the full-screen player down to the mini-player whenever navigation changes route (fixes *Go to Artist*, *Go to Album*, and *AudioLab & Lossless* opening hidden behind the player).

### `v0.1.5.10`
- Cleaned up **Track Actions menu** (`TrackActionsSheet`): removed dead `Ambient Glow`, stale `Equalizer` / `Playback Speed` cards, duplicate bottom `Share` row, `Dislike`, and `Block Artist`.
- Added **`AudioLab & Lossless`** shortcut and live **`%` progress + error feedback** on the offline **Download** button.

### `v0.1.5.9`
- **Settings audit & raw-quality defaults:** enforced `streamingQuality: 'lossless'`, `crossfadeSeconds: 0`, `playbackSpeed: 1.0`, and detached all DSP/FX flags so Android keeps direct uncompressed output.
- Rebuilt **`AnimatedHomeBackground`** inspired by **YumaPlayer** (`Aurora` curtains, 3D wireframe `Mesh`, soft radial metaball `Lava`, and connected constellation `Particles`) with top ambient glow.
- Cleaned up all 7 Settings screens: removed duplicate Recap tile & iTunes calls, removed Scrobbling/Cloud DB UI, removed dead `Player Scrubber Style`, removed BYO-Key AI form, added honest live status labels to Lyrics Waterfall, locked Playback quality to `Lossless` (removed Crossfade/Speed/content filters), simplified AudioLab to Monochrome FLAC + `Song Rate` / `Bit-Perfect USB DAC` (hid Server URL), and removed the dead `200 MB` cache card.

### `v0.1.5.8`
- Added **`lrc.red` word-synced TTML lyrics** (ISRC lookup via Monochrome catalog) with compliant `User-Agent` and clickable **`Lyrics by lrc.red`** attribution link.
- Removed 4 dead YouLy+ mirrors (kept `binimum.org`) and blocked **SimpMusic** (`HTTP 403`).
- Added **Monochrome MP3 (`audio/mpeg`)** playback support with magic-byte verification and honest `MP3 | <kbps> kbps | LOSSY` badge.
- Added **`buildSearchQuery()`** & safer `stripTitleNoise()` to handle YouTube label channels (`T-Series`, etc.), bracketed release tags, and duplicated artist names.

### `v0.1.5.7`
- Enabled playback of **Monochrome `audio/mp4` streams as Lossy AAC** with `Content-Range` bitrate estimation and honest `AAC | <kbps> kbps | LOSSY` badge.
- Raised background prewarm probe timeout (`4s → 6s`, outer prewarm cap `8s`), improving FLAC/AAC hit rate with `avgTtfsMs: 1222ms` and `0` errors.

### `v0.1.5.6` & `v0.1.5.5`
- Switched Monochrome search & streaming to **`conductor.monochrome.st/catalog`** and **`/stream/<id>`** (with `tracks` fallback), unlocking **32+ real FLAC hits** per session.
- Fixed premature `300ms` JioSaavn abort bug in stream hedging and raised probe timeouts (`2.5s → 4s`).

### `v0.1.5.4` & `v0.1.5.3`
- Ported **`VISIONOS 1.02`** minimal anonymous handshake (`sw.js_data` `visitorData`), fixing InnerTube HTTP `400` errors and neg-cache poisoning.
- Added detailed opt-in `FLAC`, `FLAC RACE`, `SAAVN X-MATCH`/`X-MISS`, and `HEDGE` playback diagnostics.

### `v0.1.5.2` & `v0.1.5.1`
- Introduced 4-part OTA versioning (`src/constants/version.ts`).
- Removed unused starter files, Shazam/Recognize (`recognize.tsx`, `shazam.ts`), full-screen video (`video.tsx`, `VideoContext.tsx`), and dead settings controls while keeping Canvas cover art and backward-compatible backup restore.
- Updated login screen to show **Log out** when signed in.

---

## 📥 Download & Installation

<div align="center">
  <a href="https://api.sevennova.in/v1/releases/3.0/download?channel=preview">
    <img src="https://img.shields.io/badge/Download_APK-v3.0_(arm64--v8a)-871cfb?style=for-the-badge&logo=android&logoColor=white&labelColor=111114" height="44" alt="Download Shorty APK" />
  </a>
</div>

| Field | Value |
| --- | --- |
| **Package ID** | `com.shorty.player` |
| **Version** | `3.8` (Base APK `3.0`, `versionCode: 9`) |
| **ABI** | `arm64-v8a` |
| **EAS Project** | `devops69/shorty` (`1c1a8d91-6c49-426f-bd6b-192784bb748d`) |
| **OTA Channel** | `preview` (`runtimeVersion: 3.0`) |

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

### Cloud Builds & OTA (EAS — Android Only)
> Run builds/updates only when needed (native changes require a new APK; JS/asset changes ship via OTA).
```powershell
npx eas-cli@latest build --profile preview --platform android
$env:EAS_SKIP_AUTO_FINGERPRINT="1"; npx eas-cli@latest update --channel preview --environment preview --platform android --non-interactive --message "v3.x: Update summary"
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
├── app/                # Expo Router screens ((tabs), settings, login, recap)
├── components/
│   ├── cards/          # HeroCarousel, SongRow, cards
│   ├── player/         # UnifiedPlayerSheet, TrackActionsSheet, YumaKaraokeView
│   ├── settings/       # MonochromeVerifyModal
│   └── yds/            # Design system primitives, AnimatedHomeBackground & banners
├── constants/          # 4-part OTA version helper (version.ts)
├── contexts/           # AudioContext, AuthContext, ThemeContext
├── db/                 # SQLite database schema & helpers
├── services/
│   ├── api/            # InnerTube, JioSaavn, Monochrome FLAC/AAC/MP3, Lyrics, Canvas, SponsorBlock
│   ├── apkUpdate.ts    # In-app APK release checker (api.sevennova.in)
│   └── media/          # AudioLab bridge, local scanner, backup & restore
└── theme/              # YDS 2.2 tokens & font assets (Poppins + Doto)
shorty-web/             # Standalone HTML/CSS/JS showcase website
```

---

## 🔄 OTA Updates & In-App APK Updater

- **JS/Asset OTA Updates:** Built directly into **Settings** (top card) powered by `expo-updates` and EAS Update (`preview` channel, Android-only).
- **Native APK Updates:** Checks `https://api.sevennova.in/v1/releases/latest?channel=preview` automatically on launch and manually via **Settings → Check for App Update**.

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
- **[lrc.red](https://lrc.red/)**, **[LRCLIB](https://lrclib.net/)**, and **[BetterLyrics](https://better-lyrics.boidu.dev/)** for open synced lyrics databases.

---

## ⚖️ Disclaimer

Shorty is an independent personal project and is **not affiliated with, endorsed by, or sponsored by Google LLC, YouTube Music, or JioSaavn**. All authentication tokens stay exclusively on your device.

<div align="center">
  Built with 💜 for smooth Android listening.
</div>
