const {
  AndroidConfig,
  createRunOncePlugin,
  withAndroidManifest,
} = require('expo/config-plugins');

const PLUGIN_NAME = 'with-shorty-android-features';
const PLUGIN_VERSION = '1.0.0';

const READ_EXTERNAL_STORAGE_PERMISSION = 'android.permission.READ_EXTERNAL_STORAGE';
const DEEP_LINK_HOSTS = ['widget', 'tile'];
const PLAYBACK_SERVICE_NAME = 'expo.modules.audio.service.AudioControlsService';

/**
 * Ensures READ_EXTERNAL_STORAGE is constrained to API 32 and below
 * so Android 13+ relies cleanly on READ_MEDIA_AUDIO.
 */
function applyScopedStoragePermission(manifest) {
  if (!Array.isArray(manifest['uses-permission'])) {
    manifest['uses-permission'] = [];
  }

  const existing = manifest['uses-permission'].find(
    (entry) => entry && entry.$ && entry.$['android:name'] === READ_EXTERNAL_STORAGE_PERMISSION
  );

  if (existing) {
    existing.$['android:maxSdkVersion'] = '32';
  } else {
    manifest['uses-permission'].push({
      $: {
        'android:name': READ_EXTERNAL_STORAGE_PERMISSION,
        'android:maxSdkVersion': '32',
      },
    });
  }
}

/**
 * Adds media playback foreground service metadata and ensures any existing
 * expo-audio playback service keeps foregroundServiceType="mediaPlayback".
 */
function applyMediaPlaybackMetadata(mainApplication) {
  AndroidConfig.Manifest.addMetaDataItemToMainApplication(
    mainApplication,
    'com.shorty.player.MEDIA_PLAYBACK_SERVICE',
    PLAYBACK_SERVICE_NAME
  );
  AndroidConfig.Manifest.addMetaDataItemToMainApplication(
    mainApplication,
    'com.shorty.player.FOREGROUND_SERVICE_TYPE',
    'mediaPlayback'
  );
  AndroidConfig.Manifest.addMetaDataItemToMainApplication(
    mainApplication,
    'com.shorty.player.DATA_SYNC_ENABLED',
    'true'
  );
  AndroidConfig.Manifest.addMetaDataItemToMainApplication(
    mainApplication,
    'com.shorty.player.WIDGET_DEEP_LINK_SCHEME',
    'shorty://widget'
  );
  AndroidConfig.Manifest.addMetaDataItemToMainApplication(
    mainApplication,
    'com.shorty.player.TILE_DEEP_LINK_SCHEME',
    'shorty://tile'
  );

  if (Array.isArray(mainApplication.service)) {
    const audioService = mainApplication.service.find(
      (svc) => svc && svc.$ && svc.$['android:name'] === PLAYBACK_SERVICE_NAME
    );
    if (audioService && audioService.$) {
      audioService.$['android:foregroundServiceType'] = 'mediaPlayback';
    }
  }
}

/**
 * Adds idempotent deep-link intent filters for shorty://widget/* and shorty://tile/*.
 */
function applyDeepLinkIntentFilters(mainActivity) {
  if (!Array.isArray(mainActivity['intent-filter'])) {
    mainActivity['intent-filter'] = [];
  }

  for (const host of DEEP_LINK_HOSTS) {
    const alreadyExists = mainActivity['intent-filter'].some((filter) => {
      if (!Array.isArray(filter.data)) return false;
      return filter.data.some(
        (data) =>
          data &&
          data.$ &&
          data.$['android:scheme'] === 'shorty' &&
          data.$['android:host'] === host
      );
    });

    if (alreadyExists) {
      continue;
    }

    mainActivity['intent-filter'].push({
      action: [
        {
          $: {
            'android:name': 'android.intent.action.VIEW',
          },
        },
      ],
      category: [
        {
          $: {
            'android:name': 'android.intent.category.DEFAULT',
          },
        },
        {
          $: {
            'android:name': 'android.intent.category.BROWSABLE',
          },
        },
      ],
      data: [
        {
          $: {
            'android:scheme': 'shorty',
            'android:host': host,
            'android:pathPrefix': '/',
          },
        },
      ],
    });
  }
}

const withShortyAndroidFeatures = (config) => {
  return withAndroidManifest(config, (modConfig) => {
    const manifest = modConfig.modResults.manifest;
    const mainApplication = AndroidConfig.Manifest.getMainApplicationOrThrow(
      modConfig.modResults
    );

    mainApplication.$['android:largeHeap'] = 'true';

    applyScopedStoragePermission(manifest);
    applyMediaPlaybackMetadata(mainApplication);

    const mainActivity = AndroidConfig.Manifest.getMainActivity(modConfig.modResults);
    if (mainActivity) {
      applyDeepLinkIntentFilters(mainActivity);
    }

    return modConfig;
  });
};

module.exports = createRunOncePlugin(
  withShortyAndroidFeatures,
  PLUGIN_NAME,
  PLUGIN_VERSION
);
