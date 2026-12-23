package expo.modules.dynamiclocation

internal data class LocationFix(
  val latitude: Double, val longitude: Double, val accuracy: Double,
  val timestamp: Double, val elapsedNanos: Long, val provider: String
)

internal interface LocationDriver {
  fun nowNanos(): Long
  fun start(provider: String, receive: (LocationFix) -> Unit, disabled: (String) -> Unit)
  fun stop()
  fun schedule(delayMs: Long, action: () -> Unit): () -> Unit
}

/** One foreground capture owns both Android providers and one native deadline. */
internal class LocationCapture(
  private val driver: LocationDriver,
  timeoutMs: Long,
  private val complete: (String?, LocationFix?) -> Unit,
  private val progress: (Double, String) -> Unit = { _, _ -> }
) {
  private val started = driver.nowNanos()
  private val deadline = started + timeoutMs.coerceIn(1, 60_000) * 1_000_000
  private val activeProviders = mutableSetOf<String>()
  private var cancelTimer: (() -> Unit)? = null
  private var finished = false
  private var bestAccuracy = Double.POSITIVE_INFINITY
  private var bestProvider = ""
  private var lastProgress = Long.MIN_VALUE

  fun start(providers: List<String>) {
    if (finished) return
    try {
      cancelTimer = driver.schedule(((deadline - driver.nowNanos()) / 1_000_000).coerceAtLeast(1)) { timeout() }
    } catch (_: Exception) {
      return finish("E_LOCATION_NATIVE")
    }
    var permissionDenied = false
    for (provider in providers.distinct()) {
      if (finished) break
      activeProviders.add(provider)
      try {
        driver.start(provider, ::receive, ::disabled)
      } catch (_: SecurityException) {
        permissionDenied = true
        activeProviders.remove(provider)
      } catch (_: Exception) {
        activeProviders.remove(provider)
      }
    }
    if (!finished && activeProviders.isEmpty()) finish(if (permissionDenied) "E_LOCATION_PERMISSION" else "E_LOCATION_PROVIDERS")
  }

  fun cancel(code: String = "E_LOCATION_CANCELLED") = finish(code)

  private fun receive(fix: LocationFix) {
    if (finished) return
    val now = driver.nowNanos()
    if (now >= deadline) return timeout()
    if (fix.provider !in activeProviders || !fix.latitude.isFinite() || fix.latitude !in -90.0..90.0 ||
      !fix.longitude.isFinite() || fix.longitude !in -180.0..180.0 || !fix.accuracy.isFinite() || fix.accuracy < 0 ||
      !fix.timestamp.isFinite() || fix.elapsedNanos <= 0 || fix.elapsedNanos < started - 1_000_000_000 ||
      fix.elapsedNanos > now + 1_000_000_000 || now - fix.elapsedNanos > 10_000_000_000) return
    if (fix.accuracy <= 25.0) return finish(null, fix)
    if (fix.accuracy < bestAccuracy) { bestAccuracy = fix.accuracy; bestProvider = fix.provider }
    if (lastProgress == Long.MIN_VALUE || now - lastProgress >= 3_000_000_000) {
      lastProgress = now
      safe { progress(bestAccuracy, bestProvider) }
    }
  }

  private fun disabled(provider: String) {
    if (finished) return
    activeProviders.remove(provider)
    if (activeProviders.isEmpty()) finish("E_LOCATION_PROVIDERS")
  }

  private fun timeout() = finish(if (bestAccuracy.isFinite()) "E_LOCATION_ACCURACY" else "E_LOCATION_TIMEOUT")

  private fun finish(code: String?, fix: LocationFix? = null) {
    if (finished) return
    finished = true
    safe { cancelTimer?.invoke() }
    safe { driver.stop() }
    complete(code, fix)
  }

  private fun safe(action: () -> Unit) { try { action() } catch (_: Exception) { } }
}
