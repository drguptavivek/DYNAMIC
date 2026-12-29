package expo.modules.dynamiclocation

private class FakeDriver : LocationDriver {
  var now = 100_000_000_000L
  var receive: ((LocationFix) -> Unit)? = null
  var availability: ((String, Boolean) -> Unit)? = null
  var timeout: (() -> Unit)? = null
  val starts = mutableListOf<String>()
  val failures = mutableSetOf<String>()
  var stopThrows = false
  var stopCount = 0
  var timerCancelled = false
  var instantFix: LocationFix? = null
  var scheduleThrows = false
  var permissionThrows = false
  val cached = mutableMapOf<String, LocationFix>()
  val cacheReads = mutableListOf<String>()
  val disabledOnStart = mutableSetOf<String>()
  override fun nowNanos() = now
  override fun lastKnown(provider: String): LocationFix? {
    cacheReads.add(provider)
    return cached.getValue(provider) // Also exercise unavailable-cache exceptions.
  }
  override fun start(provider: String, receive: (LocationFix) -> Unit, availability: (String, Boolean) -> Unit) {
    starts.add(provider)
    if (permissionThrows) throw SecurityException("permission revoked")
    if (provider in failures) throw IllegalArgumentException("provider failed")
    this.receive = receive; this.availability = availability
    if (provider in disabledOnStart) availability(provider, false)
    instantFix?.let(receive)
  }
  override fun stop() { stopCount++; if (stopThrows) throw IllegalStateException("native cleanup failed") }
  override fun schedule(delayMs: Long, action: () -> Unit): () -> Unit {
    if (scheduleThrows) throw IllegalStateException("timer unavailable")
    check(delayMs in 1..60_000); timeout = action
    return { timerCancelled = true }
  }
  fun fix(accuracy: Double = 25.0, provider: String = "gps", elapsed: Long = now) =
    LocationFix(28.5, 77.4, accuracy, 1_798_000_000_000.0, elapsed, provider)
}

fun main() {
  var cases = 0
  fun test(run: () -> Unit) { run(); cases++ }
  val all = listOf("fused", "gps", "network")
  test {
    val driver = FakeDriver()
    driver.cached["fused"] = driver.fix(25.0, "fused", driver.now - 1_000_000_000)
    val results = mutableListOf<LocationFix?>()
    LocationCapture(driver, 60_000, { code, fix -> check(code == null); results.add(fix) }).start(all)
    check(driver.starts == all && driver.cacheReads == listOf("fused"))
    driver.timeout!!()
    driver.receive!!(driver.fix())
    check(results.single()?.provider == "fused" && driver.stopCount == 1 && driver.timerCancelled)
  }
  for (invalid in listOf("old", "future", "mismatched", "coarse", "missing", "invalid")) test {
    val driver = FakeDriver()
    driver.cached["fused"] = when (invalid) {
      "old" -> driver.fix(5.0, "fused", driver.now - 1_000_000_001)
      "future" -> driver.fix(5.0, "fused", driver.now + 1)
      "mismatched" -> driver.fix(5.0, "gps")
      "coarse" -> driver.fix(25.01, "fused")
      "missing" -> driver.fix(Double.NaN, "fused")
      else -> driver.fix(5.0, "fused").copy(longitude = 181.0)
    }
    var accepted: LocationFix? = null
    LocationCapture(driver, 60_000, { code, fix -> check(code == null); accepted = fix }).start(all)
    check(driver.cacheReads == all && accepted == null)
    driver.receive!!(driver.fix(20.0, "fused"))
    check(accepted?.provider == "fused" && driver.stopCount == 1 && driver.timerCancelled)
  }
  for (failure in listOf("disabled", "failed")) test {
    val driver = FakeDriver()
    if (failure == "disabled") driver.disabledOnStart.add("fused") else driver.failures.add("fused")
    driver.cached["fused"] = driver.fix(5.0, "fused")
    driver.cached["network"] = driver.fix(18.0, "network")
    var accepted: LocationFix? = null
    LocationCapture(driver, 60_000, { code, fix -> check(code == null); accepted = fix }).start(all)
    check(driver.cacheReads == listOf("gps", "network"))
    check(accepted?.provider == "network" && driver.stopCount == 1 && driver.timerCancelled)
  }
  test {
    val driver = FakeDriver(); val outcomes = mutableListOf<Pair<String?, LocationFix?>>()
    val capture = LocationCapture(driver, 60_000, { code, fix -> outcomes.add(code to fix) })
    capture.start(listOf("network", "gps"))
    check(driver.starts == listOf("network", "gps"))
    driver.receive!!(driver.fix(accuracy = 80.0, provider = "network")); check(outcomes.isEmpty())
    driver.receive!!(driver.fix()); check(outcomes.single().second!!.accuracy == 25.0)
    check(driver.stopCount == 1 && driver.timerCancelled)
    capture.cancel(); driver.timeout!!(); driver.receive!!(driver.fix())
    check(outcomes.size == 1 && driver.stopCount == 1)
  }
  test {
    val driver = FakeDriver(); driver.failures.add("gps"); var result: LocationFix? = null
    LocationCapture(driver, 60_000, { code, fix -> check(code == null); result = fix }).start(listOf("network", "gps"))
    driver.receive!!(driver.fix(accuracy = 15.0, provider = "network"))
    check(result!!.provider == "network" && driver.stopCount == 1)
  }
  test {
    val driver = FakeDriver(); driver.failures.add("network"); var result: LocationFix? = null
    LocationCapture(driver, 60_000, { code, fix -> check(code == null); result = fix }).start(listOf("network", "gps"))
    driver.receive!!(driver.fix()); check(result != null)
  }
  for (invalid in listOf("stale", "future", "pre-request", "unknown-provider", "missing-accuracy", "bad-coordinates")) test {
    val driver = FakeDriver(); var code: String? = null
    LocationCapture(driver, 60_000, { value, _ -> code = value }).start(listOf("gps"))
    val fix = when (invalid) {
      "stale" -> { driver.now += 11_000_000_000; driver.fix(elapsed = driver.now - 11_000_000_000) }
      "future" -> driver.fix(elapsed = driver.now + 2_000_000_000)
      "pre-request" -> driver.fix(elapsed = driver.now - 2_000_000_000)
      "unknown-provider" -> driver.fix(provider = "passive")
      "missing-accuracy" -> driver.fix(accuracy = Double.NaN)
      else -> driver.fix().copy(latitude = 100.0)
    }
    driver.receive!!(fix); check(code == null)
    driver.timeout!!(); check(code == "E_LOCATION_TIMEOUT")
  }
  test {
    val driver = FakeDriver(); val progress = mutableListOf<Pair<Double, String>>(); var code: String? = null
    LocationCapture(driver, 60_000, { value, _ -> code = value }, { accuracy, provider -> progress.add(accuracy to provider) }).start(listOf("network", "gps"))
    driver.receive!!(driver.fix(80.0, "network")); driver.receive!!(driver.fix(100.0))
    check(progress == listOf(80.0 to "network"))
    driver.now += 3_000_000_000; driver.receive!!(driver.fix(60.0))
    check(progress.last() == (60.0 to "gps"))
    driver.now += 3_000_000_000
    driver.receive!!(driver.fix(59.5))
    driver.receive!!(driver.fix(100.0, "network"))
    check(progress.size == 2)
    driver.receive!!(driver.fix(40.0))
    check(progress.size == 3 && progress.last() == (40.0 to "gps"))
    driver.timeout!!(); check(code == "E_LOCATION_ACCURACY")
  }
  for (action in listOf("cancel", "disabled", "timeout", "success")) test {
    val driver = FakeDriver(); driver.stopThrows = true; var settles = 0
    val capture = LocationCapture(driver, 60_000, { _, _ -> settles++ }); capture.start(listOf("gps"))
    when (action) {
      "cancel" -> capture.cancel()
      "disabled" -> driver.availability!!("gps", false)
      "timeout" -> driver.timeout!!()
      else -> driver.receive!!(driver.fix())
    }
    check(settles == 1 && driver.timerCancelled && driver.stopCount == 1)
  }
  test {
    val driver = FakeDriver(); var code: String? = null
    LocationCapture(driver, 60_000, { value, _ -> code = value }).start(emptyList())
    check(code == "E_LOCATION_PROVIDERS" && driver.stopCount == 1)
  }
  test {
    val driver = FakeDriver(); driver.instantFix = driver.fix(provider = "network"); var settlements = 0
    LocationCapture(driver, 60_000, { _, _ -> settlements++ }).start(listOf("network", "gps"))
    check(driver.starts == listOf("network") && settlements == 1 && driver.stopCount == 1)
  }
  test {
    val driver = FakeDriver(); var code: String? = null
    LocationCapture(driver, 60_000, { value, _ -> code = value }).start(listOf("gps"))
    driver.now += 60_000_000_000; driver.receive!!(driver.fix())
    check(code == "E_LOCATION_TIMEOUT")
  }
  for (reason in listOf("permission", "providers", "timer")) test {
    val driver = FakeDriver(); var code: String? = null
    driver.permissionThrows = reason == "permission"
    driver.scheduleThrows = reason == "timer"
    if (reason == "providers") driver.failures.addAll(listOf("network", "gps"))
    LocationCapture(driver, 60_000, { value, _ -> code = value }).start(listOf("network", "gps"))
    check(code == when (reason) {
      "permission" -> "E_LOCATION_PERMISSION"
      "timer" -> "E_LOCATION_NATIVE"
      else -> "E_LOCATION_PROVIDERS"
    })
    check(driver.stopCount == 1)
  }
  test {
    val driver = FakeDriver(); var result: LocationFix? = null
    LocationCapture(driver, 60_000, { _, fix -> result = fix }).start(listOf("network", "gps"))
    driver.availability!!("network", false); check(driver.stopCount == 0)
    driver.receive!!(driver.fix()); check(result != null && driver.stopCount == 1)
  }
  test {
    val driver = FakeDriver()
    var accepted: LocationFix? = null
    LocationCapture(driver, 60_000, { code, fix -> check(code == null); accepted = fix }).start(listOf("network", "gps"))
    driver.receive!!(driver.fix(100.0, "network"))
    driver.availability!!("gps", false)
    driver.receive!!(driver.fix(15.0))
    check(accepted == null)
    driver.availability!!("gps", true)
    driver.receive!!(driver.fix(10.0))
    check(accepted?.accuracy == 10.0 && driver.stopCount == 1 && driver.timerCancelled)
  }
  println("Dynamic native location coordinator: $cases tests passed (strict accuracy, monotonic freshness, provider fallback, cancellation and teardown).")
}
