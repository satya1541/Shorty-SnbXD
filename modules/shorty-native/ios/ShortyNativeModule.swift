import AVFoundation
import CoreImage
import ExpoModulesCore
import Foundation
import UIKit

public class ShortyNativeModule: Module {
  private var routeObserver: NSObjectProtocol?
  private var audioEngine: AVAudioEngine?
  private var eqNode: AVAudioUnitEQ?
  private var currentPassMode: String = "song_rate"

  public func definition() -> ModuleDefinition {
    Name("ShortyNative")

    Events("onAudioDeviceChanged")

    OnStartObserving("onAudioDeviceChanged") {
      self.startRouteObserver()
    }

    OnStopObserving("onAudioDeviceChanged") {
      self.stopRouteObserver()
    }

    OnDestroy {
      self.stopRouteObserver()
      self.teardownAudioEngine()
    }

    Function("getConnectedAudioDevice") { () -> [String: Any?] in
      return self.getConnectedDeviceInfo()
    }

    AsyncFunction("applyAudioLabDsp") { (config: [String: Any]) -> [String: Any] in
      return self.applyDspStub(config: config)
    }

    AsyncFunction("setAudioPassMode") { (mode: String) -> [String: Any?] in
      let validModes = Set(["song_rate", "bit_perfect", "exclusive_usb", "exclusive_dac", "direct_usb"])
      let requested = validModes.contains(mode) ? mode : "song_rate"
      let session = AVAudioSession.sharedInstance()
      let sampleRate = Int(session.sampleRate.rounded())
      self.currentPassMode = "song_rate"

      return [
        "supported": true,
        "requestedMode": requested,
        "appliedMode": "song_rate",
        "exclusiveAvailable": false,
        "sampleRateHz": sampleRate > 0 ? sampleRate : nil,
        "reason": requested == "song_rate" ? nil : "iOS manages output sample rate via AVAudioSession."
      ]
    }

    AsyncFunction("openMediaOutputSwitcher") { () -> Bool in
      // iOS presents route selection via AVRoutePickerView rather than a global intent.
      return false
    }

    AsyncFunction("updateNowPlayingWidget") { (payload: [String: Any]) -> Bool in
      let defaults = UserDefaults.standard
      defaults.set(payload["trackId"] as? String ?? "", forKey: "shorty_widget_track_id")
      defaults.set(payload["title"] as? String ?? "Not playing", forKey: "shorty_widget_title")
      defaults.set(payload["artist"] as? String ?? "Shorty", forKey: "shorty_widget_artist")
      defaults.set(payload["album"] as? String ?? "", forKey: "shorty_widget_album")
      defaults.set(payload["artworkUri"] as? String ?? "", forKey: "shorty_widget_artwork_uri")
      defaults.set(payload["isPlaying"] as? Bool ?? false, forKey: "shorty_widget_is_playing")
      defaults.set(payload["positionMs"] as? Double ?? 0, forKey: "shorty_widget_position_ms")
      defaults.set(payload["durationMs"] as? Double ?? 0, forKey: "shorty_widget_duration_ms")
      defaults.set(payload["accentHex"] as? String ?? "#F6B0BB", forKey: "shorty_widget_accent_hex")
      return true
    }

    AsyncFunction("extractArtworkColors") { (uri: String) -> [String: Any?]? in
      return self.extractAverageArtworkColors(uriString: uri)
    }

    AsyncFunction("captureAudioFingerprint") { (_: Int) -> [String: Any?] in
      return [
        "ok": false,
        "sampleRate": 16000,
        "channels": 1,
        "encoding": "pcm_16bit",
        "durationMs": 0,
        "byteLength": 0,
        "base64Pcm": nil,
        "error": "Native PCM fingerprint capture is currently Android-only."
      ]
    }
  }

  private func startRouteObserver() {
    guard routeObserver == nil else { return }
    routeObserver = NotificationCenter.default.addObserver(
      forName: AVAudioSession.routeChangeNotification,
      object: AVAudioSession.sharedInstance(),
      queue: .main
    ) { [weak self] _ in
      guard let self = self else { return }
      self.sendEvent("onAudioDeviceChanged", self.getConnectedDeviceInfo())
    }
  }

  private func stopRouteObserver() {
    if let observer = routeObserver {
      NotificationCenter.default.removeObserver(observer)
      routeObserver = nil
    }
  }

  private func getConnectedDeviceInfo() -> [String: Any?] {
    let session = AVAudioSession.sharedInstance()
    let sampleRate = Int(session.sampleRate.rounded())
    let sampleRateValue: Int? = sampleRate > 0 ? sampleRate : nil

    guard let output = session.currentRoute.outputs.first else {
      return [
        "isConnected": false,
        "type": "speaker",
        "name": "Speaker",
        "sampleRateHz": sampleRateValue,
        "isBitPerfectCapable": false
      ]
    }

    let type: String
    let isConnected: Bool
    switch output.portType {
    case .bluetoothA2DP, .bluetoothHFP, .bluetoothLE:
      type = "bluetooth"
      isConnected = true
    case .headphones, .headsetMic:
      type = "wired"
      isConnected = true
    case .usbAudio:
      type = "usb"
      isConnected = true
    case .airPlay:
      type = "airplay"
      isConnected = true
    case .HDMI:
      type = "hdmi"
      isConnected = true
    case .builtInSpeaker, .builtInReceiver:
      type = "speaker"
      isConnected = false
    default:
      type = "unknown"
      isConnected = true
    }

    let name = output.portName.isEmpty ? "Speaker" : output.portName
    return [
      "isConnected": isConnected,
      "type": type,
      "name": name,
      "sampleRateHz": sampleRateValue,
      "isBitPerfectCapable": false
    ]
  }

  private func applyDspStub(config: [String: Any]) -> [String: Any] {
    let eqEnabled = config["eqEnabled"] as? Bool ?? false
    let bands = config["bands"] as? [[String: Any]] ?? []
    var activeEffects: [String] = []
    var warnings: [String] = []

    if eqNode == nil {
      let engine = AVAudioEngine()
      let eq = AVAudioUnitEQ(numberOfBands: 10)
      engine.attach(eq)
      self.audioEngine = engine
      self.eqNode = eq
    }

    if let eq = eqNode {
      eq.bypass = !eqEnabled
      for (index, bandConfig) in bands.prefix(eq.bands.count).enumerated() {
        let freq = (bandConfig["frequencyHz"] as? NSNumber)?.floatValue ?? 1000
        let gain = (bandConfig["gainDb"] as? NSNumber)?.floatValue ?? 0
        let band = eq.bands[index]
        band.filterType = .parametric
        band.frequency = freq
        band.gain = max(-15, min(15, gain))
        band.bandwidth = 1.0
        band.bypass = !eqEnabled
      }
      if eqEnabled {
        activeEffects.append("equalizer")
      }
    }

    warnings.append("AVAudioEngine EQ hook is configured as a stub pending active player graph attachment.")

    return [
      "supported": false,
      "mode": "preview",
      "sessionId": 0,
      "eqBandCount": eqNode?.bands.count ?? 0,
      "activeEffects": activeEffects,
      "warnings": warnings
    ]
  }

  private func teardownAudioEngine() {
    audioEngine?.stop()
    audioEngine = nil
    eqNode = nil
  }

  private func extractAverageArtworkColors(uriString: String) -> [String: Any?]? {
    guard let url = URL(string: uriString) else { return nil }
    guard let data = try? Data(contentsOf: url),
          let uiImage = UIImage(data: data),
          let ciImage = CIImage(image: uiImage) else {
      return nil
    }

    let extent = ciImage.extent
    let extentVector = CIVector(
      x: extent.origin.x,
      y: extent.origin.y,
      z: extent.size.width,
      w: extent.size.height
    )

    guard let filter = CIFilter(
      name: "CIAreaAverage",
      parameters: [kCIInputImageKey: ciImage, kCIInputExtentKey: extentVector]
    ),
    let outputImage = filter.outputImage else {
      return nil
    }

    var bitmap = [UInt8](repeating: 0, count: 4)
    let context = CIContext(options: [.workingColorSpace: kCFNull as Any])
    context.render(
      outputImage,
      toBitmap: &bitmap,
      rowBytes: 4,
      bounds: CGRect(x: 0, y: 0, width: 1, height: 1),
      format: .RGBA8,
      colorSpace: nil
    )

    let r = Double(bitmap[0]) / 255.0
    let g = Double(bitmap[1]) / 255.0
    let b = Double(bitmap[2]) / 255.0
    let hex = String(format: "#%02X%02X%02X", bitmap[0], bitmap[1], bitmap[2])
    let luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b
    let onPrimary = luminance > 0.56 ? "#141416" : "#FFFFFF"

    return [
      "primary": hex,
      "onPrimary": onPrimary,
      "dominant": hex,
      "vibrant": hex,
      "lightVibrant": nil,
      "darkVibrant": nil,
      "muted": nil,
      "darkMuted": nil
    ]
  }
}
