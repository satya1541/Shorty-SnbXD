import Constants from 'expo-constants';

/**
 * Shorty 4-part display versioning: `<baseApkVersion>.<otaRevision>` (e.g. `0.1.5.1`).
 *
 * IMPORTANT: Never bump `app.json` `"version"` for JS/asset OTA updates.
 * `runtimeVersion` uses `policy: "appVersion"`, so changing `app.json`'s version
 * breaks OTA delivery to installed APKs.
 *
 * - On each OTA update (JS/styles/assets): increment `OTA_REVISION` (1 -> 2 -> 3 -> ...).
 * - On each new native APK build (when `app.json` version is bumped): reset `OTA_REVISION = 0`.
 */
export const OTA_REVISION = 13;

export function getBaseAppVersion(): string {
  const version = Constants.expoConfig?.version;
  return typeof version === 'string' && version.trim().length > 0 ? version.trim() : '0.1.5';
}

export function getDisplayAppVersion(): string {
  const base = getBaseAppVersion();
  return OTA_REVISION > 0 ? `${base}.${OTA_REVISION}` : base;
}
