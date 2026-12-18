param(
    [switch]$SkipWeb,
    [switch]$SkipTests,
    [switch]$Install
)

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$env:JAVA_HOME = 'D:\Android\jdk17'
$env:ANDROID_HOME = 'D:\Android\sdk'
$env:ANDROID_SDK_ROOT = 'D:\Android\sdk'
$env:GRADLE_USER_HOME = 'D:\Android\.gradle'
$gradle = 'D:\Android\gradle-8.7\bin\gradle.bat'

if (-not $SkipWeb) {
    Write-Host "=== [1/3] Building React Web UI into assets/www ===" -ForegroundColor Cyan
    Push-Location "$root\web"
    npm run build
    if ($LASTEXITCODE -ne 0) { Pop-Location; exit 1 }
    Pop-Location
}

Push-Location $root
if (-not $SkipTests) {
    Write-Host "=== [2/3] Running JVM Unit Tests ===" -ForegroundColor Cyan
    & $gradle testDebugUnitTest --no-daemon
    if ($LASTEXITCODE -ne 0) { Pop-Location; exit 1 }
}

Write-Host "=== [3/3] Assembling Android Debug APK ===" -ForegroundColor Cyan
& $gradle assembleDebug --no-daemon
if ($LASTEXITCODE -ne 0) { Pop-Location; exit 1 }
Pop-Location

$apk = "$root\app\build\outputs\apk\debug\app-debug.apk"
$copy = "$root\MochiAgent-debug.apk"
Copy-Item -Force $apk $copy
$mb = [math]::Round((Get-Item $copy).Length / 1MB, 2)
Write-Host "DONE! APK ready: $copy ($mb MB)" -ForegroundColor Green

if ($Install) {
    $adb = if (Test-Path 'D:\Android\sdk\platform-tools\adb.exe') { 'D:\Android\sdk\platform-tools\adb.exe' } else { 'D:\leidian\LDPlayer14\adb.exe' }
    Write-Host "Installing via $adb ..." -ForegroundColor Cyan
    & $adb install -r $copy
}
