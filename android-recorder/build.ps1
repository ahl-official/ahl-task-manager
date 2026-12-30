# Builds ahl-recorder.apk without Gradle. Needs a JDK and the Android SDK under E:\ahl-voice\tools.
param([string]$Tools = 'E:\ahl-voice\tools')
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$env:JAVA_HOME = (Get-ChildItem "$Tools\jdk*" -Directory | Select-Object -First 1).FullName
$jdk = "$env:JAVA_HOME\bin"
$bt = (Get-ChildItem "$Tools\sdk\build-tools" -Directory | Sort-Object Name | Select-Object -Last 1).FullName
$jar = (Get-ChildItem "$Tools\sdk\platforms\*\android.jar" | Select-Object -Last 1).FullName
$out = "$Tools\..\android-build"
if (Test-Path $out) { Remove-Item -Recurse -Force $out }
New-Item -ItemType Directory -Force "$out\gen", "$out\classes", "$out\dex" | Out-Null
function Assert-Ok { if ($LASTEXITCODE -ne 0) { throw "Build step failed" } }

& "$bt\aapt2.exe" compile --dir "$here\res" -o "$out\res.zip"; Assert-Ok
& "$bt\aapt2.exe" link -o "$out\base.apk" -I $jar --manifest "$here\AndroidManifest.xml" --java "$out\gen" --min-sdk-version 29 --target-sdk-version 35 "$out\res.zip"; Assert-Ok
$sources = Get-ChildItem "$here\src", "$out\gen" -Recurse -Filter *.java | ForEach-Object FullName
& "$jdk\javac.exe" -encoding UTF-8 --release 11 -classpath $jar -d "$out\classes" $sources; Assert-Ok
$classes = Get-ChildItem "$out\classes" -Recurse -Filter *.class | ForEach-Object FullName
& "$bt\d8.bat" --min-api 29 --lib $jar --output "$out\dex" $classes; Assert-Ok
& "$jdk\jar.exe" uf "$out\base.apk" -C "$out\dex" classes.dex; Assert-Ok
& "$bt\zipalign.exe" -f 4 "$out\base.apk" "$out\aligned.apk"; Assert-Ok
$key = "$Tools\test.keystore"
if (-not (Test-Path $key)) {
    & "$jdk\keytool.exe" -genkeypair -keystore $key -storepass android -keypass android -alias test -keyalg RSA -validity 10000 -dname "CN=AHL test"; Assert-Ok
}
& "$bt\apksigner.bat" sign --ks $key --ks-pass pass:android --out "$out\ahl-recorder.apk" "$out\aligned.apk"; Assert-Ok
Write-Host "Built $out\ahl-recorder.apk"
