package expo.modules.dynamiclocation

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class DynamicLocationModule : Module() {
  private val handler = Handler(Looper.getMainLooper())
  private var activeId: String? = null
  private var active: LocationCapture? = null

  override fun definition() = ModuleDefinition {
    Name("DynamicLocation")
    Events("onProgress")

    AsyncFunction("captureAsync") { requestId: String, timeoutMs: Double, promise: Promise ->
      capture(requestId, timeoutMs, promise)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("cancelCapture") { requestId: String ->
      if (requestId == activeId) active?.cancel()
    }.runOnQueue(Queues.MAIN)

    OnActivityEntersBackground { cancelCurrent() }
    OnActivityDestroys { cancelCurrent() }
    OnDestroy { cancelCurrent() }
  }

  private fun cancelCurrent() {
    val capture = active
    handler.post { capture?.cancel() }
  }

  private fun capture(requestId: String, timeoutMs: Double, promise: Promise) {
    val context = appContext.reactContext
    if (requestId.isBlank() || requestId.length > 128) {
      promise.reject("E_LOCATION_NATIVE", "Invalid capture request", null)
      return
    }
    val activity = appContext.currentActivity
    val resumed = (activity as? LifecycleOwner)?.lifecycle?.currentState == Lifecycle.State.RESUMED
    if (context == null || !resumed || activity == null || activity.isFinishing || activity.isDestroyed) {
      promise.reject("E_LOCATION_CANCELLED", "Location capture requires the foreground app", null)
      return
    }
    if (context.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
      promise.reject("E_LOCATION_PERMISSION", "Precise location permission is required", null)
      return
    }
    active?.cancel()
    val manager = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager
    if (manager == null) {
      promise.reject("E_LOCATION_PROVIDERS", "Android location providers are unavailable", null)
      return
    }
    val providers = listOf(LocationManager.NETWORK_PROVIDER, LocationManager.GPS_PROVIDER).filter { provider ->
      try { manager.isProviderEnabled(provider) } catch (_: Exception) { false }
    }
    if (providers.isEmpty()) {
      promise.reject("E_LOCATION_PROVIDERS", "Enable device Location/GPS", null)
      return
    }
    val driver = AndroidLocationDriver(manager, handler)
    lateinit var capture: LocationCapture
    capture = LocationCapture(driver, if (timeoutMs.isFinite()) timeoutMs.toLong() else 60_000, { code, fix ->
      if (active === capture) { active = null; activeId = null }
      if (code != null) promise.reject(code, code, null)
      else if (fix != null) promise.resolve(mapOf(
        "requestId" to requestId,
        "timestamp" to fix.timestamp,
        "provider" to fix.provider,
        "coords" to mapOf("latitude" to fix.latitude, "longitude" to fix.longitude, "accuracy" to fix.accuracy)
      ))
    }, { accuracy, provider ->
      sendEvent("onProgress", mapOf("requestId" to requestId, "accuracy" to accuracy, "provider" to provider))
    })
    activeId = requestId
    active = capture
    capture.start(providers)
  }
}

private class AndroidLocationDriver(private val manager: LocationManager, private val handler: Handler) : LocationDriver {
  private var receive: ((LocationFix) -> Unit)? = null
  private var availability: ((String, Boolean) -> Unit)? = null
  private val listener = object : LocationListener {
    override fun onLocationChanged(location: Location) {
      receive?.invoke(LocationFix(location.latitude, location.longitude,
        if (location.hasAccuracy()) location.accuracy.toDouble() else Double.NaN,
        location.time.toDouble(), location.elapsedRealtimeNanos, location.provider ?: "unknown"))
    }
    override fun onProviderDisabled(provider: String) { availability?.invoke(provider, false) }
    override fun onProviderEnabled(provider: String) { availability?.invoke(provider, true) }
    @Deprecated("Legacy Android callback")
    override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) { }
  }

  override fun nowNanos() = SystemClock.elapsedRealtimeNanos()

  @Suppress("MissingPermission")
  override fun start(provider: String, receive: (LocationFix) -> Unit, availability: (String, Boolean) -> Unit) {
    this.receive = receive
    this.availability = availability
    manager.requestLocationUpdates(provider, 1_000L, 0f, listener, Looper.getMainLooper())
  }

  override fun stop() {
    receive = null
    availability = null
    manager.removeUpdates(listener)
  }

  override fun schedule(delayMs: Long, action: () -> Unit): () -> Unit {
    val runnable = Runnable { action() }
    handler.postDelayed(runnable, delayMs)
    return { handler.removeCallbacks(runnable) }
  }
}
