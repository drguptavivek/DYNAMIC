$ErrorActionPreference = 'Stop'
# Uses the existing Android/Gradle toolchain only; never downloads dependencies.
$cacheRoot = Join-Path $env:USERPROFILE '.gradle/caches/modules-2/files-2.1'
$compilerPaths = @(
  'org.jetbrains.kotlin/kotlin-compiler-embeddable/2.1.20',
  'org.jetbrains.kotlin/kotlin-stdlib/2.1.20',
  'org.jetbrains.kotlin/kotlin-script-runtime/2.1.20',
  'org.jetbrains.kotlin/kotlin-reflect',
  'org.jetbrains.intellij.deps/trove4j/1.0.20200330',
  'org.jetbrains/annotations',
  'org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.8.0'
)
$compilerJars = @($compilerPaths | ForEach-Object {
  Get-ChildItem -LiteralPath (Join-Path $cacheRoot $_) -Recurse -Filter '*.jar' -ErrorAction SilentlyContinue |
    Select-Object -ExpandProperty FullName
})
$stdlib = Get-ChildItem -LiteralPath (Join-Path $cacheRoot 'org.jetbrains.kotlin/kotlin-stdlib/2.1.20') -Recurse -Filter '*.jar' |
  Select-Object -First 1 -ExpandProperty FullName
$java = Join-Path ${env:ProgramFiles} 'Android/Android Studio/jbr/bin/java.exe'
$testOut = Join-Path $env:TEMP 'dynamic-location-native-tests'
New-Item -ItemType Directory -Path $testOut -Force | Out-Null
& $java -cp ($compilerJars -join ';') org.jetbrains.kotlin.cli.jvm.K2JVMCompiler -no-stdlib -no-reflect -classpath $stdlib -d $testOut `
  (Join-Path $PSScriptRoot '../android/src/main/java/expo/modules/dynamiclocation/LocationCapture.kt') `
  (Join-Path $PSScriptRoot 'LocationCaptureSelfTest.kt')
if ($LASTEXITCODE -ne 0) { throw 'Kotlin capture test compilation failed' }
& $java -cp ($testOut + ';' + $stdlib) expo.modules.dynamiclocation.LocationCaptureSelfTestKt
if ($LASTEXITCODE -ne 0) { throw 'Kotlin capture tests failed' }
