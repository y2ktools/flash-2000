package expo.modules.torch

import android.content.Context
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraAccessException
import android.hardware.camera2.CameraManager
import android.os.Build
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlin.math.abs
import kotlin.math.asin
import kotlin.math.atan2
import kotlin.math.roundToInt

private const val TORCH_EVENT = "onTorchChange"
private const val HEADING_EVENT = "onHeadingChange"

/**
 * Flashlight via CameraManager.setTorchMode(): toggles the flash unit without
 * opening a camera device, so no CAMERA permission is involved.
 */
class TorchModule : Module() {
  private var cachedCameraId: String? = null
  private var enabled = false

  // The torch's auto-off, two ways, whichever comes first: this exact in-process timer, which
  // stops while Android has the app frozen (about a minute after it goes to the background), and
  // an alarm (TorchOffReceiver), which the system delivers even then but possibly late.
  // (JavaScript timers would stop as soon as the screen goes off.)
  private val autoOffHandler = Handler(Looper.getMainLooper())
  private val autoOff = Runnable {
    appContext.reactContext?.let { TorchOffReceiver.turnOff(it) }
  }

  private val cameraManager: CameraManager?
    get() = appContext.reactContext?.getSystemService(Context.CAMERA_SERVICE) as? CameraManager

  private val torchCallback = object : CameraManager.TorchCallback() {
    override fun onTorchModeChanged(cameraId: String, enabled: Boolean) {
      if (cameraId != cachedCameraId) return
      this@TorchModule.enabled = enabled
      sendEvent(TORCH_EVENT, mapOf("enabled" to enabled))
    }

    // Another app took the camera: the torch is off and can't be used right now.
    override fun onTorchModeUnavailable(cameraId: String) {
      if (cameraId != cachedCameraId) return
      this@TorchModule.enabled = false
      sendEvent(TORCH_EVENT, mapOf("enabled" to false))
    }
  }

  // Compass heading from the system's fused rotation vector (magnetometer + gyroscope +
  // accelerometer, calibrated and tilt-corrected by Android). Needs no permission.
  private val sensorManager: SensorManager?
    get() = appContext.reactContext?.getSystemService(Context.SENSOR_SERVICE) as? SensorManager

  private val rotationMatrix = FloatArray(9)
  private var lastHeadingSent = 0L

  private val headingListener = object : SensorEventListener {
    override fun onSensorChanged(event: SensorEvent) {
      val now = SystemClock.elapsedRealtime()
      if (now - lastHeadingSent < 30) return // ~30 events a second is plenty
      lastHeadingSent = now
      SensorManager.getRotationMatrixFromVector(rotationMatrix, event.values)
      val r = rotationMatrix // row-major, device -> world (x east, y north, z up)
      // Flat on a table: the phone's top edge is the direction. Held upright: the back of the
      // phone (where the camera looks) is, like in most compass apps.
      val flat = abs(r[8]) > 0.75f
      val east = if (flat) r[1] else -r[2]
      val north = if (flat) r[4] else -r[5]
      var degrees = Math.toDegrees(atan2(east.toDouble(), north.toDouble()))
      if (degrees < 0) degrees += 360.0
      // Tilt: how high the phone's top edge (pitch) and right edge (roll) are above flat, in
      // degrees. Both are 0 lying flat; from the same rotation matrix, so no extra sensor.
      val pitch = Math.toDegrees(asin(r[7].toDouble().coerceIn(-1.0, 1.0)))
      val roll = Math.toDegrees(asin(r[6].toDouble().coerceIn(-1.0, 1.0)))
      sendEvent(HEADING_EVENT, mapOf("heading" to degrees, "pitch" to pitch, "roll" to roll))
    }

    override fun onAccuracyChanged(sensor: Sensor, accuracy: Int) {}
  }

  private fun stopHeading() {
    sensorManager?.unregisterListener(headingListener)
  }

  private fun findFlashCameraId(): String? {
    cachedCameraId?.let { return it }
    val manager = cameraManager ?: return null
    val withFlash = manager.cameraIdList.filter {
      manager.getCameraCharacteristics(it).get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true
    }
    val back = withFlash.firstOrNull {
      manager.getCameraCharacteristics(it).get(CameraCharacteristics.LENS_FACING) ==
        CameraCharacteristics.LENS_FACING_BACK
    }
    cachedCameraId = back ?: withFlash.firstOrNull()
    return cachedCameraId
  }

  // Brightness steps the flash unit supports; 1 means no brightness control.
  // The strength API only exists from Android 13 (API 33).
  private fun maxStrengthLevel(): Int {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return 1
    val id = findFlashCameraId() ?: return 1
    val manager = cameraManager ?: return 1
    return manager.getCameraCharacteristics(id)
      .get(CameraCharacteristics.FLASH_INFO_STRENGTH_MAXIMUM_LEVEL) ?: 1
  }

  override fun definition() = ModuleDefinition {
    Name("Torch")

    Events(TORCH_EVENT, HEADING_EVENT)

    OnCreate {
      // Resolve the id first so the callback can filter on it.
      findFlashCameraId()
      cameraManager?.registerTorchCallback(torchCallback, Handler(Looper.getMainLooper()))
    }

    OnDestroy {
      cameraManager?.unregisterTorchCallback(torchCallback)
      autoOffHandler.removeCallbacks(autoOff)
      stopHeading()
      // The alarm is left set: it should still turn the torch off if the app is closed with it on.
    }

    // Turns the torch off in `seconds` (replacing any earlier call); 0 cancels.
    Function("setAutoOff") { seconds: Double ->
      autoOffHandler.removeCallbacks(autoOff)
      val delayMs = (seconds * 1000).toLong()
      if (seconds > 0) autoOffHandler.postDelayed(autoOff, delayMs)
      appContext.reactContext?.let { TorchOffReceiver.schedule(it, if (seconds > 0) delayMs else 0) }
    }

    // Starts onHeadingChange events (degrees clockwise from magnetic north). Returns false
    // when the phone has no suitable sensor.
    Function("startHeading") {
      val manager = sensorManager ?: return@Function false
      val sensor = manager.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR) ?: return@Function false
      manager.unregisterListener(headingListener)
      manager.registerListener(
        headingListener, sensor, SensorManager.SENSOR_DELAY_GAME, Handler(Looper.getMainLooper())
      )
    }

    Function("stopHeading") {
      stopHeading()
    }

    Function("isAvailable") {
      findFlashCameraId() != null
    }

    Function("isEnabled") {
      enabled
    }

    Function("setEnabled") { on: Boolean ->
      val id = findFlashCameraId() ?: throw IllegalStateException("This device has no flashlight")
      try {
        cameraManager?.setTorchMode(id, on)
      } catch (e: CameraAccessException) {
        throw IllegalStateException("Could not access the flashlight (camera in use?)", e)
      }
    }

    Function("supportsBrightness") {
      maxStrengthLevel() > 1
    }

    // Turns the torch on at the given brightness (0..1). Devices without
    // brightness control just turn it on at their single level.
    Function("setBrightness") { fraction: Double ->
      val id = findFlashCameraId() ?: throw IllegalStateException("This device has no flashlight")
      val max = maxStrengthLevel()
      try {
        if (max > 1 && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
          val level = (fraction.coerceIn(0.0, 1.0) * max).roundToInt().coerceIn(1, max)
          cameraManager?.turnOnTorchWithStrengthLevel(id, level)
        } else {
          cameraManager?.setTorchMode(id, true)
        }
      } catch (e: CameraAccessException) {
        throw IllegalStateException("Could not access the flashlight (camera in use?)", e)
      }
    }
  }
}
