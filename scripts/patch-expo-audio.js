/**
 * postinstall hook: patches Expo SDK 58 `expo-audio` Android Kotlin sources
 * BEFORE EAS Build runs prebuild, fingerprinting, or Gradle compilation.
 * Uses the exact same idempotent patcher as `plugins/withExpoAudioBackgroundFix.js`.
 */
const path = require('path');
const fs = require('fs');

const projectRoot = path.resolve(__dirname, '..');
const pluginPath = path.join(projectRoot, 'plugins', 'withExpoAudioBackgroundFix.js');

if (!fs.existsSync(pluginPath)) {
  console.warn('[patch-expo-audio] Plugin file missing, skipping:', pluginPath);
  process.exit(0);
}

const { applyExpoAudioPatches } = require(pluginPath);
applyExpoAudioPatches(projectRoot);

// Verify critical patch markers are present on disk right after patching.
const audioDir = path.join(
  projectRoot,
  'node_modules',
  'expo-audio',
  'android',
  'src',
  'main',
  'java',
  'expo',
  'modules',
  'audio'
);
const checks = [
  { file: path.join(audioDir, 'AudioPlayer.kt'), marker: 'playbackMediaAction' },
  { file: path.join(audioDir, 'AudioPlayer.kt'), marker: 'errorCodeName' },
  { file: path.join(audioDir, 'service', 'BaseServiceConnection.kt'), marker: 'startService deferred' },
  { file: path.join(audioDir, 'service', 'AudioControlsService.kt'), marker: 'Now Playing' },
  { file: path.join(audioDir, 'service', 'AudioControlsService.kt'), marker: 'setMediaButtonPreferences' },
  { file: path.join(audioDir, 'service', 'AudioControlsService.kt'), marker: 'SLOT_BACK' },
  { file: path.join(audioDir, 'service', 'AudioControlsService.kt'), marker: 'SLOT_FORWARD' },
  { file: path.join(audioDir, 'service', 'AudioControlsService.kt'), marker: 'setOngoing(true)' },
  { file: path.join(audioDir, 'service', 'AudioControlsService.kt'), marker: 'existingSession.setPlayer(sessionPlayer)' },
  { file: path.join(audioDir, 'service', 'AudioControlsService.kt'), marker: 'STABLE_SESSION_ID' },
  { file: path.join(audioDir, 'service', 'MetadataInjectingPlayer.kt'), marker: 'COMMAND_SEEK_TO_NEXT' },
  { file: path.join(audioDir, 'service', 'MetadataInjectingPlayer.kt'), marker: 'setDurationMs' },
  { file: path.join(audioDir, 'service', 'MetadataInjectingPlayer.kt'), marker: 'refreshMetadataAndTimeline' },
];
let ok = true;
for (const c of checks) {
  const present = fs.existsSync(c.file) && fs.readFileSync(c.file, 'utf8').includes(c.marker);
  console.log(`[patch-expo-audio] ${present ? 'OK' : 'MISSING'} ${path.basename(c.file)} (${c.marker})`);
  if (!present) ok = false;
}
if (!ok) {
  console.error('[patch-expo-audio] One or more expo-audio background patches failed to apply!');
  process.exit(1);
}
