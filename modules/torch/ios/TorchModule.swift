import ExpoModulesCore
import AVFoundation
import CoreMotion

private let torchEvent = "onTorchChange"
private let headingEvent = "onHeadingChange"

final class TorchUnavailableException: Exception {
  override var reason: String {
    "The flashlight is not available on this device right now"
  }
}

/// Flashlight via AVCaptureDevice.torchMode. No capture session is created,
/// so no camera permission prompt is involved.
public class TorchModule: Module {
  private var observation: NSKeyValueObservation?
  private let motion = CMMotionManager()

  private var device: AVCaptureDevice? {
    AVCaptureDevice.default(for: .video)
  }

  public func definition() -> ModuleDefinition {
    Name("Torch")

    Events(torchEvent, headingEvent)

    // Starts onHeadingChange events (degrees clockwise from magnetic north). Returns false
    // when the device has no suitable sensor.
    Function("startHeading") { () -> Bool in
      guard self.motion.isDeviceMotionAvailable else { return false }
      self.motion.stopDeviceMotionUpdates()
      self.motion.deviceMotionUpdateInterval = 1.0 / 30.0
      // Reference frame: x = magnetic north, z = up (calibrated and tilt-corrected by iOS).
      self.motion.startDeviceMotionUpdates(using: .xMagneticNorthZVertical, to: .main) { [weak self] data, _ in
        guard let m = data?.attitude.rotationMatrix else { return }
        // The matrix maps reference -> device, so a device axis in the reference frame is a row.
        // Flat: the top edge (device y). Upright: the back of the phone (device -z).
        let flat = abs(m.m33) > 0.75
        let north = flat ? m.m21 : -m.m31
        let west = flat ? m.m22 : -m.m32
        var degrees = atan2(-west, north) * 180 / Double.pi
        if degrees < 0 { degrees += 360 }
        // Tilt: how high the top edge (device y) and right edge (device x) are above flat, in degrees.
        let pitch = asin(max(-1, min(1, m.m23))) * 180 / Double.pi
        let roll = asin(max(-1, min(1, m.m13))) * 180 / Double.pi
        self?.sendEvent(headingEvent, ["heading": degrees, "pitch": pitch, "roll": roll])
      }
      return true
    }

    Function("stopHeading") {
      self.motion.stopDeviceMotionUpdates()
    }

    OnCreate {
      self.observation = self.device?.observe(\.torchMode, options: [.new]) { [weak self] device, _ in
        self?.sendEvent(torchEvent, ["enabled": device.torchMode == .on])
      }
    }

    OnDestroy {
      self.motion.stopDeviceMotionUpdates()
      self.observation?.invalidate()
      self.observation = nil
    }

    Function("isAvailable") { () -> Bool in
      self.device?.hasTorch ?? false
    }

    Function("isEnabled") { () -> Bool in
      self.device?.torchMode == .on
    }

    Function("supportsBrightness") { () -> Bool in
      self.device?.hasTorch ?? false
    }

    Function("setEnabled") { (on: Bool) throws in
      try self.withTorch { device in
        if on {
          try device.setTorchModeOn(level: AVCaptureDevice.maxAvailableTorchLevel)
        } else {
          device.torchMode = .off
        }
      }
    }

    // Turns the torch on at the given brightness (0..1).
    Function("setBrightness") { (fraction: Double) throws in
      try self.withTorch { device in
        let level = min(Float(max(fraction, 0.05)), AVCaptureDevice.maxAvailableTorchLevel)
        try device.setTorchModeOn(level: level)
      }
    }
  }

  private func withTorch(_ body: (AVCaptureDevice) throws -> Void) throws {
    guard let device = self.device, device.hasTorch, device.isTorchAvailable else {
      throw TorchUnavailableException()
    }
    try device.lockForConfiguration()
    defer { device.unlockForConfiguration() }
    try body(device)
  }
}
