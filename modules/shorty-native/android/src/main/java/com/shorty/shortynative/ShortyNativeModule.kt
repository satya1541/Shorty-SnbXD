package com.shorty.shortynative

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.media.AudioAttributes
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioMixerAttributes
import android.media.AudioRecord
import android.media.MediaRecorder
import android.media.audiofx.BassBoost
import android.media.audiofx.Equalizer
import android.media.audiofx.LoudnessEnhancer
import android.media.audiofx.PresetReverb
import android.media.audiofx.Virtualizer
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.Base64
import androidx.core.content.ContextCompat
import androidx.palette.graphics.Palette
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL
import kotlin.math.abs
import kotlin.math.ln
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

class ShortyNativeModule : Module() {
  private val context: Context?
    get() = appContext.reactContext

  private var audioDeviceCallback: AudioDeviceCallback? = null
  private var isObservingDevices: Boolean = false

  private var attachedSessionId: Int = -1
  private var equalizer: Equalizer? = null
  private var bassBoost: BassBoost? = null
  private var virtualizer: Virtualizer? = null
  private var loudnessEnhancer: LoudnessEnhancer? = null
  private var presetReverb: PresetReverb? = null

  private var currentPassMode: String = MODE_SONG_RATE

  override fun definition() = ModuleDefinition {
    Name("ShortyNative")

    Events("onAudioDeviceChanged", "onRemoteMediaAction")

    OnCreate {
      setupAudioDeviceCallback()
      ShortyMediaPlaybackService.remoteCommandListener = { action, positionMs ->
        sendEvent(
          "onRemoteMediaAction",
          mapOf(
            "action" to action,
            "positionMs" to positionMs.toDouble()
          )
        )
      }
    }

    OnStartObserving("onAudioDeviceChanged") {
      isObservingDevices = true
      setupAudioDeviceCallback()
    }

    OnStopObserving("onAudioDeviceChanged") {
      isObservingDevices = false
    }

    OnDestroy {
      ShortyMediaPlaybackService.remoteCommandListener = null
      teardownAudioDeviceCallback()
      releaseAudioEffects()
    }

    Function("getConnectedAudioDevice") {
      return@Function getConnectedDeviceMap()
    }

    AsyncFunction("applyAudioLabDsp") { config: Map<String, Any?> ->
      return@AsyncFunction applyDspInternal(config)
    }

    AsyncFunction("setAudioPassMode") { mode: String ->
      return@AsyncFunction setAudioPassModeInternal(mode)
    }

    AsyncFunction("openMediaOutputSwitcher") {
      return@AsyncFunction openMediaOutputSwitcherInternal()
    }

    AsyncFunction("updateNowPlayingWidget") { payload: Map<String, Any?> ->
      return@AsyncFunction updateWidgetInternal(payload)
    }

    AsyncFunction("updateMediaNotification") { payload: Map<String, Any?> ->
      val ctx = context ?: return@AsyncFunction false
      val title = payload["title"] as? String ?: "Shorty"
      val artist = payload["artist"] as? String ?: ""
      val album = payload["album"] as? String
      val artworkUrl = payload["artworkUrl"] as? String
      val isPlaying = payload["isPlaying"] as? Boolean ?: false
      val positionMs = (payload["positionMs"] as? Number)?.toLong() ?: 0L
      val durationMs = (payload["durationMs"] as? Number)?.toLong() ?: 0L
      ShortyMediaPlaybackService.update(
        ctx,
        title,
        artist,
        album,
        artworkUrl,
        isPlaying,
        positionMs,
        durationMs
      )
      return@AsyncFunction true
    }

    AsyncFunction("clearMediaNotification") {
      val ctx = context ?: return@AsyncFunction false
      ShortyMediaPlaybackService.clear(ctx)
      return@AsyncFunction true
    }

    AsyncFunction("extractArtworkColors") { uri: String ->
      return@AsyncFunction extractArtworkColorsInternal(uri)
    }

    AsyncFunction("captureAudioFingerprint") { durationMs: Int ->
      return@AsyncFunction captureAudioFingerprintInternal(durationMs)
    }
  }

  private fun releaseEffectSessionMismatch(sessionId: Int) {
    if (attachedSessionId != sessionId && attachedSessionId != -1) {
      releaseAudioEffects()
    }
    attachedSessionId = sessionId
  }

  private fun releaseAudioEffects() {
    try {
      equalizer?.release()
    } catch (_: Exception) {
    }
    try {
      bassBoost?.release()
    } catch (_: Exception) {
    }
    try {
      virtualizer?.release()
    } catch (_: Exception) {
    }
    try {
      loudnessEnhancer?.release()
    } catch (_: Exception) {
    }
    try {
      presetReverb?.release()
    } catch (_: Exception) {
    }

    equalizer = null
    bassBoost = null
    virtualizer = null
    loudnessEnhancer = null
    presetReverb = null
    attachedSessionId = -1
  }

  private fun applyDspInternal(config: Map<String, Any?>): Map<String, Any?> {
    val warnings = mutableListOf<String>()
    val activeEffects = mutableListOf<String>()

    val sessionId = (config["audioSessionId"] as? Number)?.toInt() ?: 0
    val eqEnabled = config["eqEnabled"] as? Boolean ?: false
    val bassBoostStrength = ((config["bassBoost"] as? Number)?.toInt() ?: 0).coerceIn(0, 1000)
    val virtualizerStrength = ((config["virtualizer"] as? Number)?.toInt() ?: 0).coerceIn(0, 1000)
    val eightDEnabled = config["eightDEnabled"] as? Boolean ?: false
    val reverbEnabled = config["reverbEnabled"] as? Boolean ?: false
    val reverbWet = ((config["reverbWet"] as? Number)?.toDouble() ?: 0.0).coerceIn(0.0, 1.0)
    val spatialEnabled = config["spatialEnabled"] as? Boolean ?: false
    val stageEnabled = config["stageEnabled"] as? Boolean ?: false

    val effectiveVirtStrength = when {
      eightDEnabled -> max(virtualizerStrength, 850)
      spatialEnabled -> max(virtualizerStrength, 700)
      stageEnabled -> max(virtualizerStrength, 500)
      else -> virtualizerStrength
    }.coerceIn(0, 1000)
    val needBass = bassBoostStrength > 0
    val needVirt = effectiveVirtStrength > 0
    val needReverb = reverbEnabled && reverbWet > 0.05

    // Never attach any AudioEffect when everything is bypassed — preserves direct/offload
    // output paths, original sample rate, and full dynamic range with zero limiter overhead.
    if (!eqEnabled && !needBass && !needVirt && !needReverb) {
      releaseAudioEffects()
      return mapOf(
        "supported" to true,
        "mode" to "native",
        "sessionId" to sessionId,
        "eqBandCount" to 0,
        "activeEffects" to activeEffects,
        "warnings" to warnings
      )
    }

    @Suppress("UNCHECKED_CAST")
    val rawBands = config["bands"] as? List<Map<String, Any?>> ?: emptyList()

    releaseEffectSessionMismatch(sessionId)

    // Always keep LoudnessEnhancer detached — a flat digital makeup boost pushes mastered
    // tracks into Android's hard limiter and crushes dynamic range.
    loudnessEnhancer?.let {
      try {
        it.release()
      } catch (_: Exception) {
      }
      loudnessEnhancer = null
    }

    var eqBandCount = 0
    if (eqEnabled) {
      if (equalizer == null) {
        try {
          equalizer = Equalizer(0, sessionId)
        } catch (e: Exception) {
          warnings.add("Equalizer unavailable for session $sessionId: ${e.message}")
        }
      }
      equalizer?.let { eq ->
        try {
          val numberOfBands = eq.numberOfBands.toInt()
          eqBandCount = numberOfBands
          val levelRange = eq.bandLevelRange
          val minLevel = levelRange[0].toInt()
          val maxLevel = levelRange[1].toInt()

          for (bandIndex in 0 until numberOfBands) {
            val centerHz = eq.getCenterFreq(bandIndex.toShort()) / 1000.0
            val targetGainDb = interpolateGainDb(centerHz, rawBands)
            val targetMillibels = (targetGainDb * 100.0).roundToInt().coerceIn(minLevel, maxLevel)
            eq.setBandLevel(bandIndex.toShort(), targetMillibels.toShort())
          }
          eq.enabled = true
          activeEffects.add("equalizer")
        } catch (e: Exception) {
          warnings.add("Failed to configure Equalizer: ${e.message}")
        }
      }
    } else if (equalizer != null) {
      try {
        equalizer?.release()
      } catch (_: Exception) {
      }
      equalizer = null
    }

    if (needBass) {
      if (bassBoost == null) {
        try {
          bassBoost = BassBoost(0, sessionId)
        } catch (e: Exception) {
          warnings.add("BassBoost unavailable for session $sessionId: ${e.message}")
        }
      }
      bassBoost?.let { bb ->
        try {
          if (bb.strengthSupported) {
            bb.setStrength(bassBoostStrength.toShort())
          }
          bb.enabled = true
          activeEffects.add("bassBoost")
        } catch (e: Exception) {
          warnings.add("Failed to configure BassBoost: ${e.message}")
        }
      }
    } else if (bassBoost != null) {
      try {
        bassBoost?.release()
      } catch (_: Exception) {
      }
      bassBoost = null
    }

    if (needVirt) {
      if (virtualizer == null) {
        try {
          @Suppress("DEPRECATION")
          virtualizer = Virtualizer(0, sessionId)
        } catch (e: Exception) {
          warnings.add("Virtualizer unavailable for session $sessionId: ${e.message}")
        }
      }
      virtualizer?.let { vz ->
        try {
          if (vz.strengthSupported) {
            vz.setStrength(effectiveVirtStrength.toShort())
          }
          vz.enabled = true
          activeEffects.add("virtualizer")
          if (eightDEnabled) activeEffects.add("eightD")
          if (spatialEnabled) activeEffects.add("spatial")
          if (stageEnabled) activeEffects.add("stage")
        } catch (e: Exception) {
          warnings.add("Failed to configure Virtualizer: ${e.message}")
        }
      }
    } else if (virtualizer != null) {
      try {
        virtualizer?.release()
      } catch (_: Exception) {
      }
      virtualizer = null
    }

    if (needReverb) {
      if (presetReverb == null) {
        try {
          presetReverb = PresetReverb(0, sessionId)
        } catch (e: Exception) {
          warnings.add("PresetReverb unavailable for session $sessionId: ${e.message}")
        }
      }
      presetReverb?.let { rv ->
        try {
          val preset = when {
            reverbWet < 0.3 -> PresetReverb.PRESET_SMALLROOM
            reverbWet < 0.55 -> PresetReverb.PRESET_MEDIUMROOM
            reverbWet < 0.8 -> PresetReverb.PRESET_MEDIUMHALL
            else -> PresetReverb.PRESET_LARGEHALL
          }
          rv.preset = preset
          rv.enabled = true
          activeEffects.add("reverb")
        } catch (e: Exception) {
          warnings.add("Failed to configure PresetReverb: ${e.message}")
        }
      }
    } else if (presetReverb != null) {
      try {
        presetReverb?.release()
      } catch (_: Exception) {
      }
      presetReverb = null
    }

    val supported = equalizer != null || bassBoost != null || virtualizer != null || presetReverb != null
    return mapOf(
      "supported" to supported,
      "mode" to if (supported) "native" else "preview",
      "sessionId" to sessionId,
      "eqBandCount" to eqBandCount,
      "activeEffects" to activeEffects,
      "warnings" to warnings
    )
  }

  private fun interpolateGainDb(centerHz: Double, bands: List<Map<String, Any?>>): Double {
    if (bands.isEmpty() || centerHz <= 0.0) return 0.0

    val parsed = bands.mapNotNull { entry ->
      val freq = (entry["frequencyHz"] as? Number)?.toDouble() ?: return@mapNotNull null
      val gain = (entry["gainDb"] as? Number)?.toDouble() ?: 0.0
      if (freq > 0.0) Pair(freq, gain.coerceIn(-15.0, 15.0)) else null
    }.sortedBy { it.first }

    if (parsed.isEmpty()) return 0.0

    val logTarget = ln(centerHz)
    val nearest = parsed.minByOrNull { abs(ln(it.first) - logTarget) }
    return nearest?.second ?: 0.0
  }

  private fun findUsbOutputDevice(audioManager: AudioManager): AudioDeviceInfo? {
    val devices = audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS)
    return devices.firstOrNull { device ->
      device.type == AudioDeviceInfo.TYPE_USB_HEADSET ||
        device.type == AudioDeviceInfo.TYPE_USB_DEVICE ||
        device.type == AudioDeviceInfo.TYPE_USB_ACCESSORY
    }
  }

  private fun setAudioPassModeInternal(mode: String): Map<String, Any?> {
    val requested = if (mode in VALID_PASS_MODES) mode else MODE_SONG_RATE
    val ctx = context
    val audioManager = ctx?.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
    val device = getConnectedDeviceMap()
    val sampleRateHz = device["sampleRateHz"] as? Int
    val isUsbConnected = device["type"] == "usb"
    val supportsBitPerfectApi = Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE
    val usbDevice = if (audioManager != null) findUsbOutputDevice(audioManager) else null
    val exclusiveAvailable = isUsbConnected && supportsBitPerfectApi && usbDevice != null

    val applied: String
    var reason: String? = null

    val mediaAttributes = AudioAttributes.Builder()
      .setUsage(AudioAttributes.USAGE_MEDIA)
      .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
      .build()

    when (requested) {
      MODE_SONG_RATE -> {
        if (supportsBitPerfectApi && audioManager != null && usbDevice != null) {
          try {
            audioManager.clearPreferredMixerAttributes(mediaAttributes, usbDevice)
          } catch (_: Exception) {
          }
        }
        applied = MODE_SONG_RATE
      }
      MODE_BIT_PERFECT, MODE_EXCLUSIVE_USB, MODE_EXCLUSIVE_DAC, MODE_DIRECT_USB -> {
        if (exclusiveAvailable && audioManager != null && usbDevice != null) {
          val ok = try {
            val supported = audioManager.getSupportedMixerAttributes(usbDevice)
            val best = supported
              .filter { it.mixerBehavior == AudioMixerAttributes.MIXER_BEHAVIOR_BIT_PERFECT }
              .maxByOrNull { it.format.sampleRate }
            if (best != null) {
              audioManager.setPreferredMixerAttributes(mediaAttributes, usbDevice, best)
            } else {
              false
            }
          } catch (e: Exception) {
            reason = "Bit-perfect USB mixer request failed: ${e.message}"
            false
          }
          if (ok) {
            applied = requested
          } else {
            applied = MODE_SONG_RATE
            if (reason == null) {
              reason = "Connected USB DAC does not advertise a bit-perfect mixer attribute."
            }
          }
        } else if (!isUsbConnected) {
          applied = MODE_SONG_RATE
          reason = "Connect a USB DAC to enable bit-perfect or exclusive output."
        } else {
          applied = MODE_BIT_PERFECT
          reason = "Exclusive USB mixer behavior requires Android 14 (API 34+)."
        }
      }
      else -> {
        applied = MODE_SONG_RATE
        reason = "Unsupported mode requested; reverted to song_rate."
      }
    }

    currentPassMode = applied
    return mapOf(
      "supported" to true,
      "requestedMode" to requested,
      "appliedMode" to applied,
      "exclusiveAvailable" to exclusiveAvailable,
      "sampleRateHz" to sampleRateHz,
      "reason" to reason
    )
  }

  private fun openMediaOutputSwitcherInternal(): Boolean {
    val ctx = context ?: return false
    val packageManager = ctx.packageManager

    val candidateIntents = mutableListOf<Intent>()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      candidateIntents.add(
        Intent("com.android.settings.panel.action.MEDIA_OUTPUT").apply {
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
      )
      candidateIntents.add(
        Intent(Settings.Panel.ACTION_VOLUME).apply {
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
      )
    }
    candidateIntents.add(
      Intent("android.intent.action.MEDIA_OUTPUT").apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
    )
    candidateIntents.add(
      Intent(Settings.ACTION_BLUETOOTH_SETTINGS).apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
    )

    for (intent in candidateIntents) {
      try {
        if (intent.resolveActivity(packageManager) != null) {
          ctx.startActivity(intent)
          return true
        }
      } catch (_: Exception) {
      }
    }

    return false
  }

  private fun getConnectedDeviceMap(): Map<String, Any?> {
    val ctx = context ?: return speakerFallback(null)
    val audioManager = ctx.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
      ?: return speakerFallback(null)

    val defaultSampleRate = try {
      audioManager.getProperty(AudioManager.PROPERTY_OUTPUT_SAMPLE_RATE)?.toIntOrNull()
    } catch (_: Exception) {
      null
    }

    val devices = audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS)

    // 1. Prioritize USB DAC / headset (bit-perfect capable)
    for (device in devices) {
      val type = device.type
      val isUsb = type == AudioDeviceInfo.TYPE_USB_HEADSET ||
        type == AudioDeviceInfo.TYPE_USB_DEVICE ||
        type == AudioDeviceInfo.TYPE_USB_ACCESSORY
      if (isUsb) {
        val sampleRate = device.sampleRates.maxOrNull() ?: defaultSampleRate
        return mapOf(
          "isConnected" to true,
          "type" to "usb",
          "name" to sanitizeDeviceName(device.productName, "USB Audio DAC"),
          "sampleRateHz" to sampleRate,
          "isBitPerfectCapable" to (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
        )
      }
    }

    // 2. Bluetooth outputs (A2DP / SCO / BLE / Hearing Aid)
    for (device in devices) {
      val type = device.type
      val isBluetooth = type == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP ||
        type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO ||
        type == 26 || // TYPE_BLE_HEADSET
        type == 27 || // TYPE_BLE_SPEAKER
        type == 23    // TYPE_HEARING_AID
      if (isBluetooth) {
        val sampleRate = device.sampleRates.maxOrNull() ?: defaultSampleRate
        return mapOf(
          "isConnected" to true,
          "type" to "bluetooth",
          "name" to sanitizeDeviceName(device.productName, "Bluetooth Audio"),
          "sampleRateHz" to sampleRate,
          "isBitPerfectCapable" to false
        )
      }
    }

    // 3. Wired headsets / headphones
    for (device in devices) {
      val type = device.type
      val isWired = type == AudioDeviceInfo.TYPE_WIRED_HEADSET ||
        type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES
      if (isWired) {
        val sampleRate = device.sampleRates.maxOrNull() ?: defaultSampleRate
        return mapOf(
          "isConnected" to true,
          "type" to "wired",
          "name" to sanitizeDeviceName(device.productName, "Wired Headphones"),
          "sampleRateHz" to sampleRate,
          "isBitPerfectCapable" to false
        )
      }
    }

    // 4. HDMI / digital display output
    for (device in devices) {
      if (device.type == AudioDeviceInfo.TYPE_HDMI || device.type == AudioDeviceInfo.TYPE_HDMI_ARC) {
        val sampleRate = device.sampleRates.maxOrNull() ?: defaultSampleRate
        return mapOf(
          "isConnected" to true,
          "type" to "hdmi",
          "name" to sanitizeDeviceName(device.productName, "HDMI Audio"),
          "sampleRateHz" to sampleRate,
          "isBitPerfectCapable" to false
        )
      }
    }

    return speakerFallback(defaultSampleRate)
  }

  private fun sanitizeDeviceName(raw: CharSequence?, fallback: String): String {
    val trimmed = raw?.toString()?.trim()
    return if (!trimmed.isNullOrEmpty() && !trimmed.equals("null", ignoreCase = true)) {
      trimmed
    } else {
      fallback
    }
  }

  private fun speakerFallback(sampleRateHz: Int?): Map<String, Any?> {
    return mapOf(
      "isConnected" to false,
      "type" to "speaker",
      "name" to "Speaker",
      "sampleRateHz" to sampleRateHz,
      "isBitPerfectCapable" to false
    )
  }

  private fun setupAudioDeviceCallback() {
    val ctx = context ?: return
    val audioManager = ctx.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return
    if (audioDeviceCallback != null) return

    audioDeviceCallback = object : AudioDeviceCallback() {
      override fun onAudioDevicesAdded(addedDevices: Array<out AudioDeviceInfo>?) {
        emitDeviceChanged()
      }

      override fun onAudioDevicesRemoved(removedDevices: Array<out AudioDeviceInfo>?) {
        emitDeviceChanged()
      }
    }

    try {
      audioManager.registerAudioDeviceCallback(
        audioDeviceCallback,
        Handler(Looper.getMainLooper())
      )
    } catch (_: Exception) {
    }
  }

  private fun emitDeviceChanged() {
    if (!isObservingDevices) return
    try {
      sendEvent("onAudioDeviceChanged", getConnectedDeviceMap())
    } catch (_: Exception) {
    }
  }

  private fun teardownAudioDeviceCallback() {
    val ctx = context ?: return
    val audioManager = ctx.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return
    audioDeviceCallback?.let { callback ->
      try {
        audioManager.unregisterAudioDeviceCallback(callback)
      } catch (_: Exception) {
      }
      audioDeviceCallback = null
    }
  }

  private fun updateWidgetInternal(payload: Map<String, Any?>): Boolean {
    val ctx = context ?: return false
    return try {
      val prefs = ctx.getSharedPreferences(ShortyWidgetProvider.PREFS_NAME, Context.MODE_PRIVATE)
      prefs.edit()
        .putString(ShortyWidgetProvider.KEY_TRACK_ID, payload["trackId"] as? String ?: "")
        .putString(ShortyWidgetProvider.KEY_TITLE, payload["title"] as? String ?: "Not playing")
        .putString(ShortyWidgetProvider.KEY_ARTIST, payload["artist"] as? String ?: "Shorty")
        .putString(ShortyWidgetProvider.KEY_ALBUM, payload["album"] as? String ?: "")
        .putString(ShortyWidgetProvider.KEY_ARTWORK_URI, payload["artworkUri"] as? String ?: "")
        .putBoolean(ShortyWidgetProvider.KEY_IS_PLAYING, payload["isPlaying"] as? Boolean ?: false)
        .putLong(
          ShortyWidgetProvider.KEY_POSITION_MS,
          (payload["positionMs"] as? Number)?.toLong() ?: 0L
        )
        .putLong(
          ShortyWidgetProvider.KEY_DURATION_MS,
          (payload["durationMs"] as? Number)?.toLong() ?: 0L
        )
        .putString(ShortyWidgetProvider.KEY_ACCENT_HEX, payload["accentHex"] as? String ?: "#F6B0BB")
        .putLong(
          ShortyWidgetProvider.KEY_UPDATED_AT,
          (payload["updatedAt"] as? Number)?.toLong() ?: System.currentTimeMillis()
        )
        .apply()

      ShortyWidgetProvider.requestUpdate(ctx)
      true
    } catch (_: Exception) {
      false
    }
  }

  private fun extractArtworkColorsInternal(uriString: String): Map<String, Any?>? {
    val ctx = context ?: return null
    val bitmap = loadSampledBitmap(ctx, uriString, 256) ?: return null

    return try {
      val palette = Palette.from(bitmap).maximumColorCount(16).generate()
      val dominant = palette.dominantSwatch?.rgb
      val vibrant = palette.vibrantSwatch?.rgb
      val lightVibrant = palette.lightVibrantSwatch?.rgb
      val darkVibrant = palette.darkVibrantSwatch?.rgb
      val muted = palette.mutedSwatch?.rgb
      val darkMuted = palette.darkMutedSwatch?.rgb

      val primaryColor = vibrant ?: dominant ?: lightVibrant ?: muted ?: Color.parseColor("#F6B0BB")
      mapOf(
        "primary" to colorToHex(primaryColor),
        "onPrimary" to contrastColorHex(primaryColor),
        "dominant" to dominant?.let(::colorToHex),
        "vibrant" to vibrant?.let(::colorToHex),
        "lightVibrant" to lightVibrant?.let(::colorToHex),
        "darkVibrant" to darkVibrant?.let(::colorToHex),
        "muted" to muted?.let(::colorToHex),
        "darkMuted" to darkMuted?.let(::colorToHex)
      )
    } catch (_: Exception) {
      null
    } finally {
      if (!bitmap.isRecycled) {
        bitmap.recycle()
      }
    }
  }

  private fun loadSampledBitmap(ctx: Context, uriString: String, maxSize: Int): Bitmap? {
    return try {
      val rawBytes: ByteArray? = when {
        uriString.startsWith("http://") || uriString.startsWith("https://") -> {
          val connection = (URL(uriString).openConnection() as? HttpURLConnection) ?: return null
          connection.connectTimeout = 5000
          connection.readTimeout = 5000
          connection.instanceFollowRedirects = true
          try {
            connection.inputStream.use { it.readBytes() }
          } finally {
            connection.disconnect()
          }
        }
        uriString.startsWith("content://") || uriString.startsWith("file://") -> {
          ctx.contentResolver.openInputStream(Uri.parse(uriString))?.use { it.readBytes() }
        }
        else -> null
      }

      if (rawBytes == null || rawBytes.isEmpty()) return null

      val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
      BitmapFactory.decodeByteArray(rawBytes, 0, rawBytes.size, bounds)

      var sampleSize = 1
      val maxDim = max(bounds.outWidth, bounds.outHeight)
      while (maxDim / sampleSize > maxSize * 2) {
        sampleSize *= 2
      }

      val decodeOptions = BitmapFactory.Options().apply {
        inSampleSize = sampleSize
        inPreferredConfig = Bitmap.Config.ARGB_8888
      }
      BitmapFactory.decodeByteArray(rawBytes, 0, rawBytes.size, decodeOptions)
    } catch (_: Exception) {
      null
    }
  }

  private fun colorToHex(color: Int): String {
    return String.format("#%06X", 0xFFFFFF and color)
  }

  private fun contrastColorHex(color: Int): String {
    val r = Color.red(color) / 255.0
    val g = Color.green(color) / 255.0
    val b = Color.blue(color) / 255.0
    val luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b
    return if (luminance > 0.56) "#141416" else "#FFFFFF"
  }

  @SuppressLint("MissingPermission")
  private fun captureAudioFingerprintInternal(durationMs: Int): Map<String, Any?> {
    val ctx = context ?: return fingerprintError("Android context unavailable.")

    val hasPermission = ContextCompat.checkSelfPermission(
      ctx,
      Manifest.permission.RECORD_AUDIO
    ) == PackageManager.PERMISSION_GRANTED
    if (!hasPermission) {
      return fingerprintError("permission_denied")
    }

    val sampleRate = 16000
    val clampedMs = durationMs.coerceIn(1000, 12000)
    val channelConfig = AudioFormat.CHANNEL_IN_MONO
    val audioEncoding = AudioFormat.ENCODING_PCM_16BIT

    val minBuffer = AudioRecord.getMinBufferSize(sampleRate, channelConfig, audioEncoding)
    if (minBuffer <= 0) {
      return fingerprintError("audio_record_unsupported")
    }

    val targetBytes = ((sampleRate * 2L * clampedMs) / 1000L).toInt()
    val bufferSize = max(minBuffer * 2, 4096)
    var recorder: AudioRecord? = null

    return try {
      recorder = AudioRecord(
        MediaRecorder.AudioSource.MIC,
        sampleRate,
        channelConfig,
        audioEncoding,
        bufferSize
      )

      if (recorder.state != AudioRecord.STATE_INITIALIZED) {
        return fingerprintError("audio_record_init_failed")
      }

      val output = ByteArrayOutputStream(min(targetBytes, 512 * 1024))
      val chunk = ByteArray(bufferSize)
      var totalRead = 0

      recorder.startRecording()
      while (totalRead < targetBytes) {
        val toRead = min(chunk.size, targetBytes - totalRead)
        val read = recorder.read(chunk, 0, toRead)
        if (read <= 0) break
        output.write(chunk, 0, read)
        totalRead += read
      }

      val pcmBytes = output.toByteArray()
      val base64 = Base64.encodeToString(pcmBytes, Base64.NO_WRAP)
      val recordedDurationMs = ((pcmBytes.size.toLong() * 1000L) / (sampleRate * 2L)).toInt()

      mapOf(
        "ok" to true,
        "sampleRate" to sampleRate,
        "channels" to 1,
        "encoding" to "pcm_16bit",
        "durationMs" to recordedDurationMs,
        "byteLength" to pcmBytes.size,
        "base64Pcm" to base64,
        "error" to null
      )
    } catch (e: Exception) {
      fingerprintError(e.message ?: "capture_failed")
    } finally {
      try {
        recorder?.stop()
      } catch (_: Exception) {
      }
      try {
        recorder?.release()
      } catch (_: Exception) {
      }
    }
  }

  private fun fingerprintError(message: String): Map<String, Any?> {
    return mapOf(
      "ok" to false,
      "sampleRate" to 16000,
      "channels" to 1,
      "encoding" to "pcm_16bit",
      "durationMs" to 0,
      "byteLength" to 0,
      "base64Pcm" to null,
      "error" to message
    )
  }

  companion object {
    private const val MODE_SONG_RATE = "song_rate"
    private const val MODE_BIT_PERFECT = "bit_perfect"
    private const val MODE_EXCLUSIVE_USB = "exclusive_usb"
    private const val MODE_EXCLUSIVE_DAC = "exclusive_dac"
    private const val MODE_DIRECT_USB = "direct_usb"

    private val VALID_PASS_MODES = setOf(
      MODE_SONG_RATE,
      MODE_BIT_PERFECT,
      MODE_EXCLUSIVE_USB,
      MODE_EXCLUSIVE_DAC,
      MODE_DIRECT_USB
    )
  }
}
