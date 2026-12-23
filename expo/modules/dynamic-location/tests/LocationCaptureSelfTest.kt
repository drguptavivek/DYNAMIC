package expo.modules.dynamiclocation

private class FakeDriver : LocationDriver {
  var now = 100_000_000_000L
  var receive: ((LocationFix) -> Unit)? = null
  var disabled: ((String) -> Unit)? = null
  var timeout: (() -> Unit)? = null
  val starts = mutableListOf<String>()
  val failures = mutableSetOf<String>()
  var stopThrows = false
  var stopCount = 0
  var timerCancelled = false
  var instantFix: LocationFix? = null
  var scheduleThrows = false
  var permissionThrows = false
  override fun nowNanos() = now
  override fun start(provider: String, receive: (LocationFix) -> Unit, disabled: (String) -> Unit) {
    starts.add(provider)
    if (permissionThrows) throw SecurityException("permission revoked")
    if (provider in failures) throw IllegalArgumentException("provider failed")
    this.receive = receive; this.disabled = disabled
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
    driver.timeout!!(); check(code == "E_LOCATION_ACCURACY")
  }
  for (action in listOf("cancel", "disabled", "timeout", "success")) test {
    val driver = FakeDriver(); driver.stopThrows = true; var settles = 0
    val capture = LocationCapture(driver, 60_000, { _, _ -> settles++ }); capture.start(listOf("gps"))
    when (action) {
      "cancel" -> capture.cancel()
      "disabled" -> driver.disabled!!("gps")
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
    driver.disabled!!("network"); check(driver.stopCount == 0)
    driver.receive!!(driver.fix()); check(result != null && driver.stopCount == 1)
  }
  println("Dynamic native location coordinator: $cases tests passed (strict accuracy, monotonic freshness, provider fallback, cancellation and teardown).")
}
