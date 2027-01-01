This is an Expo/React Native mobile application. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo, EAS, or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Commands

Use `bunx` instead of `npx` if the project uses bun (`bun.lock` present).

```bash
npx expo install <package>  # ALWAYS use instead of npm/yarn/pnpm/bun add — resolves SDK-compatible versions
npx expo start              # start the dev server
npx expo lint               # lint
npx tsc --noEmit            # typecheck
npx expo-doctor             # diagnose dependency and config issues
npx expo install --fix      # fix incompatible package versions
```

Run lint and typecheck before declaring any task done.

## Navigation & Routing

- Use **Expo Router** for all navigation. Routes live in `src/app/` — every file there is a screen, `_layout.tsx` files define navigators. Keep non-route code (components, hooks, utils) outside `src/app/`.
- Import `Link`, `router`, and `useLocalSearchParams` from `expo-router`.
- Docs: https://docs.expo.dev/router/introduction.md

## Versioning & OTA Updates

- For 2-part `.0` base versions (e.g. `3.0`): `3.0` at native build (`OTA_REVISION = 0`), then `3.1`, `3.2`, `3.3`, ... managed in `src/constants/version.ts` (`OTA_REVISION`).
- For 3-part base versions (e.g. `2.1.0`): `<baseApkVersion>.<otaRevision>` (e.g. `2.1.0.1`, `2.1.0.2`, ...).
- **Never** bump `app.json` `"version"` for JS/asset OTA updates — `runtimeVersion` uses `policy: "appVersion"`, so changing `app.json` version breaks OTA delivery to installed APKs.
- On every OTA update: increment `OTA_REVISION` in `src/constants/version.ts`, include the new `v3.x` label in the EAS update message, set `EAS_SKIP_AUTO_FINGERPRINT=1` (safe since `runtimeVersion` uses `policy: "appVersion"`), and **ALWAYS pass `--platform android`** (this app is Android-only; omitting it wastes time bundling iOS and fails on Web's `wa-sqlite.wasm`).
  ```powershell
  $env:EAS_SKIP_AUTO_FINGERPRINT="1"; npx eas-cli@latest update --channel preview --platform android --message "v3.x: <summary>"
  ```
- On every new native APK build (when `app.json` version is bumped): reset `OTA_REVISION = 0`.

## Building with EAS

Use EAS to build, sign, and submit the app in the cloud (`eas build`, `eas submit`) and to ship over-the-air updates (`eas update`) — no local Xcode or Android Studio required. Run EAS CLI as `bunx eas-cli <command>` in Bun projects, or `npx eas-cli@latest <command>` otherwise; substitute that for bare `eas` in docs examples.
Docs: https://docs.expo.dev/eas/index.md

## Publishing a New APK (`Backend/` — `https://api.sevennova.in`)

`Backend/` is a **zero-database APK release & download server** (`shorty-releases`, `data/releases.json` + S3 bucket strictly inside `api/releases/`). See `Backend/AGENT.md` for full API details.

Whenever a new native APK build is produced:
1. Bump `app.json` `"version"` and `"android.versionCode"`, and reset `OTA_REVISION = 0` in `src/constants/version.ts`.
2. Build & download the `.apk` (only when the user explicitly asks to build).
3. Request a presigned S3 upload URL (`x-admin-key` header, `15 min` expiry, max `300 MB`, strictly under `api/releases/`):
   ```bash
   curl -s -X POST https://api.sevennova.in/v1/admin/releases/upload-url \
     -H "x-admin-key: $ADMIN_API_KEY" \
     -H "Content-Type: application/json" \
     -d '{"version":"<ver>","channel":"<stable|preview>","fileName":"shorty-<ver>.apk","sizeBytes":<bytes>}'
   ```
4. Upload the `.apk` directly to S3 via the returned `uploadUrl` (zero VPS disk/bandwidth load):
   ```bash
   curl -X PUT "$UPLOAD_URL" \
     -H "Content-Type: application/vnd.android.package-archive" \
     --upload-file ./shorty-<ver>.apk
   ```
5. Publish release metadata to `data/releases.json`:
   ```bash
   curl -s -X POST https://api.sevennova.in/v1/admin/releases \
     -H "x-admin-key: $ADMIN_API_KEY" \
     -H "Content-Type: application/json" \
     -d '{"version":"<ver>","versionCode":<code>,"channel":"<stable|preview>","minVersion":"<min>","forceUpdate":false,"title":"Shorty <ver>","notes":"<changelog>","s3Key":"<s3Key from step 3>","sizeBytes":<bytes>}'
   ```
6. Verify `GET https://api.sevennova.in/v1/releases/latest?channel=<stable|preview>` returns the new version and `downloadUrl` redirects (`302`) to S3 while incrementing `downloads`.
- Never store APKs outside `api/releases/` in S3, and never commit `Backend/.env` or `Backend/data/`.

**Implemented in `src/`:** In-app APK update checker + modal (`src/services/apkUpdate.ts`, `src/components/yds/ApkUpdateModal.tsx`, mounted in `src/app/_layout.tsx`, plus "Check for APK Update" row in `src/app/settings/index.tsx`):
- On app open (throttled to every 6–12h) or manual tap, call `GET https://api.sevennova.in/v1/releases/latest?channel=<stable|preview>` (uses `ETag`/`304`).
- Compare `server.versionCode` against installed `android.versionCode`; if newer, show version, APK size, and `notes`, with a "Download Update" button opening `downloadUrl` (`302` to S3, increments counter). Hide "Later" if `forceUpdate: true` or installed version `< minVersion`.

## Rules

- **NEVER run native builds or OTA updates on your own.** Do NOT execute `eas build`, `eas update`, `eas submit`, `eas workflow:run`, `npx expo run:android`, `npx expo run:ios`, `npx expo prebuild`, or any Gradle/Xcode build/release command unless the user explicitly asks you to build or push an OTA update.
- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.json` and config plugins.
- Expo Go only includes its bundled native modules. After adding a library with native code, the app needs a development build: `npx expo run:ios|android` locally, or `eas build --profile development`.
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md
