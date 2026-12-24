package com.shorty.shortynative

import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.IBinder

/**
 * Legacy custom media notification service retained only for binary/API compatibility with
 * [ShortyNativeModule]. Android media playback foreground lifecycle, MediaSession, lock-screen
 * controls, notification shade card, and Bluetooth/AVRCP routing are now owned exclusively by
 * expo-audio's Media3 [expo.modules.audio.service.AudioControlsService] so there are never
 * duplicate notifications or competing media sessions.
 */
class ShortyMediaPlaybackService : Service() {
  override fun onCreate() {
    super.onCreate()
    cancelLegacyNotification(this)
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    cancelLegacyNotification(this)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
      stopForeground(STOP_FOREGROUND_REMOVE)
    } else {
      @Suppress("DEPRECATION")
      stopForeground(true)
    }
    stopSelf()
    return START_NOT_STICKY
  }

  companion object {
    const val CHANNEL_ID = "shorty_playback_controls"
    const val NOTIFICATION_ID = 48201

    @Volatile
    var remoteCommandListener: ((action: String, positionMs: Long) -> Unit)? = null

    private fun cancelLegacyNotification(context: Context) {
      try {
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
        manager?.cancel(NOTIFICATION_ID)
      } catch (_: Exception) {
      }
    }

    /**
     * Intentionally a no-op: expo-audio's Media3 AudioControlsService owns the active
     * foreground notification and MediaSession.
     */
    @Suppress("UNUSED_PARAMETER")
    fun update(
      context: Context,
      title: String,
      artist: String,
      album: String?,
      artworkUrl: String?,
      isPlaying: Boolean,
      positionMs: Long,
      durationMs: Long
    ) {
      cancelLegacyNotification(context)
    }

    fun clear(context: Context) {
      cancelLegacyNotification(context)
    }
  }
}
