<#
.SYNOPSIS
  Phase 10 live smoke through the Vite proxy (isolated harness).

.DESCRIPTION
  Starts two owned child processes and nothing else:
    * backend : java -jar backend\target\bloomly-backend-1.0.0.jar with SPRING_PROFILES_ACTIVE=h2 (in-memory H2,
                discarded when the process exits), AI_PROVIDER=none and PORT=8091
    * vite    : node node_modules\vite\bin\vite.js --host 127.0.0.1 --port 5173 --strictPort
                with BLOOMLY_API=http://localhost:8091 (the variable name read by frontend\vite.config.ts)
  Every request goes through http://localhost:5173/api. Each child writes to its own log in a fresh temp folder.
  Startup and total hard timeouts apply. The finally block kills only the two captured PIDs and their process
  trees (taskkill /T /F /PID), never by name or port, and then verifies they are gone.
  The script only ever looks at its two owned ports (the backend port and the Vite port set below).

  Exit code: 0 when every step and assertion passed, 1 otherwise.

.PARAMETER StartupTimeoutSec
  Hard limit for both children to start and for health to answer through the proxy.
.PARAMETER TotalTimeoutSec
  Hard limit for the whole run (startup + assertions), checked between steps and inside wait loops.
.PARAMETER InduceStartupFailure
  Probes a path that never reports healthy, so startup times out. Proves cleanup still kills both owned trees.
.PARAMETER LifecycleOnly
  Start, probe health, clean up. Skips the Phase 10 sections.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\phase10-smoke.ps1
#>
param(
    [int]$StartupTimeoutSec = 120,
    [int]$TotalTimeoutSec = 600,
    [switch]$InduceStartupFailure,
    [switch]$LifecycleOnly
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

# --- Fixed isolation constants (not parameters on purpose) ---
$BackendPort = 8091
$VitePort = 5173
$ApiBase = "http://localhost:$VitePort/api"
$BackendUrl = "http://localhost:$BackendPort"
$HealthPath = '/health'
if ($InduceStartupFailure) { $HealthPath = '/__phase10_smoke_missing_health__' }

$Root = Split-Path -Parent $PSScriptRoot
if (-not $Root) { $Root = (Get-Location).Path }
$BackendJar = Join-Path $Root 'backend\target\bloomly-backend-1.0.0.jar'
$FrontendDir = Join-Path $Root 'frontend'
$ViteJs = Join-Path $FrontendDir 'node_modules\vite\bin\vite.js'

$LogDir = Join-Path ([System.IO.Path]::GetTempPath()) ("bloomly-phase10-smoke-" + (Get-Date -Format 'yyyyMMdd-HHmmss') + "-$PID")
$Logs = [ordered]@{
    BackendOut = Join-Path $LogDir 'backend.log'
    BackendErr = Join-Path $LogDir 'backend.err'
    ViteOut    = Join-Path $LogDir 'vite.log'
    ViteErr    = Join-Path $LogDir 'vite.err'
    BuildOut   = Join-Path $LogDir 'build.log'
    BuildErr   = Join-Path $LogDir 'build.err'
    PreviewOut = Join-Path $LogDir 'preview.log'
    PreviewErr = Join-Path $LogDir 'preview.err'
}

$script:Failures = New-Object System.Collections.Generic.List[string]
$script:Passes = 0
$script:Clock = [System.Diagnostics.Stopwatch]::StartNew()
$script:Owned = [ordered]@{}   # name -> System.Diagnostics.Process
$script:StoppedTrees = @{}  # name -> PIDs recorded when an owned tree was stopped early (still verified in cleanup)

# ============================================================================================================
# Helpers
# ============================================================================================================

function Write-Step([string]$Message) {
    $t = '{0,6:N1}s' -f $script:Clock.Elapsed.TotalSeconds
    Write-Host "[$t] $Message"
}

function Add-Failure([string]$Message) {
    $script:Failures.Add($Message)
    Write-Host "  FAIL: $Message" -ForegroundColor Red
}

function Assert-True([bool]$Condition, [string]$Message) {
    if ($Condition) {
        $script:Passes++
        Write-Host "  ok  : $Message" -ForegroundColor Green
    } else {
        Add-Failure $Message
    }
    return $Condition
}

function Get-RemainingTotalSec {
    return [math]::Max(0, $TotalTimeoutSec - [int]$script:Clock.Elapsed.TotalSeconds)
}

function Assert-TotalTime([string]$Where) {
    if ($script:Clock.Elapsed.TotalSeconds -ge $TotalTimeoutSec) {
        throw "Total timeout of $TotalTimeoutSec s exceeded ($Where)"
    }
}

function Get-ListeningPids([int[]]$Ports) {
    # Only ever called with the two owned ports.
    $c = Get-NetTCPConnection -LocalPort $Ports -State Listen -ErrorAction SilentlyContinue
    if (-not $c) { return @() }
    return @($c | Select-Object LocalAddress, LocalPort, OwningProcess)
}

function Read-ResponseText($Stream) {
    if ($null -eq $Stream) { return '' }
    $reader = New-Object System.IO.StreamReader($Stream, [System.Text.Encoding]::UTF8)
    try { return $reader.ReadToEnd() } finally { $reader.Dispose() }
}

function Get-Prop($Object, [string]$Name) {
    # StrictMode-safe property read: $null when the object or the property is missing.
    if ($null -eq $Object -or $null -eq $Object.PSObject.Properties[$Name]) { return $null }
    return $Object.PSObject.Properties[$Name].Value
}

<#
  Calls the backend through the Vite proxy. Path is relative to /api, for example '/health'.
  Returns @{ Status = <int, 0 when no HTTP response>; Text = <string>; Json = <object or $null>;
             Headers = <hashtable, lower-case names>; Error = <string> }.
  Never throws for HTTP error statuses.
#>
function Invoke-Api {
    param(
        [ValidateSet('GET', 'POST', 'PUT', 'PATCH', 'DELETE')][string]$Method = 'GET',
        [Parameter(Mandatory = $true)][string]$Path,
        $Body = $null,
        [string]$Token = $null,
        [int]$TimeoutSec = 15,
        [hashtable]$ExtraHeaders = $null
    )
    $uri = $ApiBase + $Path
    $headers = @{ Accept = 'application/json' }
    if ($null -ne $ExtraHeaders) { foreach ($k in $ExtraHeaders.Keys) { $headers[$k] = [string]$ExtraHeaders[$k] } }
    if ($Token) { $headers['Authorization'] = "Bearer $Token" }
    $req = @{ Uri = $uri; Method = $Method; Headers = $headers; TimeoutSec = $TimeoutSec; UseBasicParsing = $true }
    if ($null -ne $Body) {
        $json = if ($Body -is [string]) { $Body } else { ConvertTo-Json -InputObject $Body -Depth 30 -Compress }
        $req['Body'] = [System.Text.Encoding]::UTF8.GetBytes($json)
        $req['ContentType'] = 'application/json; charset=utf-8'
    }
    $result = @{ Status = 0; Text = ''; Json = $null; Headers = @{}; Error = $null }
    try {
        if ($PSVersionTable.PSVersion.Major -ge 7) {
            $req['SkipHttpErrorCheck'] = $true
            $resp = Invoke-WebRequest @req
            $result.Status = [int]$resp.StatusCode
            $result.Text = [string]$resp.Content
            foreach ($k in @($resp.Headers.Keys)) { $result.Headers[([string]$k).ToLowerInvariant()] = @($resp.Headers[$k]) -join ',' }
        } else {
            $resp = Invoke-WebRequest @req
            $result.Status = [int]$resp.StatusCode
            $result.Text = Read-ResponseText $resp.RawContentStream
            foreach ($k in @($resp.Headers.Keys)) { $result.Headers[([string]$k).ToLowerInvariant()] = @($resp.Headers[$k]) -join ',' }
        }
    } catch [System.Net.WebException] {
        $result.Error = $_.Exception.Message
        $r = $_.Exception.Response
        if ($null -ne $r) {
            $result.Status = [int]$r.StatusCode
            try { $result.Text = Read-ResponseText ($r.GetResponseStream()) } catch { }
            try { foreach ($k in @($r.Headers.AllKeys)) { $result.Headers[([string]$k).ToLowerInvariant()] = [string]$r.Headers[$k] } } catch { }
        }
    } catch {
        $result.Error = $_.Exception.Message
    }
    if ($result.Text -and $result.Text.Trim().Length -gt 0) {
        try { $result.Json = ConvertFrom-Json -InputObject $result.Text } catch { }
    }
    return $result
}

function Start-OwnedProcess {
    param(
        [string]$Name, [string]$FilePath, [string[]]$Arguments, [string]$WorkingDirectory,
        [hashtable]$Environment, [string]$StdOut, [string]$StdErr
    )
    # Set the child environment for this launch only and restore the previous values right after.
    $saved = @{}
    foreach ($k in $Environment.Keys) {
        $saved[$k] = [Environment]::GetEnvironmentVariable($k, 'Process')
        [Environment]::SetEnvironmentVariable($k, [string]$Environment[$k], 'Process')
    }
    try {
        $p = Start-Process -FilePath $FilePath -ArgumentList $Arguments -WorkingDirectory $WorkingDirectory `
            -RedirectStandardOutput $StdOut -RedirectStandardError $StdErr -NoNewWindow -PassThru
    } finally {
        foreach ($k in $saved.Keys) { [Environment]::SetEnvironmentVariable($k, $saved[$k], 'Process') }
    }
    $null = $p.Handle   # cache the handle so HasExited/ExitCode stay readable
    $script:Owned[$Name] = $p
    Write-Step "started $Name PID $($p.Id)"
    return $p
}

function Assert-OwnedAlive {
    foreach ($name in $script:Owned.Keys) {
        $p = $script:Owned[$name]
        if ($p.HasExited) { throw "$name (PID $($p.Id)) exited early with code $($p.ExitCode)" }
    }
}

function Wait-Healthy {
    param([int]$TimeoutSec)
    $deadline = [System.Diagnostics.Stopwatch]::StartNew()
    $attempt = 0
    $last = $null
    while ($deadline.Elapsed.TotalSeconds -lt $TimeoutSec) {
        Assert-TotalTime 'waiting for health'
        Assert-OwnedAlive
        $attempt++
        $last = Invoke-Api -Method GET -Path $HealthPath -TimeoutSec 5
        $ok = $last.Status -eq 200 -and $null -ne $last.Json -and
            $null -ne $last.Json.PSObject.Properties['status'] -and $last.Json.status -eq 'ok'
        if ($ok) {
            Write-Step "health OK through $ApiBase$HealthPath after $attempt probe(s): $($last.Text)"
            return
        }
        Start-Sleep -Milliseconds 1000
    }
    $detail = if ($null -ne $last) { "last status $($last.Status) $($last.Error)" } else { 'no probe ran' }
    throw "Startup timeout: $ApiBase$HealthPath not healthy within $TimeoutSec s ($detail)"
}

function Get-DescendantPids([int]$RootPid) {
    $all = @(Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId -ErrorAction SilentlyContinue)
    $found = New-Object System.Collections.Generic.List[int]
    $queue = New-Object System.Collections.Generic.Queue[int]
    $queue.Enqueue($RootPid)
    while ($queue.Count -gt 0) {
        $parent = $queue.Dequeue()
        foreach ($proc in $all) {
            if ([int]$proc.ParentProcessId -eq $parent -and [int]$proc.ProcessId -ne $parent -and -not $found.Contains([int]$proc.ProcessId)) {
                $found.Add([int]$proc.ProcessId)
                $queue.Enqueue([int]$proc.ProcessId)
            }
        }
    }
    return @($found)
}

function Stop-OwnedTrees {
    $allGone = $true
    foreach ($name in @($script:Owned.Keys)) {
        $p = $script:Owned[$name]
        $rootPid = $p.Id
        $tree = @($rootPid) + @(Get-DescendantPids $rootPid)
        if ($script:StoppedTrees.ContainsKey($name)) { $tree = @($script:StoppedTrees[$name]) }
        if (-not $p.HasExited) {
            & taskkill.exe /T /F /PID $rootPid 2>&1 | ForEach-Object { Write-Host "    taskkill: $_" }
        }
        # Wait up to 15 s for the whole recorded tree to disappear.
        $sw = [System.Diagnostics.Stopwatch]::StartNew()
        do {
            $alive = @($tree | Where-Object { Get-Process -Id $_ -ErrorAction SilentlyContinue })
            if ($alive.Count -eq 0) { break }
            Start-Sleep -Milliseconds 300
        } while ($sw.Elapsed.TotalSeconds -lt 15)
        if ($p.HasExited -and $alive.Count -eq 0) {
            Write-Step "cleanup: $name PID $rootPid gone (tree: $($tree -join ', '))"
        } else {
            $allGone = $false
            Add-Failure "cleanup: $name PID $rootPid tree still alive: $($alive -join ', ')"
        }
    }
    return $allGone
}

function Show-LogTail([string]$Path, [int]$Lines = 25) {
    if (Test-Path $Path) {
        Write-Host "  --- tail $Path ---"
        Get-Content -Path $Path -Tail $Lines -ErrorAction SilentlyContinue | ForEach-Object { Write-Host "  | $_" }
    }
}

# ============================================================================================================
# Task 20.2: backend assertions (all through the Vite proxy) and the post-cleanup backend log scan.
# ============================================================================================================
# Task 20.3: build, then manifest / service worker / icon checks against `vite preview` (or dist on disk).
# ============================================================================================================
$script:HttpClient = $null

function Get-Raw {
    # Plain GET (no proxy, no redirects followed). Returns @{ Status; Type; Bytes; Text; Error }.
    param([Parameter(Mandatory = $true)][string]$Url, [int]$TimeoutSec = 15)
    $out = @{ Status = 0; Type = ''; Bytes = [byte[]]@(); Text = ''; Error = $null }
    try {
        if ($null -eq $script:HttpClient) {
            Add-Type -AssemblyName System.Net.Http
            $script:HttpClient = New-Object System.Net.Http.HttpClient
            $script:HttpClient.Timeout = [TimeSpan]::FromSeconds($TimeoutSec)
        }
        $resp = $script:HttpClient.GetAsync($Url).GetAwaiter().GetResult()
        try {
            $out.Status = [int]$resp.StatusCode
            $ct = $resp.Content.Headers.ContentType
            if ($null -ne $ct) { $out.Type = [string]$ct.MediaType }
            $out.Bytes = $resp.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult()
            $out.Text = [System.Text.Encoding]::UTF8.GetString($out.Bytes)
        } finally { $resp.Dispose() }
    } catch {
        $out.Error = $_.Exception.Message
    }
    return $out
}

function Stop-OwnedByName([string]$Name) {
    # PID-scoped stop of one owned process tree. The process stays in $script:Owned and its recorded tree is kept
    # in $script:StoppedTrees so the finally-block cleanup still verifies it is gone.
    $p = $script:Owned[$Name]
    $rootPid = $p.Id
    $tree = @($rootPid) + @(Get-DescendantPids $rootPid)
    $script:StoppedTrees[$Name] = $tree
    if (-not $p.HasExited) {
        & taskkill.exe /T /F /PID $rootPid 2>&1 | ForEach-Object { Write-Host "    taskkill: $_" }
    }
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    do {
        $alive = @($tree | Where-Object { Get-Process -Id $_ -ErrorAction SilentlyContinue })
        if ($alive.Count -eq 0) { break }
        Start-Sleep -Milliseconds 300
    } while ($sw.Elapsed.TotalSeconds -lt 15)
    return ($alive.Count -eq 0)
}

function Test-PngBytes([byte[]]$Bytes) {
    $sig = [byte[]](0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A)
    if ($null -eq $Bytes -or $Bytes.Length -lt 8) { return $false }
    for ($i = 0; $i -lt 8; $i++) { if ($Bytes[$i] -ne $sig[$i]) { return $false } }
    return $true
}

function Test-PwaAssets {
    # Content assertions shared by the preview run and the on-disk fallback.
    # $Fetch: scriptblock taking a path like '/sw.js' and returning @{ Status; Type; Bytes; Text; Error }.
    param([scriptblock]$Fetch, [string]$Mode)

    # --- manifest ---
    $m = & $Fetch '/manifest.webmanifest'
    Assert-True ($m.Status -eq 200) "[$Mode] /manifest.webmanifest -> 200 (got $($m.Status) $($m.Error))" | Out-Null
    if ($Mode -eq 'preview') {
        Assert-True ($m.Type -like '*manifest+json*' -or $m.Type -like '*json*') "[$Mode] manifest content-type is json (got '$($m.Type)')" | Out-Null
    }
    $manifest = $null
    try { $manifest = ConvertFrom-Json -InputObject $m.Text } catch { }
    if (Assert-True ($null -ne $manifest) "[$Mode] manifest parses as JSON") {
        Assert-True ((Get-Prop $manifest 'name') -eq 'Bloomly') "[$Mode] manifest name is Bloomly (got '$(Get-Prop $manifest 'name')')" | Out-Null
        Assert-True (-not [string]::IsNullOrWhiteSpace([string](Get-Prop $manifest 'start_url'))) "[$Mode] manifest has start_url ('$(Get-Prop $manifest 'start_url')')" | Out-Null
        Assert-True ((Get-Prop $manifest 'display') -eq 'standalone') "[$Mode] manifest display is standalone (got '$(Get-Prop $manifest 'display')')" | Out-Null
        $icons = @(Get-Prop $manifest 'icons')
        Assert-True ($icons.Count -ge 1) "[$Mode] manifest lists icons (got $($icons.Count))" | Out-Null
        $maskable = @($icons | Where-Object { ([string](Get-Prop $_ 'purpose')) -match '\bmaskable\b' })
        Assert-True ($maskable.Count -ge 1) "[$Mode] manifest icons include a maskable icon (got $($maskable.Count))" | Out-Null
    }

    # --- service worker ---
    $sw = & $Fetch '/sw.js'
    Assert-True ($sw.Status -eq 200) "[$Mode] /sw.js -> 200 (got $($sw.Status) $($sw.Error))" | Out-Null
    if ($Mode -eq 'preview') {
        Assert-True ($sw.Type -like '*javascript*') "[$Mode] sw.js content-type is javascript (got '$($sw.Type)')" | Out-Null
    }
    Assert-True (-not $sw.Text.Contains('__SW_CACHE_VERSION__')) "[$Mode] sw.js has no __SW_CACHE_VERSION__ placeholder (Cache_Version injected)" | Out-Null
    Assert-True ($sw.Text.Contains('registerWorkerHandlers') -or $sw.Text.Contains('skipWaiting')) "[$Mode] sw.js contains registerWorkerHandlers or skipWaiting" | Out-Null

    # --- icons ---
    foreach ($icon in @('/icons/icon-192.png', '/icons/icon-512.png', '/icons/icon-512-maskable.png')) {
        $i = & $Fetch $icon
        Assert-True ($i.Status -eq 200) "[$Mode] $icon -> 200 (got $($i.Status) $($i.Error))" | Out-Null
        if ($Mode -eq 'preview') {
            Assert-True ($i.Type -eq 'image/png') "[$Mode] $icon content-type is image/png (got '$($i.Type)')" | Out-Null
        }
        Assert-True (Test-PngBytes $i.Bytes) "[$Mode] $icon has the PNG signature" | Out-Null
    }

    # --- index html links the manifest ---
    $idx = & $Fetch '/'
    Assert-True ($idx.Status -eq 200 -and $idx.Text -match '<link[^>]+rel=["'']manifest["'']') "[$Mode] / returns HTML with a manifest link (status $($idx.Status))" | Out-Null
    if ($Mode -eq 'preview') {
        Assert-True ($idx.Type -like '*html*') "[$Mode] / content-type is html (got '$($idx.Type)')" | Out-Null
    }
}

function Invoke-PwaChecks {
    Write-Step 'PWA checks: build, stop dev server, preview dist, fetch manifest / sw / icons'

    # --- 1. Production build (owned process, hard timeout) ---
    $buildTimeout = [math]::Max(30, [math]::Min(240, (Get-RemainingTotalSec) - 20))
    $b = Start-OwnedProcess -Name 'build' -FilePath 'node' -Arguments @('node_modules\vite\bin\vite.js', 'build') `
        -WorkingDirectory $FrontendDir -StdOut $Logs.BuildOut -StdErr $Logs.BuildErr -Environment @{ BLOOMLY_API = $BackendUrl }
    $finished = $b.WaitForExit($buildTimeout * 1000)
    if (-not $finished) {
        Stop-OwnedByName 'build' | Out-Null
        Show-LogTail $Logs.BuildOut
        Show-LogTail $Logs.BuildErr
        Assert-True $false "frontend build finished within $buildTimeout s" | Out-Null
        return
    }
    $b.WaitForExit()
    $buildOk = Assert-True ($b.ExitCode -eq 0) "frontend build (vite build) exit code 0 (got $($b.ExitCode))"
    if (-not $buildOk) { Show-LogTail $Logs.BuildOut; Show-LogTail $Logs.BuildErr; return }
    Assert-TotalTime 'after build'

    # --- 2. Stop the owned dev server (PID-scoped) ---
    $devPid = $script:Owned['vite'].Id
    $stopped = Stop-OwnedByName 'vite'
    Assert-True $stopped "owned dev server PID $devPid stopped (taskkill /T /F /PID)" | Out-Null
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    while ((@(Get-ListeningPids @($VitePort)).Count -gt 0) -and $sw.Elapsed.TotalSeconds -lt 10) { Start-Sleep -Milliseconds 300 }

    # --- 3. Serve dist with vite preview (owned process) ---
    $base = "http://127.0.0.1:$VitePort"
    $previewUp = $false
    $note = $null
    if ($stopped -and @(Get-ListeningPids @($VitePort)).Count -eq 0) {
        $pv = Start-OwnedProcess -Name 'vite-preview' -FilePath 'node' `
            -Arguments @('node_modules\vite\bin\vite.js', 'preview', '--host', '127.0.0.1', '--port', "$VitePort", '--strictPort') `
            -WorkingDirectory $FrontendDir -StdOut $Logs.PreviewOut -StdErr $Logs.PreviewErr -Environment @{ BLOOMLY_API = $BackendUrl }
        $wait = [System.Diagnostics.Stopwatch]::StartNew()
        while ($wait.Elapsed.TotalSeconds -lt 30 -and -not $pv.HasExited) {
            Assert-TotalTime 'waiting for preview'
            $probe = Get-Raw "$base/manifest.webmanifest" 5
            if ($probe.Status -gt 0) { $previewUp = $true; break }
            Start-Sleep -Milliseconds 500
        }
        if (-not $previewUp) { $note = 'vite preview did not answer (exited or timed out)'; Show-LogTail $Logs.PreviewErr }
    } else {
        $note = 'owned port not free after stopping the dev server'
    }

    if ($previewUp) {
        Assert-True $true "vite preview (PID $($script:Owned['vite-preview'].Id)) serving dist at $base" | Out-Null
        Test-PwaAssets -Fetch ({ param($path) Get-Raw ($base + $path) }.GetNewClosure()) -Mode 'preview'
    } else {
        # --- Fallback: same content assertions against dist on disk ---
        Write-Host "  note: preview unavailable ($note); checking built dist files on disk instead" -ForegroundColor Yellow
        $dist = Join-Path $FrontendDir 'dist'
        $disk = {
            param($path)
            $rel = if ($path -eq '/') { 'index.html' } else { $path.TrimStart('/').Replace('/', '\') }
            $f = Join-Path $dist $rel
            if (-not (Test-Path -LiteralPath $f)) { return @{ Status = 404; Type = ''; Bytes = [byte[]]@(); Text = ''; Error = "missing $f" } }
            $bytes = [System.IO.File]::ReadAllBytes($f)
            return @{ Status = 200; Type = ''; Bytes = $bytes; Text = [System.Text.Encoding]::UTF8.GetString($bytes); Error = $null }
        }.GetNewClosure()
        Test-PwaAssets -Fetch $disk -Mode 'dist-on-disk'
        Write-Host "  note: PWA checks ran against dist on disk because $note" -ForegroundColor Yellow
    }
}

$script:SmokePassword = $null
$script:SmokeToken = $null

function Invoke-BackendChecks {
    Write-Step 'backend checks: health, register, sync, idempotency, 101-item rejection, referrer policy, account deletion'
    $r = Invoke-Api -Path '/health'
    Assert-True ($r.Status -eq 200 -and (Get-Prop $r.Json 'status') -eq 'ok') "GET /health -> 200 status ok (got $($r.Status))" | Out-Null
    Assert-True ($r.Headers['referrer-policy'] -eq 'no-referrer') "Referrer-Policy header is no-referrer (got '$($r.Headers['referrer-policy'])')" | Out-Null

    $email = "phase10-smoke-$([guid]::NewGuid())@example.test"
    $script:SmokePassword = 'Smoke-' + [guid]::NewGuid().ToString('N')
    $r = Invoke-Api -Method POST -Path '/auth/register' -Body @{ name = 'Phase 10 Smoke'; email = $email; password = $script:SmokePassword }
    $script:SmokeToken = [string](Get-Prop $r.Json 'token')
    $t = $script:SmokeToken
    if (-not (Assert-True (($r.Status -eq 200 -or $r.Status -eq 201) -and $t.Length -gt 0) "POST /auth/register isolated user -> token issued (got $($r.Status))")) { return }
    Assert-TotalTime 'backend checks: register'

    $prefix = 'p10-smoke-' + [guid]::NewGuid().ToString('N') + '-'
    $mk = {
        param([int]$n)
        for ($i = 0; $i -lt $n; $i++) { @{ type = 'water'; clientId = "$prefix$i"; date = '2025-05-01'; data = @{ ml = 250 } } }
    }.GetNewClosure()
    $r1 = Invoke-Api -Method POST -Path '/records/sync' -Token $t -Body @{ items = @(& $mk 25) } -TimeoutSec 30
    $ids1 = @(@(Get-Prop $r1.Json 'records') | ForEach-Object { [string](Get-Prop $_ 'id') })
    Assert-True ($r1.Status -eq 200 -and $ids1.Count -eq 25) "POST /records/sync 25 items -> 200 with 25 records (got $($r1.Status), $($ids1.Count))" | Out-Null
    $r2 = Invoke-Api -Method POST -Path '/records/sync' -Token $t -Body @{ items = @(& $mk 25) } -TimeoutSec 30
    $ids2 = @(@(Get-Prop $r2.Json 'records') | ForEach-Object { [string](Get-Prop $_ 'id') })
    Assert-True ($r2.Status -eq 200 -and $ids2.Count -eq 25 -and (($ids1 -join ',') -eq ($ids2 -join ','))) "repeat sync returns the same 25 ids (got $($r2.Status), $($ids2.Count))" | Out-Null
    $l = Invoke-Api -Path '/records/water' -Token $t
    $listed = @($l.Json | Where-Object { $null -ne $_ })
    Assert-True ($l.Status -eq 200 -and $listed.Count -eq 25) "GET /records/water lists exactly 25 records after the repeat (got $($l.Status), $($listed.Count))" | Out-Null

    $r3 = Invoke-Api -Method POST -Path '/records/sync' -Token $t -Body @{ items = @(& $mk 101) } -TimeoutSec 30
    Assert-True ($r3.Status -eq 400 -and ([string](Get-Prop $r3.Json 'error')).Contains('items')) "POST /records/sync 101 items -> 400 naming items (got $($r3.Status) $(Get-Prop $r3.Json 'error'))" | Out-Null
    $l = Invoke-Api -Path '/records/water' -Token $t
    Assert-True (@($l.Json | Where-Object { $null -ne $_ }).Count -eq 25) 'rejected 101-item batch stored nothing (still 25 records)' | Out-Null
    Assert-TotalTime 'backend checks: sync'

    $d = Invoke-Api -Method DELETE -Path '/me' -Token $t
    Assert-True ($d.Status -eq 204 -or $d.Status -eq 200) "DELETE /me -> 2xx (got $($d.Status))" | Out-Null
    $m = Invoke-Api -Path '/me' -Token $t
    Assert-True ($m.Status -eq 401) "deleted account's token -> 401 on GET /me (got $($m.Status))" | Out-Null
}

# Scans only the owned backend and vite logs after both are stopped. Prints pattern names and counts, never matches.
function Invoke-BackendLogScan {
    Write-Step 'log scan: owned backend/vite logs only'
    $patterns = [ordered]@{
        'generated-security-password' = 'Using generated security password'
        'stack-trace'                 = '^\s+at [\w$.]+\(.*\)|Exception in thread|Caused by:'
        'jwt'                         = 'eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.'
        'api-key'                     = 'sk-[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{20,}'
    }
    $counts = [ordered]@{}
    foreach ($k in $patterns.Keys) { $counts[$k] = 0 }
    $counts['smoke-password'] = 0
    $scanned = 0
    foreach ($key in @('BackendOut', 'BackendErr')) {
        if (-not (Test-Path $Logs[$key])) { continue }
        $scanned++
        foreach ($raw in [System.IO.File]::ReadAllLines($Logs[$key])) {
            foreach ($k in $patterns.Keys) { if ($raw -match $patterns[$k]) { $counts[$k]++ } }
            if ($script:SmokePassword -and $raw.Contains($script:SmokePassword)) { $counts['smoke-password']++ }
            if ($script:SmokeToken -and $raw.Contains($script:SmokeToken)) { $counts['jwt']++ }
        }
    }
    Assert-True ($scanned -eq 2 -and (Get-Item $Logs.BackendOut).Length -gt 0) "log scan: scanned $scanned of 2 backend logs, backend.log not empty" | Out-Null
    foreach ($k in $counts.Keys) { Assert-True ($counts[$k] -eq 0) "log scan: $k = $($counts[$k])" | Out-Null }
}

function Invoke-Phase10Assertions {
    Assert-TotalTime 'assertions'
    Invoke-BackendChecks
    Assert-TotalTime 'after backend checks'
    Invoke-PwaChecks
    Assert-TotalTime 'after PWA checks'
}

# ============================================================================================================
# Main
# ============================================================================================================

$exitCode = 1
try {
    Write-Step "Phase 10 smoke: startup timeout $StartupTimeoutSec s, total timeout $TotalTimeoutSec s, logs in $LogDir"
    if (-not (Test-Path $BackendJar)) { throw "Backend jar not found: $BackendJar (run mvn -DskipTests package in backend)" }
    if (-not (Test-Path $ViteJs)) { throw "Vite not found: $ViteJs (run npm install in frontend)" }

    $busy = @(Get-ListeningPids @($BackendPort, $VitePort))
    if ($busy.Count -gt 0) {
        $desc = ($busy | ForEach-Object { "$($_.LocalAddress):$($_.LocalPort) PID $($_.OwningProcess)" }) -join '; '
        throw "Refusing to start: port already listening ($desc). The smoke leaves foreign processes alone."
    }
    New-Item -ItemType Directory -Path $LogDir -Force | Out-Null

    Start-OwnedProcess -Name 'backend' -FilePath 'java' -Arguments @('-jar', "`"$BackendJar`"") `
        -WorkingDirectory $LogDir -StdOut $Logs.BackendOut -StdErr $Logs.BackendErr `
        -Environment @{ PORT = "$BackendPort"; SPRING_PROFILES_ACTIVE = 'h2'; AI_PROVIDER = 'none' } | Out-Null

    Start-OwnedProcess -Name 'vite' -FilePath 'node' `
        -Arguments @('node_modules\vite\bin\vite.js', '--host', '127.0.0.1', '--port', "$VitePort", '--strictPort') `
        -WorkingDirectory $FrontendDir -StdOut $Logs.ViteOut -StdErr $Logs.ViteErr `
        -Environment @{ BLOOMLY_API = $BackendUrl } | Out-Null

    $startup = [math]::Min($StartupTimeoutSec, (Get-RemainingTotalSec))
    Wait-Healthy -TimeoutSec $startup
    Assert-True $true "health answered through the Vite proxy at $ApiBase$HealthPath" | Out-Null

    if ($LifecycleOnly) {
        Write-Step 'LifecycleOnly: skipping Phase 10 sections'
    } else {
        Invoke-Phase10Assertions
    }
    Assert-TotalTime 'after assertions'
    if ($script:Failures.Count -eq 0) { $exitCode = 0 }
} catch {
    Add-Failure $_.Exception.Message
    foreach ($path in $Logs.Values) { Show-LogTail $path }
} finally {
    Write-Step 'cleanup: stopping owned process trees only'
    $gone = Stop-OwnedTrees
    if (-not $gone) { $exitCode = 1 }
    $left = @(Get-ListeningPids @($BackendPort, $VitePort))
    if ($left.Count -gt 0) {
        Add-Failure ("cleanup: still listening: " + (($left | ForEach-Object { "$($_.LocalPort) PID $($_.OwningProcess)" }) -join '; '))
        $exitCode = 1
    } else {
        Write-Step "cleanup: ports $BackendPort and $VitePort free"
    }
    if (-not $LifecycleOnly -and -not $InduceStartupFailure -and (Test-Path $LogDir)) { try { Invoke-BackendLogScan } catch { Add-Failure "log scan: $($_.Exception.Message)" } }
    Write-Host 'Logs:'
    foreach ($k in $Logs.Keys) { Write-Host ("  {0,-10} {1}" -f $k, $Logs[$k]) }
    Write-Host ("Result: {0} passed, {1} failed, {2:N1}s" -f $script:Passes, $script:Failures.Count, $script:Clock.Elapsed.TotalSeconds)
    if ($script:Failures.Count -gt 0) {
        $exitCode = 1
        $script:Failures | ForEach-Object { Write-Host "  - $_" -ForegroundColor Red }
    }
}
exit $exitCode
