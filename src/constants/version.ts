import Constants from 'expo-constants';

/**
 * Shorty display versioning:
 * - For 2-part base versions (e.g. `3.0`): `3.0` at build (`OTA_REVISION = 0`), then `3.1`, `3.2`, `3.3`, ...
 * - For 3-part base versions (e.g. `2.1.0`): `<baseApkVersion>.<otaRevision>` (e.g. `2.1.0.1`).
 *
 * IMPORTANT: Never bump `app.json` `"version"` for JS/asset OTA updates.
 * `runtimeVersion` uses `policy: "appVersion"`, so changing `app.json`'s version
 * breaks OTA delivery to installed APKs.
 *
 * - On each OTA update (JS/styles/assets): increment `OTA_REVISION` (1 -> 2 -> 3 -> ...).
 * - On each new native APK build (when `app.json` version is bumped): reset `OTA_REVISION = 0`.
 */
export const OTA_REVISION = 8;

export function getBaseAppVersion(): string {
  const version = Constants.expoConfig?.version;
  return typeof version === 'string' && version.trim().length > 0 ? version.trim() : '3.0';
}

export function getDisplayAppVersion(): string {
  const base = getBaseAppVersion();
  if (OTA_REVISION <= 0) {
    return base;
  }
  const parts = base.split('.');
  if (parts.length === 2 && parts[1] === '0') {
    return `${parts[0]}.${OTA_REVISION}`;
  }
  return `${base}.${OTA_REVISION}`;
}
