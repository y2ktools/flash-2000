package expo.modules.torch

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.os.SystemClock

/**
 * Turns the torch off when the auto-off alarm goes off. An alarm because Android freezes an app
 * about a minute after it goes to the background, and a frozen app's timers don't run; the system
 * wakes the app for an alarm. A plain (inexact) alarm needs no permission, but Android may deliver
 * it late, so TorchModule also keeps an exact in-process timer for while the app isn't frozen.
 */
class TorchOffReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    turnOff(context)
  }

  companion object {
    fun turnOff(context: Context) {
      val manager = context.getSystemService(Context.CAMERA_SERVICE) as? CameraManager ?: return
      try {
        val id = manager.cameraIdList.firstOrNull {
          manager.getCameraCharacteristics(it).get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true
        } ?: return
        manager.setTorchMode(id, false)
      } catch (e: Exception) {
        // Another app has the camera: the torch is off or out of our hands anyway.
      }
    }

    private fun pendingIntent(context: Context): PendingIntent =
      PendingIntent.getBroadcast(
        context,
        0,
        Intent(context, TorchOffReceiver::class.java),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
      )

    /** Sets the alarm `delayMs` from now (replacing an earlier one), or cancels it for 0. */
    fun schedule(context: Context, delayMs: Long) {
      val alarms = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
      val intent = pendingIntent(context)
      if (delayMs <= 0) {
        alarms.cancel(intent)
        return
      }
      // Inexact but allowed in Doze, and needs no permission (exact alarms would).
      alarms.setAndAllowWhileIdle(
        AlarmManager.ELAPSED_REALTIME_WAKEUP,
        SystemClock.elapsedRealtime() + delayMs,
        intent
      )
    }
  }
}
