package com.shorty.shortynative

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.widget.RemoteViews

/**
 * Now Playing AppWidget reading state persisted by ShortyNativeModule in SharedPreferences.
 * Deep-link buttons route directly through shorty://widget paths.
 */
class ShortyWidgetProvider : AppWidgetProvider() {
  override fun onUpdate(
    context: Context,
    appWidgetManager: AppWidgetManager,
    appWidgetIds: IntArray
  ) {
    for (widgetId in appWidgetIds) {
      updateWidget(context, appWidgetManager, widgetId)
    }
  }

  override fun onReceive(context: Context, intent: Intent) {
    super.onReceive(context, intent)
    if (intent.action == ACTION_UPDATE_WIDGET) {
      val manager = AppWidgetManager.getInstance(context)
      val component = ComponentName(context, ShortyWidgetProvider::class.java)
      val ids = manager.getAppWidgetIds(component)
      onUpdate(context, manager, ids)
    }
  }

  companion object {
    const val PREFS_NAME = "shorty_widget_prefs"
    const val ACTION_UPDATE_WIDGET = "com.shorty.shortynative.ACTION_UPDATE_WIDGET"

    const val KEY_TRACK_ID = "track_id"
    const val KEY_TITLE = "title"
    const val KEY_ARTIST = "artist"
    const val KEY_ALBUM = "album"
    const val KEY_ARTWORK_URI = "artwork_uri"
    const val KEY_IS_PLAYING = "is_playing"
    const val KEY_POSITION_MS = "position_ms"
    const val KEY_DURATION_MS = "duration_ms"
    const val KEY_ACCENT_HEX = "accent_hex"
    const val KEY_UPDATED_AT = "updated_at"

    fun requestUpdate(context: Context) {
      val intent = Intent(context, ShortyWidgetProvider::class.java).apply {
        action = ACTION_UPDATE_WIDGET
      }
      context.sendBroadcast(intent)
    }

    private fun buildDeepLinkPendingIntent(
      context: Context,
      uriString: String,
      requestCode: Int
    ): PendingIntent {
      val intent = Intent(Intent.ACTION_VIEW, Uri.parse(uriString)).apply {
        setPackage(context.packageName)
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
      }
      return PendingIntent.getActivity(
        context,
        requestCode,
        intent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      )
    }

    private fun updateWidget(
      context: Context,
      appWidgetManager: AppWidgetManager,
      appWidgetId: Int
    ) {
      val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      val title = prefs.getString(KEY_TITLE, "Not playing") ?: "Not playing"
      val artist = prefs.getString(KEY_ARTIST, "Shorty") ?: "Shorty"
      val isPlaying = prefs.getBoolean(KEY_IS_PLAYING, false)

      val views = RemoteViews(context.packageName, R.layout.shorty_widget_now_playing).apply {
        setTextViewText(R.id.shorty_widget_title, title)
        setTextViewText(R.id.shorty_widget_artist, artist)
        setTextViewText(R.id.shorty_widget_play_pause, if (isPlaying) "Pause" else "Play")

        setOnClickPendingIntent(
          R.id.shorty_widget_root,
          buildDeepLinkPendingIntent(context, "shorty://widget/open", 5001)
        )
        setOnClickPendingIntent(
          R.id.shorty_widget_prev,
          buildDeepLinkPendingIntent(context, "shorty://widget/prev", 5002)
        )
        setOnClickPendingIntent(
          R.id.shorty_widget_play_pause,
          buildDeepLinkPendingIntent(context, "shorty://widget/toggle", 5003)
        )
        setOnClickPendingIntent(
          R.id.shorty_widget_next,
          buildDeepLinkPendingIntent(context, "shorty://widget/next", 5004)
        )
      }

      appWidgetManager.updateAppWidget(appWidgetId, views)
    }
  }
}
