param(
  [switch]$SkipAutoInstall
)

$ErrorActionPreference = "Stop"

function Write-Step($msg) {
  Write-Host "`n==> $msg" -ForegroundColor Cyan
}

function Test-TcpPort([string]$HostName, [int]$Port) {
  try {
    $client = New-Object System.Net.Sockets.TcpClient
    $asyncResult = $client.BeginConnect($HostName, $Port, $null, $null)
    $ok = $asyncResult.AsyncWaitHandle.WaitOne(1000, $false)
    if (-not $ok) {
      $client.Close()
      return $false
    }
    $client.EndConnect($asyncResult)
    $client.Close()
    return $true
  } catch {
    return $false
  }
}

function Start-ServiceIfExists([string[]]$Patterns) {
  $services = Get-Service | Where-Object {
    $name = $_.Name.ToLowerInvariant()
    $displayName = $_.DisplayName.ToLowerInvariant()
    $matched = $false
    foreach ($p in $Patterns) {
      $lp = $p.ToLowerInvariant()
      if ($name -like "*$lp*" -or $displayName -like "*$lp*") {
        $matched = $true
      }
    }
    $matched
  }

  foreach ($svc in $services) {
    if ($svc.Status -ne "Running") {
      try {
        Start-Service -Name $svc.Name
      } catch {
        # ignore and continue trying other service candidates
      }
    }
  }
}

function Get-PostgresService() {
  return Get-CimInstance Win32_Service -ErrorAction SilentlyContinue | Where-Object {
    $_.Name -match "postgres" -or $_.DisplayName -match "PostgreSQL"
  } | Select-Object -First 1
}

function Get-PostgresPgCtlCandidate([string]$ServicePathName) {
  if ([string]::IsNullOrWhiteSpace($ServicePathName)) {
    return $null
  }

  $match = [regex]::Match($ServicePathName, '"([^"]*pg_ctl\.exe)"')
  if (-not $match.Success) {
    return $null
  }

  $candidate = $match.Groups[1].Value
  if (Test-Path $candidate) {
    return $candidate
  }

  return $null
}

function Get-PostgresDataDirCandidate([string]$ServicePathName) {
  if ([string]::IsNullOrWhiteSpace($ServicePathName)) {
    return $null
  }

  $match = [regex]::Match($ServicePathName, '-D\s+"([^"]+)"')
  if (-not $match.Success) {
    return $null
  }

  $candidate = $match.Groups[1].Value
  if (Test-Path $candidate) {
    return $candidate
  }

  return $null
}

function Ensure-PostgresListening() {
  $postgresService = Get-PostgresService
  if ($postgresService) {
    try {
      $serviceController = Get-Service -Name $postgresService.Name -ErrorAction Stop
      if ($serviceController.StartType -eq "Disabled") {
        Set-Service -Name $postgresService.Name -StartupType Manual
      }
    } catch {
      # continue with other startup strategies
    }
  }

  Start-ServiceIfExists @("postgres", "postgresql")
  if (Test-TcpPort "127.0.0.1" 5432) {
    return
  }

  $pgCtl = Get-PostgresPgCtlCandidate $postgresService.PathName
  $dataDir = Get-PostgresDataDirCandidate $postgresService.PathName
  if ($pgCtl -and $dataDir) {
    try {
      & $pgCtl start -D $dataDir -w | Out-Null
    } catch {
      # leave final failure to the caller's explicit port check
    }
  }
}

function Get-RedisServerVersion() {
  $cliCandidates = @(
    "C:\Program Files\Memurai\memurai-cli.exe",
    "C:\Program Files\Redis\redis-cli.exe"
  )

  foreach ($cli in $cliCandidates) {
    if (-not (Test-Path $cli)) {
      continue
    }

    try {
      $info = & $cli INFO SERVER 2>$null
      $line = $info | Where-Object { $_ -like "redis_version:*" } | Select-Object -First 1
      if ($line) {
        return ($line -replace "^redis_version:", "").Trim()
      }
    } catch {
      # continue with other cli candidates
    }
  }

  return $null
}

function Test-RedisVersionAtLeast([string]$Version, [Version]$MinimumVersion) {
  if (-not $Version) {
    return $false
  }

  try {
    $normalized = $Version -replace "[^0-9\.].*$", ""
    $currentVersion = [Version]$normalized
    return $currentVersion -ge $MinimumVersion
  } catch {
    return $false
  }
}

function Ensure-WingetPackage([string]$PackageId, [string]$OverrideArgs = "") {
  if ($SkipAutoInstall) {
    return
  }

  if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
    return
  }

  $installCmd = @(
    "install",
    "--id", $PackageId,
    "-e",
    "--accept-package-agreements",
    "--accept-source-agreements",
    "--silent"
  )

  if ($OverrideArgs -ne "") {
    $installCmd += @("--override", $OverrideArgs)
  }

  & winget @installCmd
}

$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

Write-Step "Preparing .env"
if (-not (Test-Path ".env")) {
  Copy-Item ".env.example" ".env"
}

Write-Step "Ensuring PostgreSQL (localhost:5432)"
if (-not (Test-TcpPort "127.0.0.1" 5432)) {
  Ensure-PostgresListening
}
if (-not (Test-TcpPort "127.0.0.1" 5432)) {
  Ensure-WingetPackage "PostgreSQL.PostgreSQL.17" "--mode unattended --unattendedmodeui none --superpassword postgres --servicename postgresql-x64-17 --servicepassword postgres"
  Start-Sleep -Seconds 3
  Ensure-PostgresListening
}
if (-not (Test-TcpPort "127.0.0.1" 5432)) {
  throw "PostgreSQL is not running on localhost:5432. Start it first, then rerun npm run start:one-click."
}

Write-Step "Ensuring Redis (localhost:6379)"
$minimumRedisVersion = [Version]"5.0.0"
$redisVersion = $null

if (Test-TcpPort "127.0.0.1" 6379) {
  $redisVersion = Get-RedisServerVersion
}

if (-not (Test-RedisVersionAtLeast $redisVersion $minimumRedisVersion)) {
  try {
    Stop-Service -Name Redis -Force -ErrorAction SilentlyContinue
    Set-Service -Name Redis -StartupType Manual -ErrorAction SilentlyContinue
  } catch {}

  Start-Sleep -Seconds 1
  Start-ServiceIfExists @("memurai")

  if (-not (Test-TcpPort "127.0.0.1" 6379)) {
    Ensure-WingetPackage "Memurai.MemuraiDeveloper"
    Start-Sleep -Seconds 3
    Start-ServiceIfExists @("memurai")
  }

  $redisVersion = Get-RedisServerVersion
}

if (-not (Test-TcpPort "127.0.0.1" 6379)) {
  throw "Redis-compatible server is not running on localhost:6379. Start Memurai/Redis >= 5 first, then rerun npm run start:one-click."
}

if (-not (Test-RedisVersionAtLeast $redisVersion $minimumRedisVersion)) {
  throw "Detected Redis-compatible server version '$redisVersion', but BullMQ requires >= 5.0.0. Install or start Memurai/Redis >= 5, then rerun npm run start:one-click."
}

Write-Step "Installing npm dependencies"
if (-not (Test-Path "node_modules")) {
  npm install
}

Write-Step "Generating Prisma client"
npm run db:generate

Write-Step "Syncing database schema"
# This repo currently doesn't include prisma/migrations; use db push to ensure tables exist.
npm run db:push

Write-Step "Starting web + api + worker"
npm run dev
