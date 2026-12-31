# AutoZaloSMS - Install Windows LAN IP Native Host
$ErrorActionPreference = "Stop"
Write-Host ""
Write-Host "=== CAI TRINH HO TRO IP LAN AutoZaloSMS ===" -ForegroundColor Cyan
Write-Host "1. Mo chrome://extensions tren Chrome."
Write-Host "2. Tim AutoZaloSMS va sao chep ID cua tien ich."
Write-Host "3. Dan ID vao day (32 ky tu a-p)."
$extensionId = Read-Host "Chrome Extension ID"
if ($extensionId -notmatch '^[a-p]{32}$') {
  Write-Host "Extension ID khong hop le. Hay kiem tra lai ID tren chrome://extensions." -ForegroundColor Red
  Read-Host "Nhan Enter de thoat"
  exit 1
}
$sourceHost = Join-Path $PSScriptRoot "native-host.ps1"
if (-not (Test-Path $sourceHost)) {
  Write-Host "Khong tim thay native-host.ps1. Hay giai nen day du file ZIP truoc." -ForegroundColor Red
  Read-Host "Nhan Enter de thoat"
  exit 1
}
$installDir = Join-Path $env:LOCALAPPDATA "AutoZaloSMS\NativeHost"
New-Item -ItemType Directory -Path $installDir -Force | Out-Null
$hostScript = Join-Path $installDir "native-host.ps1"
Copy-Item -LiteralPath $sourceHost -Destination $hostScript -Force
$powerShell = Join-Path $env:SystemRoot "System32\WindowsPowerShell\v1.0\powershell.exe"
$manifest = @{
  name = "com.AutoZaloSMS.localip"
  description = "AutoZaloSMS local IPv4 helper"
  path = $powerShell
  type = "stdio"
  allowed_origins = @("chrome-extension://$extensionId/")
  args = @("-NoLogo","-NoProfile","-NonInteractive","-ExecutionPolicy","Bypass","-WindowStyle","Hidden","-File",$hostScript)
}
$manifestPath = Join-Path $installDir "com.AutoZaloSMS.localip.json"
$manifestJson = $manifest | ConvertTo-Json -Depth 5
[System.IO.File]::WriteAllText($manifestPath, $manifestJson, (New-Object System.Text.UTF8Encoding($false)))
$registryPaths = @(
  "HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.AutoZaloSMS.localip",
  "HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\com.AutoZaloSMS.localip"
)
foreach ($registryPath in $registryPaths) {
  New-Item -Path $registryPath -Force | Out-Null
  Set-Item -Path $registryPath -Value $manifestPath
}
Write-Host ""
Write-Host "Cai dat thanh cong. Hay dong hoan toan va mo lai Chrome." -ForegroundColor Green
Write-Host "IP LAN se duoc doc truc tiep tu Windows, khong su dung Machine ID hay IP cong cong."
Read-Host "Nhan Enter de dong"
