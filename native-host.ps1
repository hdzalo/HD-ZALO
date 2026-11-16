# HD ZALO Windows Native Messaging Host
# Communicates with the Chrome extension using the 4-byte length-prefixed JSON protocol.
$ErrorActionPreference = "SilentlyContinue"
$stdin = [Console]::OpenStandardInput()
$stdout = [Console]::OpenStandardOutput()

function Get-PrivateIPv4 {
  $routes = @(Get-NetRoute -AddressFamily IPv4 -DestinationPrefix "0.0.0.0/0" | Sort-Object RouteMetric, InterfaceMetric)
  foreach ($route in $routes) {
    $addresses = @(Get-NetIPAddress -AddressFamily IPv4 -InterfaceIndex $route.InterfaceIndex |
      Where-Object { $_.AddressState -eq "Preferred" -and $_.IPAddress -notlike "169.254.*" -and $_.IPAddress -ne "127.0.0.1" })
    foreach ($entry in $addresses) {
      $ip = [string]$entry.IPAddress
      if ($ip -match '^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)') { return $ip }
    }
  }
  $fallback = @(Get-NetIPAddress -AddressFamily IPv4 |
    Where-Object { $_.AddressState -eq "Preferred" -and $_.IPAddress -notlike "169.254.*" -and $_.IPAddress -ne "127.0.0.1" } |
    Sort-Object InterfaceMetric)
  foreach ($entry in $fallback) {
    $ip = [string]$entry.IPAddress
    if ($ip -match '^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)') { return $ip }
  }
  return $null
}

function Send-Response($object) {
  $json = ConvertTo-Json -InputObject $object -Compress
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
  $header = [BitConverter]::GetBytes([int]$bytes.Length)
  $stdout.Write($header, 0, 4)
  $stdout.Write($bytes, 0, $bytes.Length)
  $stdout.Flush()
}

while ($true) {
  $header = New-Object byte[] 4
  $read = $stdin.Read($header, 0, 4)
  if ($read -le 0) { break }
  while ($read -lt 4) {
    $n = $stdin.Read($header, $read, 4 - $read)
    if ($n -le 0) { exit }
    $read += $n
  }
  $length = [BitConverter]::ToInt32($header, 0)
  if ($length -le 0 -or $length -gt 1048576) { break }
  $payload = New-Object byte[] $length
  $offset = 0
  while ($offset -lt $length) {
    $n = $stdin.Read($payload, $offset, $length - $offset)
    if ($n -le 0) { exit }
    $offset += $n
  }
  try {
    $request = [System.Text.Encoding]::UTF8.GetString($payload) | ConvertFrom-Json
    if ($request.action -eq "get-local-ipv4") {
      $ip = Get-PrivateIPv4
      if ($ip) { Send-Response @{ ok = $true; ip = $ip } }
      else { Send-Response @{ ok = $false; error = "Không tìm thấy IP LAN IPv4 riêng trên máy." } }
    } else {
      Send-Response @{ ok = $false; error = "Yêu cầu không được hỗ trợ." }
    }
  } catch {
    Send-Response @{ ok = $false; error = "Không thể đọc IP LAN trên Windows." }
  }
}
