package com.shorty.shortynative

import android.app.PendingIntent
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService

/**
 * Quick Settings tile launching Shorty directly into song recognition (Shazam)
 * via the `shorty://tile/recognize` deep link registered by `withShortyAndroidFeatures`.
 */
class MusicRecognitionTileService : TileService() {
  override fun onStartListening() {
    super.onStartListening()
    updateTileState()
  }

  override fun onClick() {
    super.onClick()

    val launchIntent = Intent(Intent.ACTION_VIEW, Uri.parse(DEEP_LINK_URI)).apply {
      setPackage(packageName)
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    }

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      val pendingIntent = PendingIntent.getActivity(
        this,
        REQUEST_CODE,
        launchIntent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      )
      startActivityAndCollapse(pendingIntent)
    } else {
      @Suppress("DEPRECATION")
      startActivityAndCollapse(launchIntent)
    }
  }

  private fun updateTileState() {
    qsTile?.apply {
      state = Tile.STATE_INACTIVE
      label = "Recognize"
      updateTile()
    }
  }

  companion object {
    const val DEEP_LINK_URI = "shorty://tile/recognize"
    private const val REQUEST_CODE = 4102
  }
}
