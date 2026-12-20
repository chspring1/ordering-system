param(
  [string]$JobFile = "",
  [string]$Mode = "windows"
)

$ErrorActionPreference = "Stop"

if ($Mode -eq "list") {
  try {
    $names = @(Get-Printer | ForEach-Object { $_.Name })
  } catch {
    $names = @(Get-WmiObject -Class Win32_Printer | ForEach-Object { $_.Name })
  }
  foreach ($name in $names) {
    Write-Output $name
  }
  exit 0
}

if (-not $JobFile -or -not (Test-Path $JobFile)) {
  Write-Error "Job file not found."
  exit 1
}

$json = [System.IO.File]::ReadAllText($JobFile, [System.Text.Encoding]::UTF8)
$job = $json | ConvertFrom-Json
$lines = @($job.lines)
$copies = 1
if ($job.copies) { $copies = [int]$job.copies }

if ($Mode -eq "network") {
  $hostName = [string]$job.host
  $port = 9100
  if ($job.port) { $port = [int]$job.port }
  if (-not $hostName) {
    Write-Error "Printer host is empty."
    exit 1
  }

  $enc = [System.Text.Encoding]::GetEncoding(936)
  $stream = New-Object System.IO.MemoryStream

  function Write-Raw([byte[]]$data) {
    $stream.Write($data, 0, $data.Length)
  }

  function Write-Line([string]$text) {
    $data = $enc.GetBytes($text)
    $stream.Write($data, 0, $data.Length)
    Write-Raw ([byte[]]@(13, 10))
  }

  Write-Raw ([byte[]]@(27, 64))
  Write-Raw ([byte[]]@(27, 116, 0))
  Write-Raw ([byte[]]@(27, 33, 0))
  foreach ($line in $lines) {
    Write-Line ([string]$line)
  }
  Write-Raw ([byte[]]@(27, 33, 0))
  Write-Raw ([byte[]]@(27, 100, 3))
  Write-Raw ([byte[]]@(29, 86, 66, 0))

  $bytes = $stream.ToArray()
  $client = New-Object System.Net.Sockets.TcpClient
  try {
    $client.Connect($hostName, $port)
    $net = $client.GetStream()
    for ($i = 0; $i -lt $copies; $i++) {
      $net.Write($bytes, 0, $bytes.Length)
      $net.Flush()
    }
  } finally {
    $client.Close()
    $stream.Dispose()
  }
  Write-Output ("Sent to " + $hostName + ":" + $port)
  exit 0
}

Add-Type -AssemblyName System.Drawing
$doc = New-Object System.Drawing.Printing.PrintDocument
if ($job.printerName) {
  $doc.PrinterSettings.PrinterName = [string]$job.printerName
}
$doc.Copies = $copies

$font = New-Object System.Drawing.Font -ArgumentList @("SimSun", 9)
$brush = [System.Drawing.Brushes]::Black
$script:lineIndex = 0

$handler = [System.Drawing.Printing.PrintPageEventHandler]{
  param($sender, $e)
  $graphics = $e.Graphics
  $y = 6
  while ($script:lineIndex -lt $lines.Count) {
    $graphics.DrawString([string]$lines[$script:lineIndex], $font, $brush, 6, $y)
    $script:lineIndex += 1
    $y += 15
  }
  $e.HasMorePages = $false
}

$doc.add_PrintPage($handler)
try {
  $doc.Print()
} finally {
  $doc.remove_PrintPage($handler)
  $font.Dispose()
  $doc.Dispose()
}
Write-Output "Sent to printer."
