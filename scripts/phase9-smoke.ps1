<#
.SYNOPSIS
  Phase 9 live smoke through the Vite proxy (isolated harness).

.DESCRIPTION
  Starts two owned child processes and nothing else:
    * backend : java -jar backend\target\bloomly-backend-1.0.0.jar with SPRING_PROFILES_ACTIVE=h2 (in-memory H2,
                discarded when the process exits), AI_PROVIDER=none and PORT=8091
    * vite    : node node_modules\vite\bin\vite.js --host 127.0.0.1 --port 5173 --strictPort
                with BLOOMLY_API=http://localhost:8091
  Every request goes through http://localhost:5173/api. Each child writes to its own log in a fresh temp folder.
  Startup and total hard timeouts apply. The finally block kills only the two captured PIDs and their process
  trees (taskkill /T /F /PID), never by name or port, and then verifies they are gone.
  The script only ever looks at ports 8091 and 5173. It does not bind, inspect, stop or call any other port.

  Exit code: 0 when every step and assertion passed, 1 otherwise.

.PARAMETER StartupTimeoutSec
  Hard limit for both children to start and for health to answer through the proxy.
.PARAMETER TotalTimeoutSec
  Hard limit for the whole run (startup + assertions), checked between steps and inside wait loops.
.PARAMETER InduceStartupFailure
  Probes a path that never reports healthy, so startup times out. Proves cleanup still kills both owned trees.
.PARAMETER LifecycleOnly
  Start, probe health, clean up. Skips the Phase 9 assertions.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\phase9-smoke.ps1
#>
param(
    [int]$StartupTimeoutSec = 120,
    [int]$TotalTimeoutSec = 600,
    [switch]$InduceStartupFailure,
    [switch]$LifecycleOnly
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'   # Invoke-WebRequest progress bars slow Windows PowerShell and clutter logs

# --- Fixed isolation constants (not parameters on purpose) ---
$BackendPort = 8091
$VitePort = 5173
$ApiBase = "http://localhost:$VitePort/api"
$BackendUrl = "http://localhost:$BackendPort"
$HealthPath = '/health'
if ($InduceStartupFailure) { $HealthPath = '/__phase9_smoke_missing_health__' }

$Root = Split-Path -Parent $PSScriptRoot
if (-not $Root) { $Root = (Get-Location).Path }
$BackendJar = Join-Path $Root 'backend\target\bloomly-backend-1.0.0.jar'
$FrontendDir = Join-Path $Root 'frontend'
$ViteJs = Join-Path $FrontendDir 'node_modules\vite\bin\vite.js'

$LogDir = Join-Path ([System.IO.Path]::GetTempPath()) ("bloomly-phase9-smoke-" + (Get-Date -Format 'yyyyMMdd-HHmmss') + "-$PID")
$Logs = [ordered]@{
    BackendOut = Join-Path $LogDir 'backend.log'
    BackendErr = Join-Path $LogDir 'backend.err'
    ViteOut    = Join-Path $LogDir 'vite.log'
    ViteErr    = Join-Path $LogDir 'vite.err'
}

$script:Failures = New-Object System.Collections.Generic.List[string]
$script:Passes = 0
$script:Clock = [System.Diagnostics.Stopwatch]::StartNew()
$script:Owned = [ordered]@{}   # name -> System.Diagnostics.Process
# Values shared between smoke sections. All are defined up front because StrictMode fails on reads of unset
# variables, and -LifecycleOnly / early failures reach the log scan without any section having run.
# Tokens and passwords are never printed.
$script:SmokeEmail = $null; $script:SmokePassword = $null; $script:SmokeUserId = $null; $script:SmokeToken = $null
$script:SmokeMemoryId = $null; $script:SmokeConversationId = $null; $script:SmokePlannerId = $null
$script:SmokeCheckInId = $null
# Unique message/memory/reflection texts sent by the assertions; the log scan checks none of them reach a log.
$script:SmokeContentMarkers = New-Object System.Collections.Generic.List[string]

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

<#
  Calls the backend through the Vite proxy. Path is relative to /api, for example '/health' or '/records'.
  Returns @{ Status = <int, 0 when no HTTP response>; Text = <string>; Json = <object or $null>; Error = <string> }.
  Never throws for HTTP error statuses. ExtraHeaders adds request headers (for example the UTC-offset header).
  RawBody/RawContentType send pre-built bytes (multipart or deliberately malformed JSON).
#>
function Invoke-Api {
    param(
        [ValidateSet('GET', 'POST', 'PUT', 'PATCH', 'DELETE')][string]$Method = 'GET',
        [Parameter(Mandatory = $true)][string]$Path,
        $Body = $null,
        [string]$Token = $null,
        [int]$TimeoutSec = 15,
        [hashtable]$ExtraHeaders = $null,
        [byte[]]$RawBody = $null,
        [string]$RawContentType = $null
    )
    $uri = $ApiBase + $Path
    $headers = @{ Accept = 'application/json' }
    if ($null -ne $ExtraHeaders) { foreach ($k in $ExtraHeaders.Keys) { $headers[$k] = [string]$ExtraHeaders[$k] } }
    if ($Token) { $headers['Authorization'] = "Bearer $Token" }
    $req = @{ Uri = $uri; Method = $Method; Headers = $headers; TimeoutSec = $TimeoutSec; UseBasicParsing = $true }
    if ($null -ne $RawBody) {
        $req['Body'] = $RawBody
        $req['ContentType'] = $RawContentType
    } elseif ($null -ne $Body) {
        $json = if ($Body -is [string]) { $Body } else { ConvertTo-Json -InputObject $Body -Depth 30 -Compress }
        $req['Body'] = [System.Text.Encoding]::UTF8.GetBytes($json)
        $req['ContentType'] = 'application/json; charset=utf-8'
    }
    $result = @{ Status = 0; Text = ''; Json = $null; Error = $null }
    try {
        if ($PSVersionTable.PSVersion.Major -ge 7) {
            $req['SkipHttpErrorCheck'] = $true
            $resp = Invoke-WebRequest @req
            $result.Status = [int]$resp.StatusCode
            $result.Text = [string]$resp.Content
        } else {
            $resp = Invoke-WebRequest @req
            $result.Status = [int]$resp.StatusCode
            $result.Text = Read-ResponseText $resp.RawContentStream
        }
    } catch [System.Net.WebException] {
        $result.Error = $_.Exception.Message
        $r = $_.Exception.Response
        if ($null -ne $r) {
            $result.Status = [int]$r.StatusCode
            try { $result.Text = Read-ResponseText ($r.GetResponseStream()) } catch { }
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
        # Process IDs can be reused; only the root handle we own is authoritative for the root itself.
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
# === ASSERTIONS ===
# Phase 9 smoke tasks 15.2 (chat, status, memory, conversation) and 15.3 (planner, check-in, export, account
# deletion) add their checks here and call them from Invoke-Phase9Assertions. Each check uses Invoke-Api (always
# through the Vite proxy) and Assert-True, and calls Assert-TotalTime between steps. Add every message, memory or
# reflection text sent to $script:SmokeContentMarkers so the log scan can prove it never reaches a log.
# Do not start processes or use other ports.
# ============================================================================================================

function Get-Prop($Object, [string]$Name) {
    # StrictMode-safe property read: $null when the object or the property is missing.
    if ($null -eq $Object -or $null -eq $Object.PSObject.Properties[$Name]) { return $null }
    return $Object.PSObject.Properties[$Name].Value
}

function Get-JsonList($Response) {
    # Emits the list items one by one; wrap calls in @(...) to get an array.
    $Response.Json | Where-Object { $null -ne $_ }
}

function Test-Rejected($Response, [string]$Needle) {
    return $Response.Status -eq 400 -and ([string](Get-Prop $Response.Json 'error')).Contains($Needle)
}

# Requests a frontend URL from the owned Vite dev server on $VitePort. Never sends a token.
function Invoke-ViteGet([string]$Path, [string]$Accept) {
    $out = @{ Status = 0; ContentType = ''; Text = '' }
    $req = @{ Uri = "http://localhost:$VitePort$Path"; Method = 'GET'; Headers = @{ Accept = $Accept }; TimeoutSec = 60; UseBasicParsing = $true }
    if ($PSVersionTable.PSVersion.Major -ge 7) { $req['SkipHttpErrorCheck'] = $true }
    try {
        $resp = Invoke-WebRequest @req
        $out.Status = [int]$resp.StatusCode
        foreach ($k in @($resp.Headers.Keys)) { if ($k -ieq 'Content-Type') { $out.ContentType = @($resp.Headers[$k]) -join ',' } }
        $out.Text = Read-ResponseText $resp.RawContentStream
    } catch [System.Net.WebException] {
        if ($null -ne $_.Exception.Response) { $out.Status = [int]$_.Exception.Response.StatusCode }
    } catch { }
    return $out
}

<#
  Scans ONLY the four logs of the two owned processes, after both are stopped. Prints pattern names and counts,
  never the matched text. Every finding fails the run. Allowlist (counted, not failed):
    * vite-startup-proxy-refused: a Vite stderr line ending "[vite] http proxy error: /api/health" and the
      directly following "AggregateError [ECONNREFUSED]:" / "Error: connect ECONNREFUSED" line and "    at x (node:...)"
      frames. Only Wait-Healthy calls /api/health, so these are startup probes sent before the backend listened.
    * spring-generated-password: Spring Boot's UserDetailsServiceAutoConfiguration lines "Using generated security
      password: <uuid>" and "This generated password is for development use only...". That in-memory user is
      unreachable: SecurityConfig enables neither httpBasic nor formLogin, and the API accepts only JWTs.
  ANSI colour codes are stripped from each line before matching.
#>
function Invoke-LogScan {
    Write-Step 'log scan: the four owned backend/vite logs only'
    $healthProxy = "[vite] http proxy error: /api$HealthPath"
    $literals = [ordered]@{ 'smoke-password' = @($script:SmokePassword); 'jwt' = @($script:SmokeToken)
        'message-content' = @($script:SmokeContentMarkers); 'bearer-header' = @('Bearer ') }
    $regexes = [ordered]@{ 'stack-frame' = '^\s+at (async )?[\w.$<>/\[\]-]+ ?\('; 'exception' = 'Exception:|Caused by:|Throwable:'
        'backend-error-level' = '^\S+\s+ERROR\s'; 'vite-error-text' = '(?i)\berror\b' }
    $counts = [ordered]@{}
    foreach ($k in @($literals.Keys) + @($regexes.Keys) + @('backend-stderr-line')) { $counts[$k] = 0 }
    $allowed = [ordered]@{ 'vite-startup-proxy-refused' = 0; 'spring-generated-password' = 0 }
    $scanned = 0
    foreach ($key in $Logs.Keys) {
        if (-not (Test-Path $Logs[$key])) { continue }
        $scanned++
        $isBackend = $key.StartsWith('Backend'); $inProxy = $false
        foreach ($raw in [System.IO.File]::ReadAllLines($Logs[$key])) {
            $line = $raw -replace '\x1b\[[0-9;]*m', ''   # Vite colours its stderr (ANSI SGR codes) even when redirected
            if ($isBackend) {
                if ($line -match '^Using generated security password: [0-9a-f-]{36}$|^This generated password is for development use only') { $allowed['spring-generated-password']++; continue }
            } else {
                if ($line.TrimEnd().EndsWith($healthProxy)) { $inProxy = $true; $allowed['vite-startup-proxy-refused']++; continue }
                if ($inProxy -and $line -match '^(AggregateError \[ECONNREFUSED\]|Error: connect ECONNREFUSED)|^\s+at \S+ \(node:[\w:/.]+\)$') { continue }
                $inProxy = $false
            }
            foreach ($name in $literals.Keys) { if (@($literals[$name] | Where-Object { $_ -and $line.Contains([string]$_) }).Count -gt 0) { $counts[$name]++ } }
            foreach ($name in $regexes.Keys) {
                if (($name -eq 'backend-error-level' -and -not $isBackend) -or ($name -eq 'vite-error-text' -and $isBackend)) { continue }
                if ($line -match $regexes[$name]) { $counts[$name]++ }
            }
            if ($key -eq 'BackendErr' -and $line.Trim()) { $counts['backend-stderr-line']++ }
        }
    }
    Assert-True ($scanned -eq 4 -and (Get-Item $Logs.BackendOut).Length -gt 0) "log scan: scanned $scanned of 4 owned logs, backend.log not empty" | Out-Null
    foreach ($name in $counts.Keys) { Assert-True ($counts[$name] -eq 0) "log scan: $name = $($counts[$name])" | Out-Null }
    foreach ($name in $allowed.Keys) { Write-Step "log scan: allowlisted $name = $($allowed[$name])" }
}

<#
  Task 15.2: isolated registration, AI status and disabled chat, chat payload limits, memory create/read and
  conversation create/update with a client-id retry. Every response body is checked for AI key patterns.
  Leaves $script:SmokeToken/SmokeEmail/SmokePassword/SmokeUserId, $script:SmokeMemoryId and
  $script:SmokeConversationId for task 15.3. Never prints the password or token.
#>
function Invoke-ChatMemorySmoke {
    Write-Step 'chat/memory smoke: register, AI status, chat limits, memory, conversation'
    $inv = [Globalization.CultureInfo]::InvariantCulture
    $isoFmt = "yyyy-MM-dd'T'HH:mm:ss'Z'"
    $bodies = New-Object System.Collections.Generic.List[string]   # every response text, for the AI key scan
    $marker = 'phase9-content-' + [guid]::NewGuid().ToString('N')
    $script:SmokeContentMarkers.Add($marker)

    # --- Registration (unique, isolated user) ---
    $script:SmokeEmail = "phase9-smoke-$([guid]::NewGuid())@example.test"
    $script:SmokePassword = 'Smoke-' + [guid]::NewGuid().ToString('N')
    $r = Invoke-Api -Method POST -Path '/auth/register' -Body @{ name = 'Phase 9 Smoke'; email = $script:SmokeEmail; password = $script:SmokePassword }
    $script:SmokeToken = [string](Get-Prop $r.Json 'token')
    $script:SmokeUserId = [string](Get-Prop (Get-Prop $r.Json 'user') 'id')
    if (-not (Assert-True ($r.Status -eq 201 -and $script:SmokeToken.Length -gt 0) "register isolated user $($script:SmokeEmail) -> 201 with token (got $($r.Status))")) { return }
    $t = $script:SmokeToken

    # --- AI status and disabled chat (AI_PROVIDER=none) ---
    $r = Invoke-Api -Path '/ai/status' -Token $t; $bodies.Add($r.Text)
    Assert-True ($r.Status -eq 200 -and (Get-Prop $r.Json 'chat') -eq $false -and (Get-Prop $r.Json 'foodScan') -eq $false -and (Get-Prop $r.Json 'transcribe') -eq $false) "GET /ai/status -> 200 chat/foodScan/transcribe false with the default provider (got $($r.Status) $($r.Text))" | Out-Null
    $valid = @{ message = "  How was my week? $marker  "; history = @(@{ role = 'user'; text = "hello $marker" }, @{ role = 'assistant'; text = 'hi there' }); memories = @("likes mint tea $marker") }
    $r = Invoke-Api -Method POST -Path '/ai/chat' -Token $t -Body $valid; $bodies.Add($r.Text)
    Assert-True ($r.Status -eq 503 -and (Get-Prop $r.Json 'code') -eq 'ai_disabled' -and $null -eq (Get-Prop $r.Json 'reply')) "POST /ai/chat valid request -> 503 ai_disabled, no reply (got $($r.Status) $(Get-Prop $r.Json 'code'))" | Out-Null
    Assert-TotalTime 'chat/memory smoke: status'

    # --- Oversize chat payloads: named 400s, checked before the disabled check ---
    $cases = @(
        @{ Label = '4001-char message'; Code = 'invalid_message'; Body = @{ message = $marker + ('x' * (4001 - $marker.Length)) } },
        @{ Label = '11 history turns'; Code = 'invalid_history'; Body = @{ message = "hi $marker"; history = @(1..11 | ForEach-Object { @{ role = 'user'; text = "turn $_" } }) } },
        @{ Label = '21 memories'; Code = 'invalid_memories'; Body = @{ message = "hi $marker"; memories = @(1..21 | ForEach-Object { "memory $_" }) } },
        @{ Label = '1001-char memory'; Code = 'invalid_memories'; Body = @{ message = "hi $marker"; memories = @($marker + ('y' * (1001 - $marker.Length))) } }
    )
    foreach ($c in $cases) {
        $r = Invoke-Api -Method POST -Path '/ai/chat' -Token $t -Body $c.Body; $bodies.Add($r.Text)
        Assert-True ($r.Status -eq 400 -and (Get-Prop $r.Json 'code') -eq $c.Code -and -not $r.Text.Contains($marker)) "POST /ai/chat $($c.Label) -> 400 $($c.Code) without echoing content (got $($r.Status) $(Get-Prop $r.Json 'code'))" | Out-Null
    }
    Assert-TotalTime 'chat/memory smoke: chat limits'

    # --- Memory: create, read back trimmed, oversize text rejected ---
    $memText = "likes mint tea $marker"
    $memData = @{ text = "  $memText  "; category = 'preference'; tags = @(' tea '); pinned = $true; archived = $false; useAsContext = $true }
    $r = Invoke-Api -Method POST -Path '/records/memory' -Token $t -Body @{ clientId = "memory:$([guid]::NewGuid())"; data = $memData }; $bodies.Add($r.Text)
    $script:SmokeMemoryId = [string](Get-Prop $r.Json 'id')
    Assert-True ($r.Status -eq 200 -and $script:SmokeMemoryId.Length -gt 0 -and (Get-Prop (Get-Prop $r.Json 'data') 'text') -eq $memText) "POST /records/memory -> 200 with trimmed text (got $($r.Status))" | Out-Null
    $r = Invoke-Api -Path '/records/memory' -Token $t; $bodies.Add($r.Text)
    $mems = @(Get-JsonList $r)
    $mine = @($mems | Where-Object { [string](Get-Prop $_ 'id') -eq $script:SmokeMemoryId })
    $md = if ($mine.Count -eq 1) { Get-Prop $mine[0] 'data' } else { $null }
    Assert-True ($r.Status -eq 200 -and $mems.Count -eq 1 -and (Get-Prop $md 'text') -eq $memText -and (@(Get-Prop $md 'tags') -join ',') -eq 'tea' -and (Get-Prop $md 'useAsContext') -eq $true) "GET /records/memory lists the memory once with trimmed text and tags (got $($r.Status), $($mems.Count) item(s))" | Out-Null
    $bad = $memData.Clone(); $bad['text'] = $marker + ('z' * 1001)
    $r = Invoke-Api -Method POST -Path '/records/memory' -Token $t -Body @{ data = $bad }; $bodies.Add($r.Text)
    Assert-True (Test-Rejected $r 'memory text') "POST /records/memory oversize text -> 400 naming 'memory text' (got $($r.Status) $(Get-Prop $r.Json 'error'))" | Out-Null
    Assert-TotalTime 'chat/memory smoke: memory'

    # --- Conversation: create, append on update, duplicate mid rejected, client-id retry does not duplicate ---
    $convClientId = "conversation:$([guid]::NewGuid())"
    $m1 = @{ role = 'user'; text = "  hello bunny $marker  "; mid = [guid]::NewGuid().ToString(); at = [DateTime]::UtcNow.AddMinutes(-2).ToString($isoFmt, $inv) }
    $m2 = @{ role = 'assistant'; text = 'Hello! How are you feeling today?'; mid = [guid]::NewGuid().ToString(); at = [DateTime]::UtcNow.ToString($isoFmt, $inv) }
    $convBody = @{ clientId = $convClientId; data = @{ title = ' Smoke chat '; archived = $false; messages = @($m1) } }
    $r = Invoke-Api -Method POST -Path '/records/conversation' -Token $t -Body $convBody; $bodies.Add($r.Text)
    $script:SmokeConversationId = [string](Get-Prop $r.Json 'id')
    $cd = Get-Prop $r.Json 'data'
    $cm = @(Get-Prop $cd 'messages' | Where-Object { $null -ne $_ })
    Assert-True ($r.Status -eq 200 -and $script:SmokeConversationId.Length -gt 0 -and (Get-Prop $cd 'title') -eq 'Smoke chat' -and $cm.Count -eq 1 -and (Get-Prop $cm[0] 'text') -eq "hello bunny $marker") "POST /records/conversation -> 200, title and message text trimmed (got $($r.Status))" | Out-Null
    if (-not $script:SmokeConversationId) { Add-Failure 'chat/memory smoke: conversation missing, skipping update checks'; return }
    $convPath = "/records/conversation/$($script:SmokeConversationId)"
    $r = Invoke-Api -Method PUT -Path $convPath -Token $t -Body @{ data = @{ title = 'Smoke chat'; archived = $false; messages = @($m1, $m2) } }; $bodies.Add($r.Text)
    $cm = @(Get-Prop (Get-Prop $r.Json 'data') 'messages' | Where-Object { $null -ne $_ })
    Assert-True ($r.Status -eq 200 -and [string](Get-Prop $r.Json 'id') -eq $script:SmokeConversationId -and $cm.Count -eq 2 -and (Get-Prop $cm[1] 'mid') -eq $m2.mid) "PUT conversation appends a second message -> 200 with 2 messages (got $($r.Status), $($cm.Count))" | Out-Null
    $r = Invoke-Api -Method PUT -Path $convPath -Token $t -Body @{ data = @{ title = 'Smoke chat'; archived = $false; messages = @($m1, $m2, $m2) } }; $bodies.Add($r.Text)
    Assert-True (Test-Rejected $r 'mid') "PUT conversation with a duplicate mid -> 400 naming mid (got $($r.Status) $(Get-Prop $r.Json 'error'))" | Out-Null
    $r = Invoke-Api -Method POST -Path '/records/conversation' -Token $t -Body $convBody; $bodies.Add($r.Text)
    $cm = @(Get-Prop (Get-Prop $r.Json 'data') 'messages' | Where-Object { $null -ne $_ })
    Assert-True ($r.Status -eq 200 -and [string](Get-Prop $r.Json 'id') -eq $script:SmokeConversationId -and $cm.Count -eq 2) "POST conversation retry with the same clientId -> same id, stored 2 messages kept (got $($r.Status), $($cm.Count))" | Out-Null
    $r = Invoke-Api -Path '/records/conversation' -Token $t; $bodies.Add($r.Text)
    $convs = @(Get-JsonList $r)
    $lm = if ($convs.Count -eq 1) { @(Get-Prop (Get-Prop $convs[0] 'data') 'messages' | Where-Object { $null -ne $_ }) } else { @() }
    Assert-True ($r.Status -eq 200 -and $convs.Count -eq 1 -and [string](Get-Prop $convs[0] 'clientId') -eq $convClientId -and $lm.Count -eq 2) "GET /records/conversation lists exactly one conversation with 2 messages (got $($r.Status), $($convs.Count) item(s))" | Out-Null
    Assert-TotalTime 'chat/memory smoke: conversation'

    # --- No response carried an AI key ---
    $keyPattern = '(?i)api[-_]?key|\bsk-[A-Za-z0-9_-]{6,}|AIza[0-9A-Za-z_-]{10,}'
    $hits = @($bodies | Where-Object { $_ -and $_ -match $keyPattern }).Count
    Assert-True ($hits -eq 0) "no AI key pattern in $($bodies.Count) chat/memory/conversation response bodies (hits $hits)" | Out-Null
}

<#
  Task 15.3: planner_note for the current local week (non-Monday date and out-of-week block rejected), the daily
  check-in on the shared wellness_log-<today> record (create, idempotent retry, update, one record for today),
  export of all Phase 9 types, the five Phase 9 frontend routes and page modules, then account deletion with the
  old token and credentials reaching nothing. Uses the user, memory and conversation from Invoke-ChatMemorySmoke.
  Never prints the password or token.
#>
function Invoke-PlannerCheckInExportSmoke {
    Write-Step 'planner/check-in/export smoke: planner_note, daily check-in, export, routes, account deletion'
    if (-not $script:SmokeToken) { Add-Failure 'planner/check-in/export smoke: no smoke user from the chat/memory smoke'; return }
    $t = $script:SmokeToken
    $inv = [Globalization.CultureInfo]::InvariantCulture
    $iso = { param([DateTime]$d) $d.ToString('yyyy-MM-dd', $inv) }
    $bodies = New-Object System.Collections.Generic.List[string]
    $marker = 'phase9-plan-' + [guid]::NewGuid().ToString('N')
    $script:SmokeContentMarkers.Add($marker)

    # --- Planner week: Monday of the current local week ---
    $today = (Get-Date).Date
    $monday = $today.AddDays(-(([int]$today.DayOfWeek + 6) % 7))
    $todayIso = & $iso $today; $mondayIso = & $iso $monday; $sundayIso = & $iso $monday.AddDays(6)
    $blocks = @(@{ date = $todayIso; text = "  walk at lunch $marker  "; done = $false }, @{ date = $sundayIso; text = 'plan next week'; done = $true })
    $plannerData = @{ focus = "  rest and gentle movement $marker  "; blocks = $blocks }

    $r = Invoke-Api -Method POST -Path '/records/planner_note' -Token $t -Body @{ date = (& $iso $monday.AddDays(1)); data = $plannerData }; $bodies.Add($r.Text)
    Assert-True (Test-Rejected $r 'date must be the week Monday') "POST planner_note dated Tuesday -> 400 naming date (got $($r.Status) $(Get-Prop $r.Json 'error'))" | Out-Null
    $outside = @{ focus = 'x'; blocks = @(@{ date = (& $iso $monday.AddDays(7)); text = 'too late'; done = $false }) }
    $r = Invoke-Api -Method POST -Path '/records/planner_note' -Token $t -Body @{ clientId = "planner-$mondayIso"; date = $mondayIso; data = $outside }; $bodies.Add($r.Text)
    Assert-True (Test-Rejected $r 'blocks date must be within the planner week') "POST planner_note with a block on the next Monday -> 400 naming blocks (got $($r.Status) $(Get-Prop $r.Json 'error'))" | Out-Null

    $r = Invoke-Api -Method POST -Path '/records/planner_note' -Token $t -Body @{ clientId = "planner-$mondayIso"; date = $mondayIso; data = $plannerData }; $bodies.Add($r.Text)
    $script:SmokePlannerId = [string](Get-Prop $r.Json 'id')
    $pd = Get-Prop $r.Json 'data'
    $pb = @(Get-Prop $pd 'blocks' | Where-Object { $null -ne $_ })
    $ok = $r.Status -eq 200 -and $script:SmokePlannerId.Length -gt 0 -and [string](Get-Prop $r.Json 'date') -eq $mondayIso -and
        (Get-Prop $pd 'focus') -eq "rest and gentle movement $marker" -and $pb.Count -eq 2 -and (Get-Prop $pb[0] 'text') -eq "walk at lunch $marker"
    Assert-True $ok "POST planner_note planner-$mondayIso with 2 in-week blocks -> 200, focus and block text trimmed (got $($r.Status), $($pb.Count) block(s))" | Out-Null
    $r = Invoke-Api -Path "/records/planner_note?from=$mondayIso&to=$sundayIso" -Token $t; $bodies.Add($r.Text)
    $notes = @(Get-JsonList $r)
    Assert-True ($r.Status -eq 200 -and $notes.Count -eq 1 -and [string](Get-Prop $notes[0] 'id') -eq $script:SmokePlannerId) "GET planner_note for the week lists exactly the stored note (got $($r.Status), $($notes.Count) item(s))" | Out-Null
    Assert-TotalTime 'planner/check-in/export smoke: planner'

    # --- Daily check-in: the shared wellness_log-<today> record, idempotent create, then update ---
    $wlClientId = "wellness_log-$todayIso"
    $first = @{ mood = 'calm'; energy = 3; notes = "quiet morning $marker" }
    $second = @{ mood = 'happy'; energy = 4; notes = "better afternoon $marker" }
    $r = Invoke-Api -Method POST -Path '/records/wellness_log' -Token $t -Body @{ clientId = $wlClientId; date = $todayIso; data = $first }; $bodies.Add($r.Text)
    $script:SmokeCheckInId = [string](Get-Prop $r.Json 'id')
    Assert-True ($r.Status -eq 200 -and $script:SmokeCheckInId.Length -gt 0 -and [string](Get-Prop $r.Json 'clientId') -eq $wlClientId -and (Get-Prop (Get-Prop $r.Json 'data') 'mood') -eq 'calm') "POST wellness_log $wlClientId (mood/energy/notes) -> 200 (got $($r.Status) $(Get-Prop $r.Json 'error'))" | Out-Null
    $r = Invoke-Api -Method POST -Path '/records/wellness_log' -Token $t -Body @{ clientId = $wlClientId; date = $todayIso; data = $second }; $bodies.Add($r.Text)
    Assert-True ($r.Status -eq 200 -and [string](Get-Prop $r.Json 'id') -eq $script:SmokeCheckInId -and (Get-Prop (Get-Prop $r.Json 'data') 'mood') -eq 'calm') "POST wellness_log again with the same clientId -> same id, stored values kept (got $($r.Status))" | Out-Null
    $r = Invoke-Api -Method PUT -Path "/records/wellness_log/$($script:SmokeCheckInId)" -Token $t -Body @{ date = $todayIso; data = $second }; $bodies.Add($r.Text)
    $wd = Get-Prop $r.Json 'data'
    Assert-True ($r.Status -eq 200 -and [string](Get-Prop $r.Json 'id') -eq $script:SmokeCheckInId -and (Get-Prop $wd 'mood') -eq 'happy' -and (Get-Prop $wd 'energy') -eq 4) "PUT wellness_log updates today's check-in in place -> 200 mood happy, energy 4 (got $($r.Status))" | Out-Null
    $r = Invoke-Api -Path "/records/wellness_log?from=$todayIso&to=$todayIso" -Token $t; $bodies.Add($r.Text)
    $logs = @(Get-JsonList $r)
    Assert-True ($r.Status -eq 200 -and $logs.Count -eq 1 -and [string](Get-Prop $logs[0] 'id') -eq $script:SmokeCheckInId -and (Get-Prop (Get-Prop $logs[0] 'data') 'notes') -eq "better afternoon $marker") "GET wellness_log for today -> exactly one record with the updated notes (got $($r.Status), $($logs.Count) item(s))" | Out-Null
    Assert-TotalTime 'planner/check-in/export smoke: check-in'

    # --- Export: the three Phase 9 types and the check-in, matching the stored ids ---
    $x = Invoke-Api -Path '/export' -Token $t -TimeoutSec 30; $bodies.Add($x.Text)
    $recs = @(Get-JsonList @{ Json = (Get-Prop $x.Json 'records') })
    $want = [ordered]@{ conversation = $script:SmokeConversationId; memory = $script:SmokeMemoryId; planner_note = $script:SmokePlannerId; wellness_log = $script:SmokeCheckInId }
    $found = foreach ($ty in $want.Keys) {
        $ids = @($recs | Where-Object { (Get-Prop $_ 'type') -eq $ty } | ForEach-Object { [string](Get-Prop $_ 'id') })
        "${ty}:$($ids.Count):$([bool]($want[$ty] -and $ids -contains $want[$ty]))"
    }
    $ok = $x.Status -eq 200 -and [string](Get-Prop (Get-Prop $x.Json 'user') 'id') -eq $script:SmokeUserId -and @($found | Where-Object { $_ -notmatch ':1:True$' }).Count -eq 0
    Assert-True $ok "GET /export -> 200 with one conversation, memory, planner_note and wellness_log each, ids match ($($found -join ' '))" | Out-Null
    $keyPattern = '(?i)api[-_]?key|\bsk-[A-Za-z0-9_-]{6,}|AIza[0-9A-Za-z_-]{10,}'
    $hits = @($bodies | Where-Object { $_ -and $_ -match $keyPattern }).Count
    Assert-True ($hits -eq 0 -and -not $x.Text.Contains($script:SmokePassword)) "no AI key pattern or password in $($bodies.Count) planner/check-in/export response bodies (hits $hits)" | Out-Null
    Assert-TotalTime 'planner/check-in/export smoke: export'

    # --- Phase 9 frontend routes and page modules through the owned Vite server ---
    foreach ($p in @('/buddy/chat', '/buddy/voice-assistant', '/buddy/remember-this', '/buddy/daily-check-in', '/life/weekly-planner')) {
        $v = Invoke-ViteGet $p 'text/html'
        $ok = $v.Status -eq 200 -and $v.ContentType.StartsWith('text/html') -and $v.Text.Contains('<div id="root"></div>') -and $v.Text.Contains('/src/main.tsx')
        Assert-True $ok "route $p -> 200 SPA index.html (got $($v.Status), '$($v.ContentType)')" | Out-Null
    }
    foreach ($m in @('BuddyChat', 'VoiceAssistant', 'RememberThis', 'DailyCheckIn', 'WeeklyPlanner') | ForEach-Object { "/src/pages/$_.tsx" }) {
        $v = Invoke-ViteGet $m '*/*'
        $ok = $v.Status -eq 200 -and $v.ContentType -match 'javascript' -and $v.Text -match '\bimport\b' -and $v.Text -match '\bexport\b' -and -not $v.Text.Contains('vite-error-overlay')
        Assert-True $ok "module $m -> 200 transformed JavaScript (got $($v.Status), '$($v.ContentType)', $($v.Text.Length) chars)" | Out-Null
        Assert-TotalTime "planner/check-in/export smoke: module $m"
    }

    # --- Delete the account; the old token and credentials reach nothing ---
    $d = Invoke-Api -Method DELETE -Path '/me' -Token $t
    $me = Invoke-Api -Path '/me' -Token $t; $ex = Invoke-Api -Path '/export' -Token $t
    Assert-True ($d.Status -eq 204 -and $me.Status -eq 401 -and $ex.Status -eq 401) "DELETE /me -> 204; old token on GET /me and /export -> 401 (got $($d.Status)/$($me.Status)/$($ex.Status))" | Out-Null
    $left = foreach ($ty in @('conversation', 'memory', 'planner_note', 'wellness_log')) { $l = Invoke-Api -Path "/records/$ty" -Token $t; "${ty}=$($l.Status):$(@(Get-JsonList $l).Count)" }
    Assert-True (@($left | Where-Object { $_ -notmatch '=(200|401):0$' }).Count -eq 0) "old token: conversation/memory/planner_note/wellness_log lists empty or 401 ($($left -join ' '))" | Out-Null
    $r = Invoke-Api -Method POST -Path '/auth/login' -Body @{ email = $script:SmokeEmail; password = $script:SmokePassword }
    Assert-True ($r.Status -eq 401 -and $null -eq (Get-Prop $r.Json 'token')) "login as the deleted user -> 401, no token (got $($r.Status))" | Out-Null
}

# Tasks 15.2 and 15.3 call their smoke sections from here, with Assert-TotalTime between them.
function Invoke-Phase9Assertions {
    Assert-TotalTime 'assertions'
    Invoke-ChatMemorySmoke
    Assert-TotalTime 'after chat/memory smoke'
    Invoke-PlannerCheckInExportSmoke
    Assert-TotalTime 'after planner/check-in/export smoke'
}

# ============================================================================================================
# Main
# ============================================================================================================

$exitCode = 1
try {
    Write-Step "Phase 9 smoke: startup timeout $StartupTimeoutSec s, total timeout $TotalTimeoutSec s, logs in $LogDir"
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
        Write-Step 'LifecycleOnly: skipping Phase 9 assertions'
    } else {
        Invoke-Phase9Assertions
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
    # After the owned processes are stopped, so their logs are complete; any finding is a failure (exit 1).
    if (Test-Path $LogDir) { try { Invoke-LogScan } catch { Add-Failure "log scan: $($_.Exception.Message)" } }
    Write-Host 'Logs:'
    foreach ($k in $Logs.Keys) { Write-Host ("  {0,-10} {1}" -f $k, $Logs[$k]) }
    Write-Host ("Result: {0} passed, {1} failed, {2:N1}s" -f $script:Passes, $script:Failures.Count, $script:Clock.Elapsed.TotalSeconds)
    if ($script:Failures.Count -gt 0) {
        $exitCode = 1
        $script:Failures | ForEach-Object { Write-Host "  - $_" -ForegroundColor Red }
    }
}
exit $exitCode
