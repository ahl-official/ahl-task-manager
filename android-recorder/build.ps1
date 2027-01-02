# Builds ahl-recorder.apk without Gradle. Needs a JDK and the Android SDK under E:\ahl-voice\tools.
# -Release signs with your own key and asks for its password; without it, a throwaway test key is used.
param([string]$Tools = 'E:\ahl-voice\tools', [switch]$Release)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$env:JAVA_HOME = (Get-ChildItem "$Tools\jdk*" -Directory | Select-Object -First 1).FullName
$jdk = "$env:JAVA_HOME\bin"
$bt = (Get-ChildItem "$Tools\sdk\build-tools" -Directory | Sort-Object Name | Select-Object -Last 1).FullName
$jar = (Get-ChildItem "$Tools\sdk\platforms\*\android.jar" | Select-Object -Last 1).FullName
$out = "$Tools\..\android-build"
# Clear only the in-between files, so building one version never deletes the other's finished app.
foreach ($old in 'gen', 'classes', 'dex', 'res.zip', 'base.apk', 'aligned.apk') { if (Test-Path "$out\$old") { Remove-Item -Recurse -Force "$out\$old" } }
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
if ($Release) {
    # Kept outside the repository. Lose it or its password and the app can only be replaced by uninstalling.
    $key = "$Tools\..\release.keystore"
    if (-not (Test-Path $key)) {
        Write-Host 'Making your signing key. Choose a long password and save it somewhere safe.'
        & "$jdk\keytool.exe" -genkeypair -keystore $key -alias ahl -keyalg RSA -keysize 4096 -validity 10000 -dname "CN=American Hairline"; Assert-Ok
    }
    & "$bt\apksigner.bat" sign --ks $key --ks-key-alias ahl --out "$out\ahl-record.apk" "$out\aligned.apk"; Assert-Ok
    Write-Host "Built $out\ahl-record.apk"
} else {
    $key = "$Tools\test.keystore"
    if (-not (Test-Path $key)) {
        & "$jdk\keytool.exe" -genkeypair -keystore $key -storepass android -keypass android -alias test -keyalg RSA -validity 10000 -dname "CN=AHL test"; Assert-Ok
    }
    & "$bt\apksigner.bat" sign --ks $key --ks-pass pass:android --out "$out\ahl-recorder.apk" "$out\aligned.apk"; Assert-Ok
    Write-Host "Built $out\ahl-recorder.apk"
}
