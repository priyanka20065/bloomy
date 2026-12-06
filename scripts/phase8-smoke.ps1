<#
.SYNOPSIS
  Phase 8 live smoke through the Vite proxy (isolated harness).

.DESCRIPTION
  Starts two owned child processes and nothing else:
    * backend : java -jar backend\target\bloomly-backend-1.0.0.jar with SPRING_PROFILES_ACTIVE=h2 (in-memory H2,
                discarded when the process exits) and PORT=8091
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
  Start, probe health, clean up. Skips the Phase 8 assertions.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\phase8-smoke.ps1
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
if ($InduceStartupFailure) { $HealthPath = '/__phase8_smoke_missing_health__' }

$Root = Split-Path -Parent $PSScriptRoot
if (-not $Root) { $Root = (Get-Location).Path }
$BackendJar = Join-Path $Root 'backend\target\bloomly-backend-1.0.0.jar'
$FrontendDir = Join-Path $Root 'frontend'
$ViteJs = Join-Path $FrontendDir 'node_modules\vite\bin\vite.js'

$LogDir = Join-Path ([System.IO.Path]::GetTempPath()) ("bloomly-phase8-smoke-" + (Get-Date -Format 'yyyyMMdd-HHmmss') + "-$PID")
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
# Ids shared between smoke sections (StrictMode needs them defined). Tokens and passwords are never printed.
$script:SmokeEmail = $null; $script:SmokePassword = $null; $script:SmokeUserId = $null
$script:SmokeToken = $null; $script:SmokeMedicineId = $null; $script:SmokeAsNeededMedicineId = $null; $script:SmokeHistoryId = $null
$script:SmokeToken2 = $null; $script:SmokeUserId2 = $null; $script:SmokeVaultFileId = $null; $script:SmokeVaultItemId = $null
# Unique plaintext strings embedded in uploaded vault files; the log scan checks they never reach a log.
$script:SmokePlaintextMarkers = New-Object System.Collections.Generic.List[string]
# Base64 of every uploaded body up to 1 MiB (Send-SmokeFile); export and log scan check none of them appear.
$script:SmokeUploadBase64 = New-Object System.Collections.Generic.List[string]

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
# Later Phase 8 smoke tasks (20.2 - 20.5) add their checks here. Each check uses Invoke-Api (always through the
# Vite proxy) and Assert-True, and calls Assert-TotalTime between steps. Do not start processes or use other ports.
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

function Get-UtcTicks($Value) {
    if ($Value -is [DateTime]) { return $Value.ToUniversalTime().Ticks }
    try { return [DateTimeOffset]::Parse([string]$Value, [Globalization.CultureInfo]::InvariantCulture).UtcTicks } catch { return -1 }
}

function Get-LegacyProfileText($User) {
    $p = Get-Prop $User 'profile'
    return (@('medicines', 'conditions', 'allergies') | ForEach-Object { (@(Get-Prop $p $_) | Where-Object { $null -ne $_ }) -join '|' }) -join ';'
}

<#
  Task 20.2: registration, legacy profile data, Medicine import/create, structured flag, scheduled
  mark/edit/undo, as-needed logs, client-id idempotency and named 400s. Leaves $script:SmokeToken,
  $script:SmokeEmail, $script:SmokePassword and $script:SmokeUserId for later checks. Never prints secrets.
#>
function Invoke-MedicineSmoke {
    Write-Step 'medicine smoke: register, legacy data, import, logging, validation'
    $inv = [Globalization.CultureInfo]::InvariantCulture
    $nowLocal = Get-Date
    $today = $nowLocal.ToString('yyyy-MM-dd', $inv)
    $yesterday = $nowLocal.AddDays(-1).ToString('yyyy-MM-dd', $inv)
    $tomorrow = $nowLocal.AddDays(1).ToString('yyyy-MM-dd', $inv)
    $weekAgo = $nowLocal.AddDays(-7).ToString('yyyy-MM-dd', $inv)
    $offset = [int][TimeZoneInfo]::Local.GetUtcOffset($nowLocal).TotalMinutes
    $care = @{ 'X-Bloomly-UTC-Offset-Minutes' = "$offset" }
    $isoFmt = "yyyy-MM-dd'T'HH:mm:ss.fff'Z'"
    $loggedNow = [DateTime]::UtcNow.ToString($isoFmt, $inv)

    # --- Registration (unique, isolated user) ---
    $script:SmokeEmail = "phase8-smoke-$([guid]::NewGuid())@example.test"
    $script:SmokePassword = 'Smoke-' + [guid]::NewGuid().ToString('N')
    $r = Invoke-Api -Method POST -Path '/auth/register' -Body @{ name = 'Phase 8 Smoke'; email = $script:SmokeEmail; password = $script:SmokePassword }
    $script:SmokeToken = [string](Get-Prop $r.Json 'token')
    $script:SmokeUserId = [string](Get-Prop (Get-Prop $r.Json 'user') 'id')
    if (-not (Assert-True ($r.Status -eq 201 -and $script:SmokeToken.Length -gt 0) "register isolated user $($script:SmokeEmail) -> 201 with token (got $($r.Status))")) { return }
    $t = $script:SmokeToken
    Write-Step "medicine smoke: local day $today, UTC offset $offset min"

    # --- Legacy profile names and legacy med_log rows ---
    $r = Invoke-Api -Method PATCH -Path '/me/profile' -Token $t -Body @{
        medicines = @('Vitamin D', 'Allergy relief'); conditions = @('Seasonal allergies'); allergies = @('Pollen') }
    $legacyProfile = Get-LegacyProfileText $r.Json
    Assert-True ($r.Status -eq 200 -and $legacyProfile -eq 'Vitamin D|Allergy relief;Seasonal allergies;Pollen') "seed legacy profile medicines/conditions/allergies -> 200 (got $($r.Status))" | Out-Null
    foreach ($seed in @(@{ name = 'vitamin d'; time = '08:00'; status = 'taken' }, @{ name = 'Allergy relief'; time = '14:30'; status = 'taken' })) {
        $r = Invoke-Api -Method POST -Path '/records/med_log' -Token $t -Body @{ clientId = [guid]::NewGuid().ToString(); date = $yesterday; data = $seed }
        Assert-True ($r.Status -eq 200) "seed legacy med_log '$($seed.name)' $yesterday -> 200 (got $($r.Status))" | Out-Null
    }
    $legacyList = Invoke-Api -Path '/records/med_log' -Token $t
    $legacyRows = @(Get-JsonList $legacyList)
    Assert-True ($legacyRows.Count -eq 2) "legacy med_log list has 2 rows (got $($legacyRows.Count))" | Out-Null
    Assert-TotalTime 'medicine smoke: legacy seed'

    # --- Import a scheduled Medicine_Record (repeatable) and create an as-needed one ---
    $importBody = @{ clientId = 'care-mi:smoke:vitamin-d'; date = $weekAgo; data = @{
        name = '  Vitamin D '; kind = 'supplement'; scheduleMode = 'scheduled'; times = @('20:00', '08:00'); status = 'active' } }
    $r = Invoke-Api -Method POST -Path '/records/medicine' -Token $t -Body $importBody -ExtraHeaders $care
    $schedId = [string](Get-Prop $r.Json 'id')
    $sd = Get-Prop $r.Json 'data'
    Assert-True ($r.Status -eq 200 -and $schedId.Length -gt 0 -and (Get-Prop $sd 'name') -eq 'Vitamin D' -and (@(Get-Prop $sd 'times') -join ',') -eq '08:00,20:00') "import scheduled Medicine_Record -> 200, name trimmed, times sorted (got $($r.Status))" | Out-Null
    $r = Invoke-Api -Method POST -Path '/records/medicine' -Token $t -Body $importBody -ExtraHeaders $care
    Assert-True ($r.Status -eq 200 -and [string](Get-Prop $r.Json 'id') -eq $schedId) 'repeated import clientId returns the same scheduled Medicine_Record' | Out-Null
    $r = Invoke-Api -Method POST -Path '/records/medicine' -Token $t -ExtraHeaders $care -Body @{ clientId = [guid]::NewGuid().ToString(); data = @{
        name = 'Allergy relief'; kind = 'medicine'; scheduleMode = 'as_needed'; status = 'active' } }
    $asId = [string](Get-Prop $r.Json 'id')
    Assert-True ($r.Status -eq 200 -and $asId.Length -gt 0 -and $null -eq (Get-Prop (Get-Prop $r.Json 'data') 'times')) "create as-needed Medicine_Record -> 200 without times (got $($r.Status))" | Out-Null
    if (-not $schedId -or -not $asId) { Add-Failure 'medicine smoke: medicines missing, skipping log checks'; return }
    $script:SmokeMedicineId = $schedId; $script:SmokeAsNeededMedicineId = $asId

    # --- Structured_Medicine_Mode flag ---
    $r = Invoke-Api -Method PATCH -Path '/me/profile' -Token $t -Body @{ structuredMedicines = $true }
    Assert-True ($r.Status -eq 200 -and (Get-Prop (Get-Prop $r.Json 'profile') 'structuredMedicines') -eq $true) "PATCH structuredMedicines=true -> 200 (got $($r.Status))" | Out-Null
    $r = Invoke-Api -Method PATCH -Path '/me/profile' -Token $t -Body @{ structuredMedicines = $null }
    Assert-True (Test-Rejected $r 'structuredMedicines cannot be changed or removed') "removing structuredMedicines -> 400 named error (got $($r.Status))" | Out-Null
    Assert-TotalTime 'medicine smoke: import'

    # --- Convert legacy med_log rows (import mode), twice; legacy createdAt becomes loggedAt ---
    foreach ($row in $legacyRows) {
        $ld = Get-Prop $row 'data'
        $isSched = ([string](Get-Prop $ld 'name')).Trim().ToLowerInvariant() -eq 'vitamin d'
        $medId = if ($isSched) { $schedId } else { $asId }
        $cid = if ($isSched) { "medicine-log:${medId}:$($row.date):$(Get-Prop $ld 'time')" } else { "medicine-log:${medId}:as-needed:$($row.id)" }
        $createdTicks = Get-UtcTicks (Get-Prop $row 'createdAt')
        $loggedAt = ([DateTime]::new($createdTicks - ($createdTicks % 10000), [DateTimeKind]::Utc)).ToString($isoFmt, $inv)
        $body = @{ clientId = $cid; date = $row.date; data = @{ medicineId = $medId; scheduledTime = (Get-Prop $ld 'time'); status = (Get-Prop $ld 'status'); loggedAt = $loggedAt } }
        $c1 = Invoke-Api -Method POST -Path '/records/medicine_log' -Token $t -Body $body -ExtraHeaders $care
        $c2 = Invoke-Api -Method POST -Path '/records/medicine_log' -Token $t -Body $body -ExtraHeaders $care
        $storedTicks = Get-UtcTicks (Get-Prop (Get-Prop $c1.Json 'data') 'loggedAt')
        $kind = if ($isSched) { 'scheduled' } else { 'as-needed' }
        Assert-True ($c1.Status -eq 200 -and [math]::Abs($storedTicks - $createdTicks) -lt 10000) "convert legacy $kind med_log -> 200 with loggedAt = legacy createdAt (got $($c1.Status))" | Out-Null
        Assert-True ($c2.Status -eq 200 -and (Get-Prop $c2.Json 'id') -eq (Get-Prop $c1.Json 'id')) "repeated legacy $kind conversion returns the same Medicine_Log" | Out-Null
    }

    # --- Mark, retry, edit and undo today's scheduled 08:00 occurrence ---
    $markCid = "medicine-log:${schedId}:${today}:08:00"
    $markData = @{ medicineId = $schedId; scheduledTime = '08:00'; status = 'taken'; loggedAt = $loggedNow }
    $m1 = Invoke-Api -Method POST -Path '/records/medicine_log' -Token $t -Body @{ clientId = $markCid; date = $today; data = $markData } -ExtraHeaders $care
    $markId = [string](Get-Prop $m1.Json 'id')
    Assert-True ($m1.Status -eq 200 -and $markCid.Length -eq 66 -and (Get-Prop $m1.Json 'clientId') -eq $markCid) "mark scheduled occurrence $today 08:00 taken -> 200 with Scheduled_Client_Id (got $($m1.Status))" | Out-Null
    $m2 = Invoke-Api -Method POST -Path '/records/medicine_log' -Token $t -Body @{ clientId = $markCid; date = $today; data = $markData } -ExtraHeaders $care
    Assert-True ($m2.Status -eq 200 -and (Get-Prop $m2.Json 'id') -eq $markId) 'retried mark returns the existing Medicine_Log' | Out-Null
    $markData.status = 'skipped'; $markData['note'] = 'Edited by smoke'
    $e = Invoke-Api -Method PUT -Path "/records/medicine_log/$markId" -Token $t -Body @{ date = $today; data = $markData } -ExtraHeaders $care
    Assert-True ($e.Status -eq 200 -and (Get-Prop $e.Json 'id') -eq $markId -and (Get-Prop $e.Json 'clientId') -eq $markCid -and (Get-Prop (Get-Prop $e.Json 'data') 'status') -eq 'skipped') "edit scheduled log to skipped -> 200, same id and clientId (got $($e.Status))" | Out-Null
    $dayPath = "/records/medicine_log?from=$today&to=$today"
    $n = @(Get-JsonList (Invoke-Api -Path $dayPath -Token $t) | Where-Object { (Get-Prop $_ 'clientId') -eq $markCid }).Count
    Assert-True ($n -eq 1) "exactly one log for the scheduled occurrence after mark/retry/edit (got $n)" | Out-Null
    $d = Invoke-Api -Method DELETE -Path "/records/medicine_log/$markId" -Token $t
    $n = @(Get-JsonList (Invoke-Api -Path $dayPath -Token $t) | Where-Object { (Get-Prop $_ 'clientId') -eq $markCid }).Count
    Assert-True ($d.Status -eq 204 -and $n -eq 0) "undo scheduled log -> 204 and occurrence unmarked (got $($d.Status), $n left)" | Out-Null
    Assert-TotalTime 'medicine smoke: scheduled logging'

    # --- Two distinct as-needed logs today; a sync retry of the first does not duplicate ---
    $anIds = @(); $anBodies = @()
    foreach ($i in 1..2) {
        $cid = "medicine-log:${asId}:as-needed:$([guid]::NewGuid())"
        $body = @{ clientId = $cid; date = $today; data = @{ medicineId = $asId; status = 'taken'; loggedAt = $loggedNow } }
        $r = Invoke-Api -Method POST -Path '/records/medicine_log' -Token $t -Body $body -ExtraHeaders $care
        Assert-True ($r.Status -eq 200 -and $cid.Length -eq 96 -and (Get-Prop $r.Json 'clientId') -eq $cid) "as-needed log #$i with a new As_Needed_Client_Id -> 200 (got $($r.Status))" | Out-Null
        $anIds += [string](Get-Prop $r.Json 'id'); $anBodies += $body
    }
    Assert-True ($anIds.Count -eq 2 -and $anIds[0] -and $anIds[0] -ne $anIds[1]) 'two as-needed logs on one day are distinct records' | Out-Null
    $first = $anBodies[0]
    $s = Invoke-Api -Method POST -Path '/records/sync' -Token $t -ExtraHeaders $care -Body @{ items = @(@{ type = 'medicine_log'; clientId = $first.clientId; date = $today; data = $first.data }) }
    $synced = @(Get-JsonList @{ Json = (Get-Prop $s.Json 'records') })
    Assert-True ($s.Status -eq 200 -and $synced.Count -eq 1 -and (Get-Prop $synced[0] 'id') -eq $anIds[0]) "sync retry of as-needed clientId returns the existing log (got $($s.Status))" | Out-Null

    # --- Named 400s: prohibited dose fields, future log date, too-future loggedAt ---
    $base = @{ name = 'Dose probe'; kind = 'medicine'; scheduleMode = 'as_needed'; status = 'active' }
    foreach ($field in @('dose', 'doseUnit')) {
        $data = $base.Clone(); $data[$field] = if ($field -eq 'dose') { '10 mg' } else { $null }
        $r = Invoke-Api -Method POST -Path '/records/medicine' -Token $t -Body @{ data = $data } -ExtraHeaders $care
        Assert-True (Test-Rejected $r "medicine $field is not supported") "medicine with prohibited '$field' -> 400 naming the field (got $($r.Status))" | Out-Null
    }
    $r = Invoke-Api -Method POST -Path '/records/medicine_log' -Token $t -ExtraHeaders $care -Body @{
        clientId = "medicine-log:${asId}:as-needed:$([guid]::NewGuid())"; date = $tomorrow; data = @{ medicineId = $asId; status = 'taken'; loggedAt = $loggedNow } }
    Assert-True (Test-Rejected $r 'medicine_log date must not be after the current local day') "medicine_log dated $tomorrow -> 400 naming the record date (got $($r.Status))" | Out-Null
    $future = [DateTime]::UtcNow.AddMinutes(10).ToString($isoFmt, $inv)
    $r = Invoke-Api -Method POST -Path '/records/medicine_log' -Token $t -ExtraHeaders $care -Body @{
        clientId = "medicine-log:${asId}:as-needed:$([guid]::NewGuid())"; date = $today; data = @{ medicineId = $asId; status = 'taken'; loggedAt = $future } }
    Assert-True (Test-Rejected $r 'loggedAt must not be more than five minutes') "medicine_log loggedAt 10 min ahead -> 400 naming loggedAt (got $($r.Status))" | Out-Null
    Assert-TotalTime 'medicine smoke: validation'

    # --- Legacy data unchanged; structured records are authoritative ---
    $r = Invoke-Api -Path '/me' -Token $t
    Assert-True ($r.Status -eq 200 -and (Get-LegacyProfileText $r.Json) -eq $legacyProfile) 'profile medicines/conditions/allergies arrays unchanged' | Out-Null
    Assert-True ((Get-Prop (Get-Prop $r.Json 'profile') 'structuredMedicines') -eq $true) 'profile structuredMedicines is still true' | Out-Null
    $r = Invoke-Api -Path '/records/med_log' -Token $t
    Assert-True ($r.Status -eq 200 -and $r.Text -eq $legacyList.Text) 'legacy med_log rows unchanged (byte-identical list)' | Out-Null
    $meds = @(Get-JsonList (Invoke-Api -Path '/records/medicine' -Token $t))
    $names = (@($meds | ForEach-Object { Get-Prop (Get-Prop $_ 'data') 'name' }) | Sort-Object) -join '|'
    Assert-True ($meds.Count -eq 2 -and $names -eq 'Allergy relief|Vitamin D') "exactly 2 Medicine_Records, no duplicates or rejected rows (got $($meds.Count): $names)" | Out-Null
    $logs = @(Get-JsonList (Invoke-Api -Path '/records/medicine_log' -Token $t))
    $cids = @($logs | ForEach-Object { Get-Prop $_ 'clientId' })
    $linked = @($logs | Where-Object { @($schedId, $asId) -contains (Get-Prop (Get-Prop $_ 'data') 'medicineId') }).Count
    Assert-True ($logs.Count -eq 4 -and @($cids | Sort-Object -Unique).Count -eq 4 -and $linked -eq 4) "4 Medicine_Logs (2 converted + 2 as-needed), unique clientIds, all linked (got $($logs.Count))" | Out-Null
}

# Uploads a file through POST /files as multipart (built by hand so it works on PowerShell 5.1 and 7).
# Defaults to a tiny PDF named smoke-<purpose>.pdf; pass Bytes/FileName/ContentType for other fixtures.
function Send-SmokeFile([string]$Token, [string]$Purpose, [byte[]]$Bytes = $null, [string]$FileName = $null,
                        [string]$ContentType = 'application/pdf', [int]$TimeoutSec = 15) {
    $enc = [System.Text.Encoding]::UTF8
    if ($null -eq $Bytes) { $Bytes = $enc.GetBytes("%PDF-1.4`n% bloomly phase 8 smoke`n%%EOF`n") }
    if (-not $FileName) { $FileName = "smoke-$Purpose.pdf" }
    if ($Bytes.Length -le 1MB) { $script:SmokeUploadBase64.Add([Convert]::ToBase64String($Bytes)) }
    $b = 'bloomly-smoke-' + [guid]::NewGuid().ToString('N')
    $head = $enc.GetBytes("--$b`r`nContent-Disposition: form-data; name=`"purpose`"`r`n`r`n$Purpose`r`n--$b`r`n" +
        "Content-Disposition: form-data; name=`"file`"; filename=`"$FileName`"`r`nContent-Type: $ContentType`r`n`r`n")
    $tail = $enc.GetBytes("`r`n--$b--`r`n")
    $ms = New-Object System.IO.MemoryStream
    try { $ms.Write($head, 0, $head.Length); $ms.Write($Bytes, 0, $Bytes.Length); $ms.Write($tail, 0, $tail.Length); $body = $ms.ToArray() } finally { $ms.Dispose() }
    return Invoke-Api -Method POST -Path '/files' -Token $Token -RawBody $body -RawContentType "multipart/form-data; boundary=$b" -TimeoutSec $TimeoutSec
}

# Downloads GET /files/{id} as raw bytes with the privacy headers. Status 0 when no HTTP response arrived.
function Get-SmokeDownload([string]$Token, [string]$FileId) {
    $out = @{ Status = 0; Bytes = [byte[]]@(); ContentType = ''; CacheControl = ''; Nosniff = '' }
    $req = @{ Uri = "$ApiBase/files/$FileId"; Method = 'GET'; Headers = @{ Authorization = "Bearer $Token" }; TimeoutSec = 30; UseBasicParsing = $true }
    if ($PSVersionTable.PSVersion.Major -ge 7) { $req['SkipHttpErrorCheck'] = $true }
    try {
        $resp = Invoke-WebRequest @req
        $out.Status = [int]$resp.StatusCode
        $out.Bytes = $resp.RawContentStream.ToArray()
        foreach ($k in @($resp.Headers.Keys)) {
            $v = @($resp.Headers[$k]) -join ','
            switch ($k.ToLowerInvariant()) { 'content-type' { $out.ContentType = $v } 'cache-control' { $out.CacheControl = $v } 'x-content-type-options' { $out.Nosniff = $v } }
        }
    } catch [System.Net.WebException] {
        if ($null -ne $_.Exception.Response) { $out.Status = [int]$_.Exception.Response.StatusCode }
    } catch { }
    return $out
}

function Assert-SameRejection($Foreign, $Missing, [int]$Status, [string]$Needle, [string]$Label) {
    $ok = $Foreign.Status -eq $Status -and $Missing.Status -eq $Status -and $Foreign.Text -eq $Missing.Text -and
        ([string](Get-Prop $Foreign.Json 'error')).Contains($Needle)
    $what = if ($Needle) { " '$Needle'" } else { ' response' }
    Assert-True $ok "${Label}: foreign and nonexistent ids -> identical $Status$what (got $($Foreign.Status)/$($Missing.Status))" | Out-Null
}

<#
  Task 20.3a: Medical_History import from the legacy profile arrays (deterministic clientIds, repeated),
  create/edit/archive/restore/delete, named date/year/allergy 400s, legacy arrays unchanged.
#>
function Invoke-MedicalHistorySmoke {
    Write-Step 'medical history smoke: import, edit, archive/restore, validation, delete'
    if (-not $script:SmokeToken) { Add-Failure 'medical history smoke: no smoke user'; return }
    $t = $script:SmokeToken
    $inv = [Globalization.CultureInfo]::InvariantCulture
    $nowLocal = Get-Date
    $yesterday = $nowLocal.AddDays(-1).ToString('yyyy-MM-dd', $inv)
    $tomorrow = $nowLocal.AddDays(1).ToString('yyyy-MM-dd', $inv)
    $care = @{ 'X-Bloomly-UTC-Offset-Minutes' = "$([int][TimeZoneInfo]::Local.GetUtcOffset($nowLocal).TotalMinutes)" }
    $me = Invoke-Api -Path '/me' -Token $t
    $before = Get-LegacyProfileText $me.Json
    $p = Get-Prop $me.Json 'profile'

    # --- Import legacy conditions/allergies twice with deterministic clientIds ---
    $plan = @(@(Get-Prop $p 'conditions') | ForEach-Object { @{ kind = 'condition'; title = [string]$_ } }) +
            @(@(Get-Prop $p 'allergies') | ForEach-Object { @{ kind = 'allergy'; title = [string]$_ } })
    $passes = foreach ($pass in 1..2) {
        $ids = foreach ($item in $plan) {
            $data = @{ kind = $item.kind; title = $item.title; status = 'unknown'; archived = $false; source = 'profile_import' }
            if ($item.kind -eq 'allergy') { $data['severity'] = 'unknown' }
            $cid = "care-hi:$($item.kind):" + ($item.title.Trim().ToLowerInvariant() -replace '[^a-z0-9]+', '-')
            $r = Invoke-Api -Method POST -Path '/records/medical_history' -Token $t -Body @{ clientId = $cid; data = $data } -ExtraHeaders $care
            if ($r.Status -eq 200 -and (Get-Prop (Get-Prop $r.Json 'data') 'source') -eq 'profile_import') { [string](Get-Prop $r.Json 'id') } else { "failed-$($r.Status)" }
        }
        , (@($ids) -join ',')
    }
    Assert-True ($plan.Count -eq 2 -and $passes[0] -notmatch 'failed' -and @($passes[0] -split ',').Count -eq 2) "import 1 condition + 1 allergy from profile -> 200 profile_import ($($passes[0]))" | Out-Null
    Assert-True ($passes[1] -eq $passes[0]) 'repeated profile import returns the same Medical_History ids' | Out-Null

    # --- Create, edit, archive and restore user-entered records ---
    $condData = @{ kind = 'condition'; title = '  Smoke asthma '; status = 'active'; year = $nowLocal.Year - 1; dateUncertain = $true
        archived = $false; source = 'user_entered'; tags = @(' smoke ') }
    $r = Invoke-Api -Method POST -Path '/records/medical_history' -Token $t -Body @{ data = $condData } -ExtraHeaders $care
    $condId = [string](Get-Prop $r.Json 'id'); $cd = Get-Prop $r.Json 'data'
    Assert-True ($r.Status -eq 200 -and $condId -and (Get-Prop $cd 'title') -eq 'Smoke asthma' -and (@(Get-Prop $cd 'tags') -join ',') -eq 'smoke') "create condition with year -> 200, title and tags trimmed (got $($r.Status))" | Out-Null
    $r = Invoke-Api -Method POST -Path '/records/medical_history' -Token $t -ExtraHeaders $care -Body @{ date = $yesterday; data = @{
        kind = 'allergy'; title = 'Peanuts'; reaction = 'Hives'; severity = 'moderate'; archived = $false; source = 'user_entered' } }
    $algId = [string](Get-Prop $r.Json 'id')
    Assert-True ($r.Status -eq 200 -and $algId -and (Get-Prop $r.Json 'date') -eq $yesterday -and (Get-Prop (Get-Prop $r.Json 'data') 'severity') -eq 'moderate') "create allergy dated $yesterday with reaction/severity -> 200 (got $($r.Status))" | Out-Null
    if (-not $condId -or -not $algId) { Add-Failure 'medical history smoke: records missing, skipping edits'; return }
    $script:SmokeHistoryId = $condId
    $condData.status = 'resolved'; $condData['notes'] = 'Edited by smoke'
    $r = Invoke-Api -Method PUT -Path "/records/medical_history/$condId" -Token $t -Body @{ date = $null; data = $condData } -ExtraHeaders $care
    Assert-True ($r.Status -eq 200 -and (Get-Prop $r.Json 'id') -eq $condId -and (Get-Prop (Get-Prop $r.Json 'data') 'status') -eq 'resolved') "edit condition to resolved -> 200, same id (got $($r.Status))" | Out-Null
    foreach ($flag in @($true, $false)) {
        $condData.archived = $flag
        $r = Invoke-Api -Method PUT -Path "/records/medical_history/$condId" -Token $t -Body @{ date = $null; data = $condData } -ExtraHeaders $care
        $verb = if ($flag) { 'archive' } else { 'restore' }
        Assert-True ($r.Status -eq 200 -and (Get-Prop (Get-Prop $r.Json 'data') 'archived') -eq $flag) "$verb condition -> 200 archived=$flag (got $($r.Status))" | Out-Null
    }
    Assert-TotalTime 'medical history smoke: edits'

    # --- Named 400s for date, year and allergy-only fields ---
    $hb = @{ kind = 'condition'; title = 'Probe'; archived = $false; source = 'user_entered' }
    $cases = @(
        @{ label = "date $tomorrow"; date = $tomorrow; extra = @{}; needle = 'medical_history date must not be after the current local day' },
        @{ label = "year $($nowLocal.Year + 1)"; date = $null; extra = @{ year = $nowLocal.Year + 1 }; needle = 'medical_history year must not be after the current local year' },
        @{ label = 'date and year'; date = $yesterday; extra = @{ year = $nowLocal.Year - 1 }; needle = 'medical_history year cannot be used with date' },
        @{ label = 'reaction on a condition'; date = $null; extra = @{ reaction = 'Rash' }; needle = 'medical_history reaction is only allowed when kind is allergy' },
        @{ label = 'allergy severity extreme'; date = $null; extra = @{ kind = 'allergy'; severity = 'extreme' }; needle = 'medical_history severity must be one of' })
    foreach ($c in $cases) {
        $data = $hb.Clone(); foreach ($k in $c.extra.Keys) { $data[$k] = $c.extra[$k] }
        $r = Invoke-Api -Method POST -Path '/records/medical_history' -Token $t -Body @{ date = $c.date; data = $data } -ExtraHeaders $care
        Assert-True (Test-Rejected $r $c.needle) "medical_history $($c.label) -> 400 '$($c.needle)' (got $($r.Status))" | Out-Null
    }
    $condData['year'] = $nowLocal.Year + 1
    $r = Invoke-Api -Method PUT -Path "/records/medical_history/$condId" -Token $t -Body @{ date = $null; data = $condData } -ExtraHeaders $care
    Assert-True (Test-Rejected $r 'medical_history year must not be after the current local year') "PUT condition with future year -> 400 naming year (got $($r.Status))" | Out-Null

    # --- Delete, final list and unchanged legacy arrays ---
    $d = Invoke-Api -Method DELETE -Path "/records/medical_history/$algId" -Token $t
    $list = @(Get-JsonList (Invoke-Api -Path '/records/medical_history' -Token $t))
    $cond = @($list | Where-Object { (Get-Prop $_ 'id') -eq $condId })
    Assert-True ($d.Status -eq 204 -and $list.Count -eq 3 -and $cond.Count -eq 1 -and (Get-Prop (Get-Prop $cond[0] 'data') 'year') -eq ($nowLocal.Year - 1)) "delete allergy -> 204; 3 records left, rejected PUT kept the stored year (got $($d.Status), $($list.Count))" | Out-Null
    $r = Invoke-Api -Path '/me' -Token $t
    Assert-True ($r.Status -eq 200 -and $before.Length -gt 0 -and (Get-LegacyProfileText $r.Json) -eq $before) 'profile conditions/allergies arrays unchanged after history import and edits' | Out-Null
}

<#
  Task 20.3b: a second user cannot reference user 1's medicine or file ids. Foreign and random ids get the
  identical 400 on create, update and sync; foreign record and file reads look like missing ones (404).
  Wrong-purpose owned file names fileIds. Leaves $script:SmokeToken2, SmokeUserId2, SmokeVaultFileId, SmokeVaultItemId.
#>
function Invoke-CrossUserSmoke {
    Write-Step 'cross-user smoke: wrong-purpose file, foreign vs nonexistent references'
    if (-not $script:SmokeToken -or -not $script:SmokeMedicineId) { Add-Failure 'cross-user smoke: user 1 data missing'; return }
    $t1 = $script:SmokeToken
    $inv = [Globalization.CultureInfo]::InvariantCulture
    $today = (Get-Date).ToString('yyyy-MM-dd', $inv)
    $care = @{ 'X-Bloomly-UTC-Offset-Minutes' = "$([int][TimeZoneInfo]::Local.GetUtcOffset((Get-Date)).TotalMinutes)" }
    $loggedNow = [DateTime]::UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", $inv)
    $vault = { param($ids) @{ title = 'Smoke report'; category = 'report'; favorite = $false; archived = $false; fileIds = @($ids) } }

    # --- User 1: vault + note uploads, wrong purpose, one valid vault item ---
    $fv = Send-SmokeFile $t1 'vault'; $fn = Send-SmokeFile $t1 'note'
    $script:SmokeVaultFileId = [string](Get-Prop $fv.Json 'id'); $noteId = [string](Get-Prop $fn.Json 'id')
    Assert-True ($fv.Status -eq 201 -and $fn.Status -eq 201 -and $script:SmokeVaultFileId -and $noteId) "user 1 uploads vault and note PDFs -> 201 (got $($fv.Status)/$($fn.Status))" | Out-Null
    $r = Invoke-Api -Method POST -Path '/records/vault_item' -Token $t1 -Body @{ data = (& $vault $noteId) } -ExtraHeaders $care
    Assert-True (Test-Rejected $r 'fileIds must reference purpose vault') "vault_item with owned note-purpose file -> 400 naming fileIds (got $($r.Status))" | Out-Null
    $r = Invoke-Api -Method POST -Path '/records/vault_item' -Token $t1 -Body @{ data = (& $vault $script:SmokeVaultFileId) } -ExtraHeaders $care
    $script:SmokeVaultItemId = [string](Get-Prop $r.Json 'id')
    Assert-True ($r.Status -eq 200 -and $script:SmokeVaultItemId) "user 1 vault_item with owned vault file -> 200 (got $($r.Status))" | Out-Null

    # --- User 2 with its own medicine, log, vault file and vault item ---
    $pw2 = 'Smoke-' + [guid]::NewGuid().ToString('N')
    $email2 = "phase8-smoke2-$([guid]::NewGuid())@example.test"
    $r = Invoke-Api -Method POST -Path '/auth/register' -Body @{ name = 'Phase 8 Smoke Two'; email = $email2; password = $pw2 }
    $script:SmokeToken2 = [string](Get-Prop $r.Json 'token'); $script:SmokeUserId2 = [string](Get-Prop (Get-Prop $r.Json 'user') 'id')
    if (-not (Assert-True ($r.Status -eq 201 -and $script:SmokeToken2 -and $script:SmokeUserId2 -ne $script:SmokeUserId) "register second user $email2 -> 201 (got $($r.Status))")) { return }
    $t2 = $script:SmokeToken2
    $m = Invoke-Api -Method POST -Path '/records/medicine' -Token $t2 -ExtraHeaders $care -Body @{ data = @{ name = 'Two med'; kind = 'medicine'; scheduleMode = 'as_needed'; status = 'active' } }
    $med2 = [string](Get-Prop $m.Json 'id')
    $logBody = { param($medId) @{ clientId = "medicine-log:${med2}:as-needed:$([guid]::NewGuid())"; date = $today; data = @{ medicineId = $medId; status = 'taken'; loggedAt = $loggedNow } } }
    $l = Invoke-Api -Method POST -Path '/records/medicine_log' -Token $t2 -Body (& $logBody $med2) -ExtraHeaders $care
    $log2 = [string](Get-Prop $l.Json 'id')
    $f2 = Send-SmokeFile $t2 'vault'; $file2 = [string](Get-Prop $f2.Json 'id')
    $v = Invoke-Api -Method POST -Path '/records/vault_item' -Token $t2 -Body @{ data = (& $vault $file2) } -ExtraHeaders $care
    $vi2 = [string](Get-Prop $v.Json 'id')
    if (-not (Assert-True ($med2 -and $log2 -and $file2 -and $vi2) "user 2 owns a medicine, log, vault file and vault item (got $($m.Status)/$($l.Status)/$($f2.Status)/$($v.Status))")) { return }
    Assert-TotalTime 'cross-user smoke: setup'

    # --- Foreign vs nonexistent references: create, update, sync ---
    $medNeedle = 'medicineId does not identify an owned medicine'
    $fileNeedle = 'fileIds contains a file that is not owned by the current user'
    $refs = @(
        @{ type = 'medicine_log'; foreign = $script:SmokeMedicineId; needle = $medNeedle; own = $log2; body = { param($id) & $logBody $id } },
        @{ type = 'vault_item'; foreign = $script:SmokeVaultFileId; needle = $fileNeedle; own = $vi2; body = { param($id) @{ clientId = [guid]::NewGuid().ToString(); data = (& $vault $id) } } })
    foreach ($ref in $refs) {
        $ty = $ref.type; $missing = [guid]::NewGuid().ToString()
        $fb = & $ref.body $ref.foreign; $mb = & $ref.body $missing
        $a = Invoke-Api -Method POST -Path "/records/$ty" -Token $t2 -Body $fb -ExtraHeaders $care
        $b = Invoke-Api -Method POST -Path "/records/$ty" -Token $t2 -Body $mb -ExtraHeaders $care
        Assert-SameRejection $a $b 400 $ref.needle "create $ty"
        $a = Invoke-Api -Method PUT -Path "/records/$ty/$($ref.own)" -Token $t2 -Body @{ date = $fb['date']; data = $fb.data } -ExtraHeaders $care
        $b = Invoke-Api -Method PUT -Path "/records/$ty/$($ref.own)" -Token $t2 -Body @{ date = $mb['date']; data = $mb.data } -ExtraHeaders $care
        Assert-SameRejection $a $b 400 $ref.needle "update $ty"
        $a = Invoke-Api -Method POST -Path '/records/sync' -Token $t2 -ExtraHeaders $care -Body @{ items = @(@{ type = $ty; clientId = $fb.clientId; date = $fb['date']; data = $fb.data }) }
        $b = Invoke-Api -Method POST -Path '/records/sync' -Token $t2 -ExtraHeaders $care -Body @{ items = @(@{ type = $ty; clientId = $mb.clientId; date = $mb['date']; data = $mb.data }) }
        Assert-SameRejection $a $b 400 $ref.needle "sync $ty"
    }
    Assert-TotalTime 'cross-user smoke: references'

    # --- Isolation: user 2 sees only its own data; user 1's ids look missing ---
    $a = Invoke-Api -Path "/files/$($script:SmokeVaultFileId)" -Token $t2
    $b = Invoke-Api -Path "/files/$([guid]::NewGuid())" -Token $t2
    Assert-SameRejection $a $b 404 '' 'user 2 GET user 1 vault file'
    $hd = @{ kind = 'condition'; title = 'Hijack'; archived = $false; source = 'user_entered' }
    $a = Invoke-Api -Method PUT -Path "/records/medical_history/$($script:SmokeHistoryId)" -Token $t2 -Body @{ data = $hd } -ExtraHeaders $care
    $b = Invoke-Api -Method PUT -Path "/records/medical_history/$([guid]::NewGuid())" -Token $t2 -Body @{ data = $hd } -ExtraHeaders $care
    Assert-SameRejection $a $b 404 'Record not found' 'user 2 PUT user 1 medical_history'
    $counts = foreach ($ty in @('medicine', 'medicine_log', 'vault_item', 'medical_history')) { @(Get-JsonList (Invoke-Api -Path "/records/$ty" -Token $t2)).Count }
    Assert-True (($counts -join ',') -eq '1,1,1,0') "user 2 lists only its own medicine/log/vault/history records (got $($counts -join ','))" | Out-Null
    $c1 = foreach ($ty in @('medicine', 'medicine_log', 'vault_item', 'medical_history')) { @(Get-JsonList (Invoke-Api -Path "/records/$ty" -Token $t1)).Count }
    Assert-True (($c1 -join ',') -eq '2,4,1,3') "user 1 records untouched by user 2 requests (got $($c1 -join ','))" | Out-Null
}

<#
  Task 20.4: Vault unlock path and encrypted-file lifecycle. The reauth login (what useVaultGate sends) returns a
  token that the harness discards; $script:SmokeToken stays the session token. Vault PNG + PDF uploads, metadata
  without bytes, Vault_Item create/update, byte-exact downloads with no-store/nosniff, type/magic/size rejections,
  and the shared-file rule from CareIntegrity: a file survives until the last vault_item listing it is deleted.
  Adds the PDF's unique plaintext marker to $script:SmokePlaintextMarkers. Never prints passwords, tokens or plaintext.
#>
function Invoke-VaultSmoke {
    Write-Step 'vault smoke: reauth path, uploads, downloads, rejections, shared-file deletion'
    if (-not $script:SmokeToken -or -not $script:SmokeVaultFileId -or -not $script:SmokeVaultItemId) { Add-Failure 'vault smoke: user 1 vault data missing'; return }
    $t = $script:SmokeToken; $tokenBefore = $script:SmokeToken
    $inv = [Globalization.CultureInfo]::InvariantCulture
    $yesterday = (Get-Date).AddDays(-1).ToString('yyyy-MM-dd', $inv)
    $care = @{ 'X-Bloomly-UTC-Offset-Minutes' = "$([int][TimeZoneInfo]::Local.GetUtcOffset((Get-Date)).TotalMinutes)" }

    # --- Unlock path: wrong password rejected, current password verified, stored main JWT kept ---
    $r = Invoke-Api -Method POST -Path '/auth/login' -Body @{ email = $script:SmokeEmail; password = $script:SmokePassword + '-wrong' }
    Assert-True ($r.Status -eq 401 -and (Get-Prop $r.Json 'error') -eq 'Incorrect email or password' -and $null -eq (Get-Prop $r.Json 'token')) "vault reauth with wrong password -> 401 'Incorrect email or password', no token (got $($r.Status))" | Out-Null
    $r = Invoke-Api -Method POST -Path '/auth/login' -Body @{ email = $script:SmokeEmail; password = $script:SmokePassword }
    $reauthOk = $r.Status -eq 200 -and ([string](Get-Prop $r.Json 'token')).Length -gt 0 -and [string](Get-Prop (Get-Prop $r.Json 'user') 'id') -eq $script:SmokeUserId
    $r = $null   # the reauth token is discarded, as useVaultGate does
    Assert-True $reauthOk 'vault reauth with current password -> 200 with a token for the same user id (token discarded)' | Out-Null
    $me = Invoke-Api -Path '/me' -Token $script:SmokeToken
    Assert-True ($script:SmokeToken -eq $tokenBefore -and $me.Status -eq 200 -and [string](Get-Prop $me.Json 'id') -eq $script:SmokeUserId) "stored main JWT not replaced and still accepted by GET /me (got $($me.Status))" | Out-Null
    Assert-TotalTime 'vault smoke: reauth'

    # --- Fixtures: 1x1 PNG and a minimal PDF holding a unique plaintext marker ---
    $png = [Convert]::FromBase64String('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==')
    $marker = "PHASE8-SMOKE-PLAINTEXT-$([guid]::NewGuid())"
    $script:SmokePlaintextMarkers.Add($marker)
    $pdf = [Text.Encoding]::ASCII.GetBytes("%PDF-1.4`n% $marker`n1 0 obj << /Type /Catalog >> endobj`ntrailer << /Root 1 0 R >>`n%%EOF`n")
    $files = @(@{ label = 'PNG'; bytes = $png; name = 'smoke-scan.png'; type = 'image/png' },
               @{ label = 'PDF'; bytes = $pdf; name = 'smoke-report.pdf'; type = 'application/pdf' })
    $secrets = @($marker) + @($files | ForEach-Object { [Convert]::ToBase64String($_.bytes) })
    $leaks = { param($text) @($secrets | Where-Object { ([string]$text).Contains($_) }).Count }
    $metaKeys = 'contentType,createdAt,id,originalName,purpose,sizeBytes'

    # --- Upload both as purpose=vault; responses are metadata only ---
    foreach ($f in $files) {
        $r = Send-SmokeFile $t 'vault' $f.bytes $f.name $f.type
        $f['id'] = [string](Get-Prop $r.Json 'id')
        $keys = if ($null -eq $r.Json) { '' } else { (@($r.Json.PSObject.Properties | ForEach-Object { $_.Name }) | Sort-Object) -join ',' }
        $ok = $r.Status -eq 201 -and $f.id -and (Get-Prop $r.Json 'purpose') -eq 'vault' -and (Get-Prop $r.Json 'contentType') -eq $f.type -and
            [long](Get-Prop $r.Json 'sizeBytes') -eq $f.bytes.Length -and (Get-Prop $r.Json 'originalName') -eq $f.name -and $keys -eq $metaKeys -and (& $leaks $r.Text) -eq 0
        Assert-True $ok "upload vault $($f.label) ($($f.bytes.Length) B) -> 201 with only {$metaKeys}, no bytes or marker (got $($r.Status))" | Out-Null
    }
    $pngId = $files[0].id; $pdfId = $files[1].id
    if (-not $pngId -or -not $pdfId) { Add-Failure 'vault smoke: uploads missing, skipping lifecycle'; return }
    $listVault = { $l = Invoke-Api -Path '/files?purpose=vault' -Token $t; @{ R = $l; Ids = @(Get-JsonList $l | ForEach-Object { [string](Get-Prop $_ 'id') }) } }
    $v = & $listVault
    $allVault = @(Get-JsonList $v.R | Where-Object { (Get-Prop $_ 'purpose') -ne 'vault' }).Count -eq 0
    $ok = $v.R.Status -eq 200 -and $v.Ids.Count -eq 3 -and $v.Ids -contains $pngId -and $v.Ids -contains $pdfId -and $v.Ids -contains $script:SmokeVaultFileId -and $allVault -and (& $leaks $v.R.Text) -eq 0
    Assert-True $ok "GET /files?purpose=vault -> the 2 new files + the earlier one, vault only, no bytes or marker (got $($v.R.Status), $($v.Ids.Count))" | Out-Null
    Assert-TotalTime 'vault smoke: uploads'

    # --- Rejections: magic mismatch, disallowed type, over the 10 MiB limit (in memory); nothing stored ---
    $big = New-Object byte[] (10MB + 1)
    [Array]::Copy($pdf, $big, 8)   # starts with %PDF-1.4 so only the size rule can reject it
    $rejects = @(
        @{ label = 'PNG bytes declared application/pdf'; bytes = $png; name = 'mismatch.pdf'; type = 'application/pdf'; status = 415; code = 'unsupported_type'; needle = 'does not match its type' },
        @{ label = 'text/plain'; bytes = [Text.Encoding]::ASCII.GetBytes('smoke text file'); name = 'smoke.txt'; type = 'text/plain'; status = 415; code = 'unsupported_type'; needle = 'not allowed for vault' },
        @{ label = "over-limit PDF ($($big.Length) B)"; bytes = $big; name = 'too-big.pdf'; type = 'application/pdf'; status = 413; code = 'too_large'; needle = 'too large' })
    foreach ($c in $rejects) {
        $r = Send-SmokeFile $t 'vault' $c.bytes $c.name $c.type 90
        $ok = $r.Status -eq $c.status -and (Get-Prop $r.Json 'code') -eq $c.code -and ([string](Get-Prop $r.Json 'error')).Contains($c.needle) -and $null -eq (Get-Prop $r.Json 'id')
        Assert-True $ok "vault upload $($c.label) -> $($c.status) $($c.code) '$($c.needle)' (got $($r.Status))" | Out-Null
    }
    $big = $null
    $v = & $listVault
    Assert-True ($v.R.Status -eq 200 -and $v.Ids.Count -eq 3) "rejected uploads stored nothing (vault files still 3, got $($v.Ids.Count))" | Out-Null
    Assert-TotalTime 'vault smoke: rejections'

    # --- Vault_Item create and update; record JSON carries file ids only ---
    $item = @{ title = 'Smoke lab panel'; category = 'lab'; provider = 'Smoke Clinic'; favorite = $false; archived = $false; fileIds = @($pngId, $pdfId) }
    $r = Invoke-Api -Method POST -Path '/records/vault_item' -Token $t -Body @{ date = $yesterday; data = $item } -ExtraHeaders $care
    $itemA = [string](Get-Prop $r.Json 'id')
    $ok = $r.Status -eq 200 -and $itemA -and (@(Get-Prop (Get-Prop $r.Json 'data') 'fileIds') -join ',') -eq "$pngId,$pdfId" -and (& $leaks $r.Text) -eq 0
    if (-not (Assert-True $ok "create vault_item with PNG + PDF fileIds -> 200, ids only (got $($r.Status))")) { return }
    $item.title = 'Smoke lab panel (edited)'; $item.favorite = $true; $item['notes'] = 'Edited by smoke'
    $r = Invoke-Api -Method PUT -Path "/records/vault_item/$itemA" -Token $t -Body @{ date = $yesterday; data = $item } -ExtraHeaders $care
    $d = Get-Prop $r.Json 'data'
    $ok = $r.Status -eq 200 -and (Get-Prop $r.Json 'id') -eq $itemA -and (Get-Prop $d 'title') -eq $item.title -and (Get-Prop $d 'favorite') -eq $true -and (& $leaks $r.Text) -eq 0
    Assert-True $ok "update vault_item title/favorite/notes -> 200, same id, no bytes or marker (got $($r.Status))" | Out-Null
    $r = Invoke-Api -Path '/records/vault_item' -Token $t
    Assert-True ($r.Status -eq 200 -and @(Get-JsonList $r).Count -eq 2 -and (& $leaks $r.Text) -eq 0) "GET /records/vault_item -> 2 items, no bytes or marker (got $($r.Status))" | Out-Null

    # --- Downloads: byte-identical plaintext with the privacy headers ---
    foreach ($f in $files) {
        $dl = Get-SmokeDownload $t $f.id
        $same = $dl.Bytes.Length -eq $f.bytes.Length -and [Convert]::ToBase64String($dl.Bytes) -eq [Convert]::ToBase64String($f.bytes)
        $ok = $dl.Status -eq 200 -and $same -and $dl.ContentType.StartsWith($f.type) -and $dl.CacheControl.Contains('no-store') -and $dl.Nosniff -eq 'nosniff'
        Assert-True $ok "download vault $($f.label) -> 200 byte-identical, $($f.type), Cache-Control no-store, nosniff (got $($dl.Status), '$($dl.CacheControl)', '$($dl.Nosniff)')" | Out-Null
    }
    Assert-TotalTime 'vault smoke: item and downloads'

    # --- Shared-file rule: item B also lists the PDF; deleting A removes only the unshared PNG ---
    $r = Invoke-Api -Method POST -Path '/records/vault_item' -Token $t -ExtraHeaders $care -Body @{ data = @{
        title = 'Smoke shared report'; category = 'report'; favorite = $false; archived = $false; fileIds = @($pdfId) } }
    $itemB = [string](Get-Prop $r.Json 'id')
    if (-not (Assert-True ($r.Status -eq 200 -and $itemB) "second vault_item sharing the PDF -> 200 (got $($r.Status))")) { return }
    $del = Invoke-Api -Method DELETE -Path "/records/vault_item/$itemA" -Token $t
    $pngGone = Invoke-Api -Path "/files/$pngId" -Token $t
    $pdfKept = Get-SmokeDownload $t $pdfId
    $ok = $del.Status -eq 204 -and $pngGone.Status -eq 404 -and $pdfKept.Status -eq 200 -and $pdfKept.Bytes.Length -eq $pdf.Length
    Assert-True $ok "delete vault_item A -> 204; unshared PNG gone (404), shared PDF still downloads (got $($del.Status)/$($pngGone.Status)/$($pdfKept.Status))" | Out-Null
    $del = Invoke-Api -Method DELETE -Path "/records/vault_item/$itemB" -Token $t
    $pdfGone = Invoke-Api -Path "/files/$pdfId" -Token $t
    $v = & $listVault
    $ok = $del.Status -eq 204 -and $pdfGone.Status -eq 404 -and ($v.Ids -join ',') -eq $script:SmokeVaultFileId
    Assert-True $ok "delete last vault_item listing the PDF -> 204; PDF gone (404), only the earlier vault file listed (got $($del.Status)/$($pdfGone.Status), $($v.Ids.Count))" | Out-Null
    $items = @(Get-JsonList (Invoke-Api -Path '/records/vault_item' -Token $t))
    $earlier = Get-SmokeDownload $t $script:SmokeVaultFileId
    Assert-True ($items.Count -eq 1 -and (Get-Prop $items[0] 'id') -eq $script:SmokeVaultItemId -and $earlier.Status -eq 200) "earlier vault_item and its file untouched by the deletes (items $($items.Count), file $($earlier.Status))" | Out-Null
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
  Task 20.5a: the three Phase 8 routes and the prior owning routes serve the SPA, their page modules transform;
  export for user 1 holds structured + legacy records and attachment metadata without bytes; then both smoke
  accounts are deleted and their tokens no longer reach any data, so the run leaves no data behind.
#>
function Invoke-ExportRouteDeleteSmoke {
    Write-Step 'export/route/delete smoke: routes, module transforms, export, account deletion'
    # --- Routes (SPA fallback) and module transforms through Vite ---
    $routes = @('/health/medicines', '/health/medical-history', '/life/private-vault', '/', '/health', '/health/pcos-hub', '/health/fatty-liver-hub', '/life/appointments')
    foreach ($p in $routes) {
        $r = Invoke-ViteGet $p 'text/html'
        $ok = $r.Status -eq 200 -and $r.ContentType.StartsWith('text/html') -and $r.Text.Contains('<div id="root"></div>') -and $r.Text.Contains('/src/main.tsx')
        Assert-True $ok "route $p -> 200 SPA index.html (got $($r.Status), '$($r.ContentType)')" | Out-Null
    }
    $modules = @(@('Medicines', 'MedicalHistory', 'PrivateVault', 'Home', 'Health', 'PcosHub', 'LiverHub', 'Appointments') | ForEach-Object { "/src/pages/$_.tsx" }) + '/src/App.tsx'
    foreach ($m in $modules) {
        $r = Invoke-ViteGet $m '*/*'
        $ok = $r.Status -eq 200 -and $r.ContentType -match 'javascript' -and $r.Text -match '\bimport\b' -and $r.Text -match '\bexport\b' -and -not $r.Text.Contains('vite-error-overlay')
        Assert-True $ok "module $m -> 200 transformed JavaScript (got $($r.Status), '$($r.ContentType)', $($r.Text.Length) chars)" | Out-Null
    }
    Assert-TotalTime 'export smoke: routes'
    if (-not $script:SmokeToken -or -not $script:SmokeToken2 -or -not $script:SmokeVaultFileId) { Add-Failure 'export smoke: smoke users missing'; return }
    $t1 = $script:SmokeToken; $t2 = $script:SmokeToken2
    $secrets = @(@($script:SmokePlaintextMarkers) + @($script:SmokeUploadBase64) | Where-Object { $_ })
    $leaks = { param($text) @($secrets | Where-Object { ([string]$text).Contains($_) }).Count }
    $types = @('medicine', 'medicine_log', 'medical_history', 'vault_item', 'med_log')

    # --- Export: structured records, legacy profile arrays and med_log rows, attachment metadata only ---
    $x = Invoke-Api -Path '/export' -Token $t1 -TimeoutSec 30
    $user = Get-Prop $x.Json 'user'
    $recs = @(Get-JsonList @{ Json = (Get-Prop $x.Json 'records') })
    $byType = foreach ($ty in $types) { @($recs | Where-Object { (Get-Prop $_ 'type') -eq $ty }).Count }
    Assert-True ($x.Status -eq 200 -and [string](Get-Prop $user 'id') -eq $script:SmokeUserId -and ($byType -join ',') -eq '2,4,3,1,2') "export user 1 -> 200, $($types -join '/') records = 2,4,3,1,2 (got $($x.Status), $($byType -join ','))" | Out-Null
    $legacyNames = (@($recs | Where-Object { (Get-Prop $_ 'type') -eq 'med_log' } | ForEach-Object { Get-Prop (Get-Prop $_ 'data') 'name' }) | Sort-Object) -join '|'
    $ok = (Get-LegacyProfileText $user) -eq 'Vitamin D|Allergy relief;Seasonal allergies;Pollen' -and (Get-Prop (Get-Prop $user 'profile') 'structuredMedicines') -eq $true -and $legacyNames -eq 'Allergy relief|vitamin d'
    Assert-True $ok "export keeps legacy profile medicines/conditions/allergies and both legacy med_log rows ($legacyNames)" | Out-Null
    $metaKeys = 'contentType,createdAt,id,originalName,purpose,sizeBytes'
    $atts = @(Get-JsonList @{ Json = (Get-Prop $x.Json 'attachments') })
    $odd = @($atts | Where-Object { ((@($_.PSObject.Properties | ForEach-Object { $_.Name }) | Sort-Object) -join ',') -ne $metaKeys }).Count
    $purposes = (@($atts | ForEach-Object { Get-Prop $_ 'purpose' }) | Sort-Object) -join ','
    $ok = $atts.Count -eq 2 -and $purposes -eq 'note,vault' -and @($atts | ForEach-Object { [string](Get-Prop $_ 'id') }) -contains $script:SmokeVaultFileId -and $odd -eq 0
    Assert-True $ok "export attachments = vault + note metadata with only {$metaKeys} (got $($atts.Count) '$purposes', $odd with other keys)" | Out-Null
    $byteFields = $x.Text -match '"(bytes|ciphertext|iv|sha256|content)"\s*:' -or $x.Text -match '"data"\s*:\s*"'
    $ok = $secrets.Count -ge 3 -and (& $leaks $x.Text) -eq 0 -and -not $byteFields
    Assert-True $ok "export has no plaintext marker, no base64 of the $($secrets.Count - $script:SmokePlaintextMarkers.Count) uploaded bodies, no bytes/ciphertext/iv/sha256/data-string fields" | Out-Null
    Assert-TotalTime 'export smoke: export'

    # --- Delete user 1; its old token reaches nothing, the user row is gone ---
    $d = Invoke-Api -Method DELETE -Path '/me' -Token $t1
    $me = Invoke-Api -Path '/me' -Token $t1; $ex = Invoke-Api -Path '/export' -Token $t1
    Assert-True ($d.Status -eq 204 -and $me.Status -eq 401 -and $ex.Status -eq 401) "DELETE /me user 1 -> 204; old token on GET /me and /export -> 401 (got $($d.Status)/$($me.Status)/$($ex.Status))" | Out-Null
    $left = foreach ($ty in $types) { $r = Invoke-Api -Path "/records/$ty" -Token $t1; "$($r.Status):$(@(Get-JsonList $r).Count)" }
    $fl = Invoke-Api -Path '/files' -Token $t1; $fd = Invoke-Api -Path "/files/$($script:SmokeVaultFileId)" -Token $t1
    $ok = @($left | Where-Object { $_ -notmatch '^(200|401):0$' }).Count -eq 0 -and $fl.Status -in 200, 401 -and @(Get-JsonList $fl).Count -eq 0 -and $fd.Status -in 401, 404
    Assert-True $ok "old user 1 token: every record list and /files empty, vault file gone (records $($left -join ' '), files $($fl.Status):$(@(Get-JsonList $fl).Count), file $($fd.Status))" | Out-Null
    $r = Invoke-Api -Method POST -Path '/auth/login' -Body @{ email = $script:SmokeEmail; password = $script:SmokePassword }
    Assert-True ($r.Status -eq 401 -and $null -eq (Get-Prop $r.Json 'token')) "login as deleted user 1 -> 401, no token (got $($r.Status))" | Out-Null

    # --- User 2 is unaffected and still cannot see user 1's file; then delete user 2 as well ---
    $a = Invoke-Api -Path "/files/$($script:SmokeVaultFileId)" -Token $t2
    $c2 = foreach ($ty in @('medicine', 'medicine_log', 'vault_item', 'medical_history')) { @(Get-JsonList (Invoke-Api -Path "/records/$ty" -Token $t2)).Count }
    $f2 = @(Get-JsonList (Invoke-Api -Path '/files' -Token $t2)).Count
    Assert-True ($a.Status -eq 404 -and ($c2 -join ',') -eq '1,1,1,0' -and $f2 -eq 1) "user 2: user 1 vault file -> 404; own records 1,1,1,0 and 1 file intact (got $($a.Status), $($c2 -join ','), $f2)" | Out-Null
    $d = Invoke-Api -Method DELETE -Path '/me' -Token $t2
    $me = Invoke-Api -Path '/me' -Token $t2
    $left = foreach ($ty in $types) { $r = Invoke-Api -Path "/records/$ty" -Token $t2; "$($r.Status):$(@(Get-JsonList $r).Count)" }
    $fl = Invoke-Api -Path '/files' -Token $t2
    $ok = $d.Status -eq 204 -and $me.Status -eq 401 -and @($left | Where-Object { $_ -notmatch '^(200|401):0$' }).Count -eq 0 -and @(Get-JsonList $fl).Count -eq 0
    Assert-True $ok "DELETE /me user 2 -> 204; old token /me 401, records and files empty (got $($d.Status)/$($me.Status), $($left -join ' '), files $(@(Get-JsonList $fl).Count))" | Out-Null
}

<#
  Task 20.5b: scans ONLY the four logs of the two owned processes, after both are stopped. Prints pattern names
  and counts, never the matched text. Every finding fails the run. Allowlist (counted, not failed):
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
    $literals = [ordered]@{ 'smoke-password' = @($script:SmokePassword); 'jwt' = @($script:SmokeToken, $script:SmokeToken2)
        'plaintext-marker' = @($script:SmokePlaintextMarkers); 'upload-base64' = @($script:SmokeUploadBase64); 'bearer-header' = @('Bearer ') }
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

function Invoke-Phase8Assertions {
    Assert-TotalTime 'assertions'
    Invoke-MedicineSmoke
    Assert-TotalTime 'after medicine smoke'
    Invoke-MedicalHistorySmoke
    Assert-TotalTime 'after medical history smoke'
    Invoke-CrossUserSmoke
    Assert-TotalTime 'after cross-user smoke'
    Invoke-VaultSmoke
    Assert-TotalTime 'after vault smoke'
    Invoke-ExportRouteDeleteSmoke
}

# ============================================================================================================
# Main
# ============================================================================================================

$exitCode = 1
try {
    Write-Step "Phase 8 smoke: startup timeout $StartupTimeoutSec s, total timeout $TotalTimeoutSec s, logs in $LogDir"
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
        Write-Step 'LifecycleOnly: skipping Phase 8 assertions'
    } else {
        Invoke-Phase8Assertions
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
