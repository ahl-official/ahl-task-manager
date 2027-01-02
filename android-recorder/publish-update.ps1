# Sends the signed app to the server, so phones offer it as an update.
# 1. Raise versionCode in AndroidManifest.xml   2. build.ps1 -Release   3. this script
param([string]$Notes = '', [string]$Tools = 'E:\ahl-voice\tools')
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$apk = (Resolve-Path "$Tools\..\android-build\ahl-record.apk").Path
$bt = (Get-ChildItem "$Tools\sdk\build-tools" -Directory | Sort-Object Name | Select-Object -Last 1).FullName

# The number is read from the app itself, so it cannot disagree with what is uploaded.
$badging = & "$bt\aapt2.exe" dump badging $apk
if (-not ("$badging" -match "versionCode='(\d+)'")) { throw 'Could not read the version from the app' }
$version = [int]$Matches[1]

$info = "$env:TEMP\ahl-latest.json"
[IO.File]::WriteAllText($info, (@{ versionCode = $version; notes = $Notes } | ConvertTo-Json))

Set-Location "$here\..\cloudflare"
npx wrangler r2 object put ahl-drafts-recording/app/ahl-record.apk --file $apk --remote
if ($LASTEXITCODE -ne 0) { throw 'Upload failed' }
# Announced only after the app itself is there.
npx wrangler r2 object put ahl-drafts-recording/app/latest.json --file $info --remote
if ($LASTEXITCODE -ne 0) { throw 'Upload failed' }
Write-Host "Published version $version"
