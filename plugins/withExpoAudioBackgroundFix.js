const fs = require('fs');
const path = require('path');
const { createRunOncePlugin, withDangerousMod } = require('expo/config-plugins');

const PLUGIN_NAME = 'with-expo-audio-background-fix';
const PLUGIN_VERSION = '2.2.0';

function patchFile(filePath, applyPatch) {
  if (!fs.existsSync(filePath)) {
    console.warn(`[withExpoAudioBackgroundFix] File not found: ${filePath}`);
    return false;
  }
  const original = fs.readFileSync(filePath, 'utf8');
  const next = applyPatch(original);
  if (next !== original) {
    fs.writeFileSync(filePath, next, 'utf8');
    return true;
  }
  return false;
}

function normalizeEol(text, src) {
  const eol = src.includes('\r\n') ? '\r\n' : '\n';
  return text.replace(/\r?\n/g, eol);
}

function replaceOnce(src, target, replacement, label) {
  const t = normalizeEol(target, src);
  const r = normalizeEol(replacement, src);
  if (src.includes(t)) {
    return src.replace(t, r);
  }
  console.warn(`[withExpoAudioBackgroundFix] Pattern not matched: ${label}`);
  return src;
}

const METADATA_INJECTING_PLAYER_KT = `package expo.modules.audio.service

import android.os.Handler
import android.os.Looper
import androidx.core.net.toUri
import androidx.media3.common.C
import androidx.media3.common.FlagSet
import androidx.media3.common.ForwardingPlayer
import androidx.media3.common.MediaMetadata
import androidx.media3.common.Player
import androidx.media3.common.Timeline
import androidx.media3.common.util.UnstableApi
import expo.modules.audio.Metadata
import java.util.IdentityHashMap

// MediaSession reads artwork and duration from Player.mediaMetadata/timeline, while expo-audio
// lock-screen metadata can change independently of the underlying MediaItem. This wrapper exposes
// track metadata, real duration/seekability, and Next/Previous commands without replacing ExoPlayer's item.
@UnstableApi
internal class MetadataInjectingPlayer(
  player: Player,
  private val supportsNext: () -> Boolean = { false },
  private val supportsPrevious: () -> Boolean = { false },
  private val onNext: (() -> Unit)? = null,
  private val onPrevious: (() -> Unit)? = null,
  private val isLiveStream: () -> Boolean = { false }
) : ForwardingPlayer(player) {
  private val handler = Handler(applicationLooper)
  private val listeners = IdentityHashMap<Player.Listener, Player.Listener>()
  private var injectedMetadata: Metadata? = null
  private var injectedDurationMs: Long = C.TIME_UNSET

  private fun effectiveDurationMs(): Long {
    val realDuration = super.getDuration()
    if (realDuration > 0L && realDuration != C.TIME_UNSET) {
      return realDuration
    }
    return if (injectedDurationMs > 0L && injectedDurationMs != C.TIME_UNSET) {
      injectedDurationMs
    } else {
      C.TIME_UNSET
    }
  }

  private fun hasKnownDuration(): Boolean {
    val dur = effectiveDurationMs()
    return dur > 0L && dur != C.TIME_UNSET
  }

  override fun addListener(listener: Player.Listener) {
    val forwardingListener = synchronized(listeners) {
      listeners.getOrPut(listener) { MetadataForwardingListener(listener) }
    }
    super.addListener(forwardingListener)
  }

  override fun removeListener(listener: Player.Listener) {
    val forwardingListener = synchronized(listeners) {
      listeners.remove(listener)
    }
    super.removeListener(forwardingListener ?: listener)
  }

  override fun getDuration(): Long = effectiveDurationMs()

  override fun isCurrentMediaItemLive(): Boolean {
    if (!isLiveStream() && hasKnownDuration()) {
      return false
    }
    return super.isCurrentMediaItemLive()
  }

  override fun isCurrentMediaItemSeekable(): Boolean {
    if (!isLiveStream() && hasKnownDuration()) {
      return true
    }
    return super.isCurrentMediaItemSeekable()
  }

  override fun isCurrentMediaItemDynamic(): Boolean {
    if (!isLiveStream() && hasKnownDuration()) {
      return false
    }
    return super.isCurrentMediaItemDynamic()
  }

  override fun getCurrentTimeline(): Timeline {
    val realTimeline = super.getCurrentTimeline()
    val duration = effectiveDurationMs()
    if (realTimeline.isEmpty || isLiveStream() || duration <= 0L || duration == C.TIME_UNSET) {
      return realTimeline
    }
    return object : Timeline() {
      override fun getWindowCount(): Int = realTimeline.windowCount
      override fun getPeriodCount(): Int = realTimeline.periodCount
      override fun getIndexOfPeriod(uid: Any): Int = realTimeline.getIndexOfPeriod(uid)
      override fun getUidOfPeriod(periodIndex: Int): Any = realTimeline.getUidOfPeriod(periodIndex)
      override fun getPeriod(periodIndex: Int, period: Period, setIds: Boolean): Period =
        realTimeline.getPeriod(periodIndex, period, setIds)

      override fun getWindow(windowIndex: Int, window: Window, defaultPositionProjectionUs: Long): Window {
        val w = realTimeline.getWindow(windowIndex, window, defaultPositionProjectionUs)
        w.durationUs = duration * 1000L
        w.isSeekable = true
        w.isDynamic = false
        return w
      }
    }
  }

  override fun isCommandAvailable(command: Int): Boolean {
    return when (command) {
      Player.COMMAND_SEEK_TO_NEXT,
      Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM -> supportsNext() || super.isCommandAvailable(command)
      Player.COMMAND_SEEK_TO_PREVIOUS,
      Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM -> supportsPrevious() || super.isCommandAvailable(command)
      Player.COMMAND_GET_TIMELINE,
      Player.COMMAND_GET_CURRENT_MEDIA_ITEM -> true
      Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM ->
        !isLiveStream() && (hasKnownDuration() || super.isCommandAvailable(command))
      else -> super.isCommandAvailable(command)
    }
  }

  override fun getAvailableCommands(): Player.Commands {
    val builder = super.getAvailableCommands().buildUpon()
      .add(Player.COMMAND_GET_TIMELINE)
      .add(Player.COMMAND_GET_CURRENT_MEDIA_ITEM)
    if (supportsNext()) {
      builder.add(Player.COMMAND_SEEK_TO_NEXT)
      builder.add(Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM)
    }
    if (supportsPrevious()) {
      builder.add(Player.COMMAND_SEEK_TO_PREVIOUS)
      builder.add(Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM)
    }
    if (isLiveStream()) {
      builder.remove(Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM)
    } else {
      builder.add(Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM)
    }
    return builder.build()
  }

  override fun hasNextMediaItem(): Boolean = supportsNext() || super.hasNextMediaItem()

  override fun hasPreviousMediaItem(): Boolean = supportsPrevious() || super.hasPreviousMediaItem()

  override fun seekToNext() {
    if (supportsNext() && onNext != null) {
      onNext.invoke()
    } else {
      super.seekToNext()
    }
  }

  override fun seekToNextMediaItem() {
    if (supportsNext() && onNext != null) {
      onNext.invoke()
    } else {
      super.seekToNextMediaItem()
    }
  }

  override fun seekToPrevious() {
    if (supportsPrevious() && onPrevious != null) {
      onPrevious.invoke()
    } else {
      super.seekToPrevious()
    }
  }

  override fun seekToPreviousMediaItem() {
    if (supportsPrevious() && onPrevious != null) {
      onPrevious.invoke()
    } else {
      super.seekToPreviousMediaItem()
    }
  }

  fun setDurationMs(durationMs: Long) {
    if (durationMs > 0L && durationMs != C.TIME_UNSET) {
      injectedDurationMs = durationMs
    }
  }

  override fun getMediaMetadata(): MediaMetadata {
    val metadata = injectedMetadata
    val duration = effectiveDurationMs()
    val builder = super.getMediaMetadata()
      .buildUpon()
      .setTitle(metadata?.title)
      .setArtist(metadata?.artist)
      .setAlbumTitle(metadata?.albumTitle)
      .setArtworkUri(metadata?.artworkUrl?.toString()?.toUri())
      .setArtworkData(null, null)
    if (duration > 0L && duration != C.TIME_UNSET) {
      builder.setDurationMs(duration)
    }
    return builder.build()
  }

  fun updateMetadata(metadata: Metadata?) {
    if (Looper.myLooper() != applicationLooper) {
      handler.post { updateMetadata(metadata) }
      return
    }

    injectedMetadata = metadata
    injectedDurationMs = C.TIME_UNSET
    refreshMetadataAndTimeline()
  }

  fun refreshMetadataAndTimeline() {
    if (Looper.myLooper() != applicationLooper) {
      handler.post { refreshMetadataAndTimeline() }
      return
    }

    val newMetadata = mediaMetadata
    val timeline = currentTimeline
    val commands = availableCommands
    val events = Player.Events(
      FlagSet.Builder()
        .add(Player.EVENT_MEDIA_METADATA_CHANGED)
        .add(Player.EVENT_TIMELINE_CHANGED)
        .add(Player.EVENT_AVAILABLE_COMMANDS_CHANGED)
        .build()
    )
    val currentListeners = synchronized(listeners) {
      listeners.keys.toList()
    }

    currentListeners.forEach {
      it.onMediaMetadataChanged(newMetadata)
      it.onTimelineChanged(timeline, Player.TIMELINE_CHANGE_REASON_SOURCE_UPDATE)
      it.onAvailableCommandsChanged(commands)
    }
    currentListeners.forEach {
      it.onEvents(this, events)
    }
  }

  private inner class MetadataForwardingListener(
    private val listener: Player.Listener
  ) : Player.Listener by listener {
    override fun onMediaMetadataChanged(mediaMetadata: MediaMetadata) {
      listener.onMediaMetadataChanged(this@MetadataInjectingPlayer.mediaMetadata)
    }

    override fun onTimelineChanged(timeline: Timeline, reason: Int) {
      listener.onTimelineChanged(this@MetadataInjectingPlayer.currentTimeline, reason)
    }

    override fun onAvailableCommandsChanged(availableCommands: Player.Commands) {
      listener.onAvailableCommandsChanged(this@MetadataInjectingPlayer.availableCommands)
    }

    override fun onEvents(player: Player, events: Player.Events) {
      listener.onEvents(this@MetadataInjectingPlayer, events)
    }
  }
}
`;

/**
 * Patches Expo SDK 58 \`expo-audio\` (Media3 1.9.1) Android sources so \`AudioControlsService\`
 * is the single rock-solid owner of background playback, foreground service survival,
 * lock-screen & notification media controls (Previous, Play/Pause, Next, Seekbar, Artwork),
 * and Bluetooth/AVRCP hardware media buttons on Android 12–16 (API 31–36).
 *
 * All patches are idempotent and support both clean unpatched SDK 58.0.12 and v2.0.0 already-patched trees.
 * Requires \`expo.autolinking.android.buildFromSource: ["expo-audio"]\` in \`package.json\` so Gradle
 * compiles these patched sources instead of using the prebuilt AAR in \`local-maven-repo\`.
 */
function applyExpoAudioPatches(projectRoot) {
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
  const serviceDir = path.join(audioDir, 'service');

  // 1. AudioModule.kt — ensure USAGE_MEDIA on AudioFocusRequest (already present in SDK 58.0.12)
  patchFile(path.join(audioDir, 'AudioModule.kt'), (src) => {
    if (src.includes('.setUsage(AudioAttributes.USAGE_MEDIA)')) {
      return src;
    }
    return replaceOnce(
      src,
      `AudioAttributes.Builder()
            .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)`,
      `AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_MEDIA)
            .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)`,
      'AudioModule.kt USAGE_MEDIA'
    );
  });

  // 2. AudioPlayer.kt — USAGE_MEDIA + WAKE_MODE_NETWORK + supportsNext/Previous + playbackMediaAction + safe unregister
  patchFile(path.join(audioDir, 'AudioPlayer.kt'), (src) => {
    let next = src;

    if (!next.includes('.setWakeMode(C.WAKE_MODE_NETWORK)')) {
      next = replaceOnce(
        next,
        '.setAudioAttributes(AudioAttributes.DEFAULT, false)',
        `.setAudioAttributes(
      AudioAttributes.Builder()
        .setUsage(C.USAGE_MEDIA)
        .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
        .build(),
      false
    )
    .setWakeMode(C.WAKE_MODE_NETWORK)
    .setHandleAudioBecomingNoisy(true)`,
        'AudioPlayer.kt AudioAttributes/WakeMode'
      );
    }

    if (!next.includes('import kotlinx.coroutines.launch')) {
      next = replaceOnce(
        next,
        'import java.lang.ref.WeakReference',
        `import kotlinx.coroutines.launch
import java.lang.ref.WeakReference`,
        'AudioPlayer.kt coroutines.launch import'
      );
    }

    if (!next.includes('fun emitPlaybackMediaAction(')) {
      next = replaceOnce(
        next,
        `  override val isLive: Boolean
    get() = ref.isCurrentMediaItemLive`,
        `  override val isLive: Boolean
    get() = ref.isCurrentMediaItemLive

  override val supportsNextTrack: Boolean
    get() = lockScreenOptions?.showNextTrack ?: true

  override val supportsPreviousTrack: Boolean
    get() = lockScreenOptions?.showPreviousTrack ?: true

  override fun nextTrack() {
    emitPlaybackMediaAction("next")
  }

  override fun previousTrack() {
    emitPlaybackMediaAction("previous")
  }

  fun emitPlaybackMediaAction(action: String) {
    appContext?.mainQueue?.launch {
      emit("playbackMediaAction", mapOf("action" to action))
    }
  }`,
        'AudioPlayer.kt next/previous lockscreen overrides'
      );
    }

    if (!next.includes('import androidx.media3.datasource.HttpDataSource')) {
      next = replaceOnce(
        next,
        'import androidx.media3.common.PlaybackException',
        `import androidx.media3.common.PlaybackException
import androidx.media3.datasource.HttpDataSource`,
        'AudioPlayer.kt HttpDataSource import'
      );
    }

    if (!next.includes('error.errorCodeName')) {
      next = replaceOnce(
        next,
        `  override fun onPlayerError(error: PlaybackException) {
    sendStatusUpdate(
      mapOf(
        "error" to error.message
      )
    )
  }`,
        `  override fun onPlayerError(error: PlaybackException) {
    val cause = error.cause
    val httpStatus = if (cause is HttpDataSource.InvalidResponseCodeException) cause.responseCode else null
    val causeSummary = cause?.let { "\${it.javaClass.simpleName}: \${it.message ?: ""}" }
    sendStatusUpdate(
      mapOf(
        "error" to (error.message ?: error.errorCodeName),
        "errorCode" to error.errorCodeName,
        "errorHttpStatus" to httpStatus,
        "errorCause" to causeSummary
      )
    )
  }`,
        'AudioPlayer.kt onPlayerError details'
      );
    }

    if (next.includes('service?.unregisterPlayable()')) {
      next = next.replace(
        /service\?\.unregisterPlayable\(\)/g,
        'service?.unregisterPlayable(this)'
      );
    }

    return next;
  });

  // 3. LockScreenPlayable.kt — pass `this` to unregisterPlayable so inactive players never clear active controls
  patchFile(path.join(audioDir, 'LockScreenPlayable.kt'), (src) => {
    if (!src.includes('service?.unregisterPlayable()')) {
      return src;
    }
    return src.replace(
      /service\?\.unregisterPlayable\(\)/g,
      'service?.unregisterPlayable(this)'
    );
  });

  // 4. BaseServiceConnection.kt — guard startService against Android 12+ background start restrictions
  patchFile(path.join(serviceDir, 'BaseServiceConnection.kt'), (src) => {
    if (src.includes('startService deferred to bindService')) {
      return src;
    }
    return replaceOnce(
      src,
      `        startService(intent)`,
      `        try {
          startService(intent)
        } catch (e: Exception) {
          Log.w(TAG, "startService deferred to bindService: \${e.message}")
        }`,
      'BaseServiceConnection.kt startService try/catch'
    );
  });

  // 5. MetadataInjectingPlayer.kt — write full idempotent v2.1.0 implementation exposing
  //    real duration/seekability/timeline and Next/Previous commands for Android 12–16 SystemUI & AVRCP
  patchFile(path.join(serviceDir, 'MetadataInjectingPlayer.kt'), (src) => {
    const desired = normalizeEol(METADATA_INJECTING_PLAYER_KT, src);
    return src === desired ? src : desired;
  });

  // 6. AudioControlsService.kt — stable notification ID, public lockscreen visibility, always attach
  //    Prev/Play-Pause/Next actions + setMediaButtonPreferences, real duration/timeline refresh on STATE_READY,
  //    keep foreground + setOngoing(true) while paused, keep active session onTaskRemoved, safe swap & artwork loader
  patchFile(path.join(serviceDir, 'AudioControlsService.kt'), (src) => {
    let next = src;

    if (!next.includes('import androidx.media3.common.C')) {
      next = replaceOnce(
        next,
        'import androidx.media3.common.ForwardingPlayer',
        `import androidx.media3.common.C
import androidx.media3.common.ForwardingPlayer`,
        'AudioControlsService.kt C import'
      );
    }

    if (!next.includes('import java.net.HttpURLConnection')) {
      next = replaceOnce(
        next,
        'import java.net.URL',
        `import java.net.HttpURLConnection
import java.net.URL`,
        'AudioControlsService.kt HttpURLConnection import'
      );
    }

    if (!next.includes('private const val NOTIFICATION_ID = 48202')) {
      next = replaceOnce(
        next,
        `  private val notificationId: Int
    get() = currentPlayable?.hashCode() ?: CHANNEL_ID.hashCode()`,
        `  private val notificationId: Int
    get() = NOTIFICATION_ID`,
        'AudioControlsService.kt stable notificationId'
      );

      next = replaceOnce(
        next,
        `    private const val CHANNEL_ID = "expo_audio_channel"`,
        `    private const val CHANNEL_ID = "expo_audio_channel"
    private const val NOTIFICATION_ID = 48202`,
        'AudioControlsService.kt NOTIFICATION_ID constant'
      );
    }

    if (!next.includes('"Now Playing"')) {
      next = replaceOnce(
        next,
        `        notificationManager.createNotificationChannel(
          NotificationChannel(
            CHANNEL_ID,
            CHANNEL_ID,
            NotificationManager.IMPORTANCE_LOW
          )
        )`,
        `        notificationManager.createNotificationChannel(
          NotificationChannel(
            CHANNEL_ID,
            "Now Playing",
            NotificationManager.IMPORTANCE_LOW
          ).apply {
            description = "Playback controls for Shorty"
            setShowBadge(false)
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC
          }
        )`,
        'AudioControlsService.kt notification channel'
      );
    }

    // Issue #4: keep setOngoing(true) while a track is loaded (including paused state)
    if (!next.includes('builder.setOngoing(true)')) {
      if (next.includes('.setOngoing(session.player.isPlaying)')) {
        next = replaceOnce(
          next,
          `      .setOngoing(session.player.isPlaying)
      .setOnlyAlertOnce(true)
      .setShowWhen(false)
      .setAutoCancel(false)
      .setCategory(NotificationCompat.CATEGORY_TRANSPORT)`,
          `      .setOnlyAlertOnce(true)
      .setShowWhen(false)
      .setAutoCancel(false)
      .setCategory(NotificationCompat.CATEGORY_TRANSPORT)

    val hasActiveTrack = currentPlayable != null && currentMetadata != null
    if (hasActiveTrack) {
      builder.setOngoing(true)
    } else {
      builder.setOngoing(false)
    }`,
          'AudioControlsService.kt buildNotification setOngoing(true) upgrade'
        );
      } else {
        next = replaceOnce(
          next,
          `      .setContentIntent(buildContentIntent())
      .setAutoCancel(false)
      .setCategory(NotificationCompat.CATEGORY_TRANSPORT)

    val style = MediaStyleNotificationHelper.MediaStyle(session)

    // Older Android system UI expects explicit notification actions for transport controls.
    if (Build.VERSION.SDK_INT <= Build.VERSION_CODES.S_V2) {`,
          `      .setContentIntent(buildContentIntent())
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setOnlyAlertOnce(true)
      .setShowWhen(false)
      .setAutoCancel(false)
      .setCategory(NotificationCompat.CATEGORY_TRANSPORT)

    val hasActiveTrack = currentPlayable != null && currentMetadata != null
    if (hasActiveTrack) {
      builder.setOngoing(true)
    } else {
      builder.setOngoing(false)
    }

    val style = MediaStyleNotificationHelper.MediaStyle(session)

    // Attach explicit transport actions on all API levels for OEM ROMs and pre-33 system UI.
    run {`,
          'AudioControlsService.kt buildNotification clean'
        );
      }
    }

    // Issue #4: keep foreground service active while a track is loaded (even paused)
    const fgOldClean = `    if (startInForeground) {
      try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
          startForeground(
            notificationId,
            notification,
            ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
          )
        } else {
          startForeground(notificationId, notification)
        }
      } catch (e: Exception) {
        appContext?.jsLogger?.error(
          getPlaybackServiceErrorMessage("Failed to start the expo-audio foreground service for lock screen controls"),
          e
        )
      }
    } else {
      notificationManager.notify(notificationId, notification)
    }`;
    const fgOldV20 = `    if (startInForeground || currentPlayable?.player?.isPlaying == true) {`;
    const fgNewCond = `    val keepForeground = startInForeground || (currentPlayable != null && currentMetadata != null)
    if (keepForeground) {`;

    if (!next.includes('val keepForeground = startInForeground || (currentPlayable != null && currentMetadata != null)')) {
      if (next.includes(fgOldV20)) {
        next = replaceOnce(
          next,
          fgOldV20,
          fgNewCond,
          'AudioControlsService.kt keepForeground upgrade'
        );
      } else {
        next = replaceOnce(
          next,
          fgOldClean,
          `    val keepForeground = startInForeground || (currentPlayable != null && currentMetadata != null)
    if (keepForeground) {
      try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
          startForeground(
            notificationId,
            notification,
            ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
          )
        } else {
          startForeground(notificationId, notification)
        }
      } catch (e: Exception) {
        appContext?.jsLogger?.error(
          getPlaybackServiceErrorMessage("Failed to start the expo-audio foreground service for lock screen controls"),
          e
        )
        notificationManager.notify(notificationId, notification)
      }
    } else {
      notificationManager.notify(notificationId, notification)
    }`,
          'AudioControlsService.kt postOrStartForegroundNotificationNow clean'
        );
      }
    }

    // Issue #3: ensure COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM is enabled when !isLive
    if (!next.includes('commands.add(Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM)')) {
      next = replaceOnce(
        next,
        `        if (isLive) {
          commands.remove(Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM)
        }`,
        `        if (isLive) {
          commands.remove(Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM)
        } else {
          commands.add(Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM)
        }`,
        'AudioControlsService.kt resolveSessionPlayer seek command'
      );
    }

    // Ensure buildMetadataInjectingPlayer passes isLiveStream
    if (!next.includes('buildMetadataInjectingPlayer(')) {
      next = replaceOnce(
        next,
        `  private fun setActivePlayableInternal(
    playable: LockScreenPlayable?,
    metadata: Metadata? = null,
    options: AudioLockScreenOptions? = null
  ) {
    removePlayerListener()
    currentPlayable?.isActiveForLockScreen = false
    hideNotification()

    currentPlayable = playable
    currentMetadata = metadata
    currentOptions = options

    updateArtwork(metadata, postUpdate = false)
    playable?.isActiveForLockScreen = true

    if (playable != null) {
      mediaSession?.release()
      sessionMetadataPlayer = null

      appContext?.mainQueue?.launch {
        val context = appContext?.reactContext ?: return@launch
        val sessionPlayer = MetadataInjectingPlayer(resolveSessionPlayer(playable, options)).apply {
          updateMetadata(metadata)
        }
        // Distinguish this lock-screen session from the basic session built in
        // \`buildBasicMediaSession\` (and from sessions for other players); two
        // MediaSession instances with the empty default ID throw on construction.
        val session = MediaSession.Builder(context, sessionPlayer)
          .setId("ExpoAudioLockScreenSession_\${playable.player.hashCode()}")
          .setCallback(AudioMediaSessionCallback(this@AudioControlsService))
          .build()

        // Replace the basic media session with a session connected to our playback service.
        playable.mediaSession.release()
        playable.mediaSession = session

        addSession(session)
        mediaSession = session
        sessionMetadataPlayer = sessionPlayer

        updateSessionCustomLayout(playable.player.isPlaying)

        postOrStartForegroundNotification(startInForeground = true)

        addPlayerListener(playable)

        // Initial update now that session exists
        postOrStartForegroundNotification(startInForeground = false)
      }
    } else {
      clearSessionInternal()
    }
  }`,
        `  private fun buildMetadataInjectingPlayer(
    playable: LockScreenPlayable,
    options: AudioLockScreenOptions?
  ): MetadataInjectingPlayer = MetadataInjectingPlayer(
    resolveSessionPlayer(playable, options),
    supportsNext = { playable.supportsNextTrack },
    supportsPrevious = { playable.supportsPreviousTrack },
    onNext = { playable.nextTrack() },
    onPrevious = { playable.previousTrack() },
    isLiveStream = { options?.isLiveStream ?: playable.isLive }
  ).apply {
    val dur = playable.player.duration
    if (dur > 0L && dur != C.TIME_UNSET) {
      setDurationMs(dur)
    }
  }

  private fun setActivePlayableInternal(
    playable: LockScreenPlayable?,
    metadata: Metadata? = null,
    options: AudioLockScreenOptions? = null
  ) {
    removePlayerListener()
    if (currentPlayable !== playable) {
      currentPlayable?.isActiveForLockScreen = false
    }
    if (playable == null) {
      hideNotification()
      clearSessionInternal()
      return
    }

    currentPlayable = playable
    currentMetadata = metadata
    currentOptions = options

    updateArtwork(metadata, postUpdate = false)
    playable.isActiveForLockScreen = true

    appContext?.mainQueue?.launch {
      val context = appContext?.reactContext ?: return@launch
      if (currentPlayable !== playable) {
        return@launch
      }
      val existingSession = mediaSession
      val sessionPlayer = buildMetadataInjectingPlayer(playable, options).apply {
        updateMetadata(metadata)
      }
      val session = if (existingSession != null) {
        // Keep the exact same MediaSession instance and SessionToken alive across player swaps.
        // Android 16 SystemUI tears down the expanded lock-screen card if the bound token is released.
        existingSession.setPlayer(sessionPlayer)
        existingSession
      } else {
        val created = MediaSession.Builder(context, sessionPlayer)
          .setId(STABLE_SESSION_ID)
          .setCallback(AudioMediaSessionCallback(this@AudioControlsService))
          .build()
        addSession(created)
        mediaSession = created
        created
      }

      sessionMetadataPlayer = sessionPlayer

      val dur = playable.player.duration
      if (dur > 0L && dur != C.TIME_UNSET) {
        sessionPlayer.setDurationMs(dur)
      }
      sessionPlayer.refreshMetadataAndTimeline()
      updateSessionCustomLayout(playable.player.isPlaying)
      postOrStartForegroundNotification(startInForeground = true)
      addPlayerListener(playable)
    }
  }`,
        'AudioControlsService.kt setActivePlayableInternal clean'
      );
    } else if (!next.includes('isLiveStream = { options?.isLiveStream ?: playable.isLive }')) {
      next = replaceOnce(
        next,
        `  private fun buildMetadataInjectingPlayer(
    playable: LockScreenPlayable,
    options: AudioLockScreenOptions?
  ): MetadataInjectingPlayer = MetadataInjectingPlayer(
    resolveSessionPlayer(playable, options),
    supportsNext = { playable.supportsNextTrack },
    supportsPrevious = { playable.supportsPreviousTrack },
    onNext = { playable.nextTrack() },
    onPrevious = { playable.previousTrack() }
  )`,
        `  private fun buildMetadataInjectingPlayer(
    playable: LockScreenPlayable,
    options: AudioLockScreenOptions?
  ): MetadataInjectingPlayer = MetadataInjectingPlayer(
    resolveSessionPlayer(playable, options),
    supportsNext = { playable.supportsNextTrack },
    supportsPrevious = { playable.supportsPreviousTrack },
    onNext = { playable.nextTrack() },
    onPrevious = { playable.previousTrack() },
    isLiveStream = { options?.isLiveStream ?: playable.isLive }
  ).apply {
    val dur = playable.player.duration
    if (dur > 0L && dur != C.TIME_UNSET) {
      setDurationMs(dur)
    }
  }`,
        'AudioControlsService.kt buildMetadataInjectingPlayer upgrade'
      );
    }

    // Android 16: upgrade existing setActivePlayableInternal to keep one stable MediaSession instance & token
    if (!next.includes('existingSession.setPlayer(sessionPlayer)')) {
      next = replaceOnce(
        next,
        `      val previousSession = mediaSession
      val oldPlayableSession = playable.mediaSession
      val sessionPlayer = buildMetadataInjectingPlayer(playable, options).apply {
        updateMetadata(metadata)
      }
      val newSessionId = "ExpoAudioLockScreenSession_\${playable.player.hashCode()}"
      if (previousSession != null && previousSession.id == newSessionId) {
        try {
          removeSession(previousSession)
        } catch (_: Exception) {}
        try {
          previousSession.release()
        } catch (_: Exception) {}
      }
      val session = MediaSession.Builder(context, sessionPlayer)
        .setId(newSessionId)
        .setCallback(AudioMediaSessionCallback(this@AudioControlsService))
        .build()

      playable.mediaSession = session
      addSession(session)
      mediaSession = session
      sessionMetadataPlayer = sessionPlayer

      if (previousSession != null && previousSession !== session && previousSession.id != newSessionId) {
        try {
          removeSession(previousSession)
        } catch (_: Exception) {}
        try {
          previousSession.release()
        } catch (_: Exception) {}
      }
      if (oldPlayableSession !== previousSession && oldPlayableSession !== session) {
        try {
          oldPlayableSession.release()
        } catch (_: Exception) {}
      }

      updateSessionCustomLayout(playable.player.isPlaying)
      postOrStartForegroundNotification(startInForeground = true)
      addPlayerListener(playable)`,
        `      val existingSession = mediaSession
      val sessionPlayer = buildMetadataInjectingPlayer(playable, options).apply {
        updateMetadata(metadata)
      }
      val session = if (existingSession != null) {
        // Keep the exact same MediaSession instance and SessionToken alive across player swaps.
        // Android 16 SystemUI tears down the expanded lock-screen card if the bound token is released.
        existingSession.setPlayer(sessionPlayer)
        existingSession
      } else {
        val created = MediaSession.Builder(context, sessionPlayer)
          .setId(STABLE_SESSION_ID)
          .setCallback(AudioMediaSessionCallback(this@AudioControlsService))
          .build()
        addSession(created)
        mediaSession = created
        created
      }

      sessionMetadataPlayer = sessionPlayer

      val dur = playable.player.duration
      if (dur > 0L && dur != C.TIME_UNSET) {
        sessionPlayer.setDurationMs(dur)
      }
      sessionPlayer.refreshMetadataAndTimeline()
      updateSessionCustomLayout(playable.player.isPlaying)
      postOrStartForegroundNotification(startInForeground = true)
      addPlayerListener(playable)`,
        'AudioControlsService.kt stable MediaSession reuse via setPlayer'
      );
    }

    if (!next.includes('private const val STABLE_SESSION_ID =')) {
      next = replaceOnce(
        next,
        `    private const val CHANNEL_ID = "expo_audio_channel"`,
        `    private const val CHANNEL_ID = "expo_audio_channel"
    private const val STABLE_SESSION_ID = "ExpoAudioLockScreenSession"`,
        'AudioControlsService.kt STABLE_SESSION_ID constant'
      );
    }

    // AudioControlsService owns the shared lock-screen MediaSession exclusively; never touch playable.mediaSession.
    if (next.includes('    playable?.assignBasicMediaSession()\n    currentPlayable = null') ||
        next.includes('    playable?.assignBasicMediaSession()\r\n    currentPlayable = null')) {
      next = replaceOnce(
        next,
        `    clearArtwork()
    playable?.assignBasicMediaSession()
    currentPlayable = null`,
        `    clearArtwork()
    currentPlayable = null`,
        'AudioControlsService.kt clearSessionInternal skip assignBasicMediaSession'
      );
    }

    if (!next.includes('removeSession(it)')) {
      next = replaceOnce(
        next,
        `    mediaSession?.release()
    mediaSession = null
    sessionMetadataPlayer = null`,
        `    mediaSession?.let {
      try {
        removeSession(it)
      } catch (_: Exception) {}
      try {
        it.release()
      } catch (_: Exception) {}
    }
    mediaSession = null
    sessionMetadataPlayer = null`,
        'AudioControlsService.kt clearSessionInternal'
      );
    }

    if (!next.includes('fun unregisterPlayable(playable: LockScreenPlayable? = null)')) {
      next = replaceOnce(
        next,
        `  fun setPlayableOptions(
    playable: LockScreenPlayable,
    metadata: Metadata?,
    options: AudioLockScreenOptions?
  ) {
    if (playable == currentPlayable) {
      currentMetadata = metadata
      currentOptions = options
      updateArtwork(metadata, postUpdate = false)

      mediaSession?.release()
      sessionMetadataPlayer = null
      appContext?.mainQueue?.launch {
        val context = appContext?.reactContext ?: return@launch
        val sessionPlayer = MetadataInjectingPlayer(resolveSessionPlayer(playable, options)).apply {
          updateMetadata(metadata)
        }
        val session = MediaSession.Builder(context, sessionPlayer)
          .setId("ExpoAudioLockScreenSession_\${playable.player.hashCode()}")
          .setCallback(AudioMediaSessionCallback(this@AudioControlsService))
          .build()

        playable.mediaSession.release()
        playable.mediaSession = session

        addSession(session)
        mediaSession = session
        sessionMetadataPlayer = sessionPlayer

        updateSessionCustomLayout(playable.player.isPlaying)
        postOrStartForegroundNotification(startInForeground = false)
      }
    } else {
      setActivePlayableInternal(playable, metadata, options)
    }
  }

  fun unregisterPlayable() {
    clearSessionInternal()
  }`,
        `  fun setPlayableOptions(
    playable: LockScreenPlayable,
    metadata: Metadata?,
    options: AudioLockScreenOptions?
  ) {
    if (playable == currentPlayable) {
      currentMetadata = metadata
      currentOptions = options
      updateArtwork(metadata, postUpdate = false)

      val existingSession = mediaSession
      val existingMetadataPlayer = sessionMetadataPlayer
      if (existingSession != null && existingMetadataPlayer != null) {
        appContext?.mainQueue?.launch {
          if (currentPlayable !== playable) {
            return@launch
          }
          val dur = playable.player.duration
          if (dur > 0L && dur != C.TIME_UNSET) {
            existingMetadataPlayer.setDurationMs(dur)
          }
          existingMetadataPlayer.updateMetadata(metadata)
          updateSessionCustomLayout(playable.player.isPlaying)
          if (playbackListener == null) {
            addPlayerListener(playable)
          }
          postOrStartForegroundNotification(startInForeground = true)
        }
      } else {
        setActivePlayableInternal(playable, metadata, options)
      }
    } else {
      setActivePlayableInternal(playable, metadata, options)
    }
  }

  fun unregisterPlayable(playable: LockScreenPlayable? = null) {
    if (playable != null && playable != currentPlayable) {
      return
    }
    clearSessionInternal()
  }`,
        'AudioControlsService.kt setPlayableOptions/unregisterPlayable clean'
      );
    } else if (!next.includes('existingMetadataPlayer.setDurationMs(dur)')) {
      next = replaceOnce(
        next,
        `          existingMetadataPlayer.updateMetadata(metadata)
          updateSessionCustomLayout(playable.player.isPlaying)
          if (playbackListener == null) {
            addPlayerListener(playable)
          }
          postOrStartForegroundNotification(startInForeground = playable.player.isPlaying)`,
        `          val dur = playable.player.duration
          if (dur > 0L && dur != C.TIME_UNSET) {
            existingMetadataPlayer.setDurationMs(dur)
          }
          existingMetadataPlayer.updateMetadata(metadata)
          updateSessionCustomLayout(playable.player.isPlaying)
          if (playbackListener == null) {
            addPlayerListener(playable)
          }
          postOrStartForegroundNotification(startInForeground = true)`,
        'AudioControlsService.kt setPlayableOptions duration/foreground upgrade'
      );
    }

    if (!next.includes('HttpURLConnection')) {
      next = replaceOnce(
        next,
        `      artworkLoadJob = scope.launch {
        try {
          val bitmap = url.openConnection().getInputStream().use {
            BitmapFactory.decodeStream(it)
          }

          if (isActive) {
            callback(bitmap)
          }
        } catch (e: Exception) {
          if (isActive) {
            callback(null)
          }
        }
      }`,
        `      artworkLoadJob = scope.launch {
        try {
          val bytes = if (url.protocol == "http" || url.protocol == "https") {
            val conn = (url.openConnection() as HttpURLConnection).apply {
              connectTimeout = 5000
              readTimeout = 5000
              instanceFollowRedirects = true
              doInput = true
            }
            try {
              conn.connect()
              conn.inputStream.use { it.readBytes() }
            } finally {
              conn.disconnect()
            }
          } else {
            url.openStream().use { it.readBytes() }
          }
          val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
          BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
          var sampleSize = 1
          val maxDim = maxOf(bounds.outWidth, bounds.outHeight)
          while (maxDim / sampleSize > 512) {
            sampleSize *= 2
          }
          val decodeOpts = BitmapFactory.Options().apply { inSampleSize = sampleSize }
          val bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, decodeOpts)

          if (isActive) {
            callback(bitmap)
          }
        } catch (e: Exception) {
          if (isActive) {
            callback(null)
          }
        }
      }`,
        'AudioControlsService.kt loadArtworkFromUrl'
      );
    }

    // Issue #4: preserve active foreground session on recents swipe
    if (!next.includes('override fun onTaskRemoved(rootIntent: Intent?)')) {
      next = replaceOnce(
        next,
        `  override fun onDestroy() {`,
        `  override fun onTaskRemoved(rootIntent: Intent?) {
    if (currentPlayable != null && (currentPlayable?.player?.playWhenReady == true || currentMetadata != null)) {
      return
    }
    super.onTaskRemoved(rootIntent)
  }

  override fun onDestroy() {`,
        'AudioControlsService.kt onTaskRemoved'
      );
    } else if (next.includes('if (currentPlayable?.player?.isPlaying == true) {')) {
      next = replaceOnce(
        next,
        `  override fun onTaskRemoved(rootIntent: Intent?) {
    if (currentPlayable?.player?.isPlaying == true) {
      return
    }
    super.onTaskRemoved(rootIntent)
  }`,
        `  override fun onTaskRemoved(rootIntent: Intent?) {
    if (currentPlayable != null && (currentPlayable?.player?.playWhenReady == true || currentMetadata != null)) {
      return
    }
    super.onTaskRemoved(rootIntent)
  }`,
        'AudioControlsService.kt onTaskRemoved upgrade'
      );
    }

    // Android 12–16: promote notification action PendingIntents via getForegroundService
    if (!next.includes('PendingIntent.getForegroundService(')) {
      next = replaceOnce(
        next,
        `  private fun buildActionPendingIntent(action: String): PendingIntent {
    val intent = Intent(this, AudioControlsService::class.java).setAction(action)
    return PendingIntent.getService(
      this,
      action.hashCode(),
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
  }`,
        `  private fun buildActionPendingIntent(action: String): PendingIntent {
    val intent = Intent(this, AudioControlsService::class.java).setAction(action)
    val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      PendingIntent.getForegroundService(this, action.hashCode(), intent, flags)
    } else {
      PendingIntent.getService(this, action.hashCode(), intent, flags)
    }
  }`,
        'AudioControlsService.kt buildActionPendingIntent getForegroundService'
      );
    }

    // Issue #3 + #4: keep foreground while paused & refresh real duration/timeline on STATE_READY
    if (!next.includes('sessionMetadataPlayer?.refreshMetadataAndTimeline()')) {
      if (next.includes(`      override fun onIsPlayingChanged(isPlaying: Boolean) {
        updateSessionCustomLayout(isPlaying)
        postOrStartForegroundNotification(startInForeground = isPlaying)
      }

      override fun onPlaybackStateChanged(playbackState: Int) {
        postOrStartForegroundNotification(startInForeground = false)
      }`)) {
        next = replaceOnce(
          next,
          `      override fun onIsPlayingChanged(isPlaying: Boolean) {
        updateSessionCustomLayout(isPlaying)
        postOrStartForegroundNotification(startInForeground = isPlaying)
      }

      override fun onPlaybackStateChanged(playbackState: Int) {
        postOrStartForegroundNotification(startInForeground = false)
      }`,
          `      override fun onIsPlayingChanged(isPlaying: Boolean) {
        updateSessionCustomLayout(isPlaying)
        val hasTrack = currentPlayable != null && currentMetadata != null
        postOrStartForegroundNotification(startInForeground = hasTrack)
      }

      override fun onPlaybackStateChanged(playbackState: Int) {
        if (playbackState == Player.STATE_READY) {
          val dur = playable.player.duration
          if (dur > 0L && dur != C.TIME_UNSET) {
            sessionMetadataPlayer?.setDurationMs(dur)
          }
          sessionMetadataPlayer?.refreshMetadataAndTimeline()
        }
        val hasTrack = currentPlayable != null && currentMetadata != null
        postOrStartForegroundNotification(startInForeground = hasTrack)
      }`,
          'AudioControlsService.kt listener upgrade'
        );
      } else {
        next = replaceOnce(
          next,
          `      override fun onIsPlayingChanged(isPlaying: Boolean) {
        updateSessionCustomLayout(isPlaying)
        postOrStartForegroundNotification(startInForeground = false)
      }

      override fun onPlaybackStateChanged(playbackState: Int) {
        postOrStartForegroundNotification(startInForeground = false)
      }`,
          `      override fun onIsPlayingChanged(isPlaying: Boolean) {
        updateSessionCustomLayout(isPlaying)
        val hasTrack = currentPlayable != null && currentMetadata != null
        postOrStartForegroundNotification(startInForeground = hasTrack)
      }

      override fun onPlaybackStateChanged(playbackState: Int) {
        if (playbackState == Player.STATE_READY) {
          val dur = playable.player.duration
          if (dur > 0L && dur != C.TIME_UNSET) {
            sessionMetadataPlayer?.setDurationMs(dur)
          }
          sessionMetadataPlayer?.refreshMetadataAndTimeline()
        }
        val hasTrack = currentPlayable != null && currentMetadata != null
        postOrStartForegroundNotification(startInForeground = hasTrack)
      }`,
          'AudioControlsService.kt listener clean'
        );
      }
    }

    return next;
  });
}

const withExpoAudioBackgroundFix = (config) => {
  return withDangerousMod(config, [
    'android',
    (modConfig) => {
      applyExpoAudioPatches(modConfig.modRequest.projectRoot);
      return modConfig;
    },
  ]);
};

module.exports = createRunOncePlugin(
  withExpoAudioBackgroundFix,
  PLUGIN_NAME,
  PLUGIN_VERSION
);
module.exports.applyExpoAudioPatches = applyExpoAudioPatches;
